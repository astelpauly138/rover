// Supabase Edge Function: refresh-news
//
// Pulls vendor names + category names from your Supabase catalog, builds a
// NewsAPI search query around them, scores each returned article against the
// full keyword list, and upserts into public.news with a relevance score.
//
// Mirrors the dynamic-keyword behavior of your local server.cjs — but runs
// from Supabase's edge so the home page can drop the localhost dependency.
//
// Required Supabase Secret:
//   NEWS_API_KEY = <your newsapi.org key>
//
// Required prior migrations:
//   0019  — adds news.url + unique index (needed for upsert)
//   0021  — adds news.score column
//
// Deploy: paste into Dashboard → Edge Functions → refresh-news → Deploy.

import { createClient } from 'jsr:@supabase/supabase-js@2';

// ---------- Config ---------------------------------------------------------

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const NEWS_API_KEY = Deno.env.get('NEWS_API_KEY') ?? '';

// NewsAPI caps the q parameter at 500 chars. We fit as many keywords as we
// can starting with the highest-priority ones (vendors with most products,
// then categories).
const NEWS_QUERY_MAX_CHARS = 480;

// Per-request page size (NewsAPI max is 100 on the free tier).
const PAGE_SIZE = 100;

// Total cap on the news table.
const KEEP_LATEST = 200;

// Keywords shorter than this are ignored when scoring (avoids matches on
// short brand abbreviations like "AB" appearing inside unrelated words).
const MIN_KEYWORD_LEN = 3;

// ---------- Types ----------------------------------------------------------

interface NewsApiArticle {
  source: { id: string | null; name: string };
  title: string;
  description: string | null;
  url: string;
  publishedAt: string;
}

interface NewsApiResponse {
  status: string;
  totalResults?: number;
  articles?: NewsApiArticle[];
  code?: string;
  message?: string;
}

interface NewsRow {
  title: string;
  url: string;
  source: string;
  date: string;
  summary: string;
  score: number;
}

// ---------- Helpers --------------------------------------------------------

/** Quote a NewsAPI search term so multi-word names + hyphens are treated as
 *  one phrase. "Allen-Bradley" → "Allen-Bradley" with literal quotes. */
function quoteTerm(s: string): string {
  return `"${s.replace(/"/g, '')}"`;
}

/** Build a NewsAPI `q` value from a priority-ordered keyword list, packing
 *  as many as fit under the char cap. Returns the query + the list of
 *  terms actually used (for telemetry). */
function buildQuery(priorityKeywords: string[]): { q: string; used: string[] } {
  const terms: string[] = [];
  let q = '';
  for (const kw of priorityKeywords) {
    const quoted = quoteTerm(kw);
    const candidate = q ? `${q} OR ${quoted}` : quoted;
    if (candidate.length > NEWS_QUERY_MAX_CHARS) break;
    q = candidate;
    terms.push(kw);
  }
  return { q, used: terms };
}

/** Score an article by counting keyword occurrences. Title matches count
 *  double, like the old server.cjs ranking did. */
function scoreArticle(
  article: { title: string; summary: string },
  keywordsLower: string[],
): number {
  const titleLower = article.title.toLowerCase();
  const haystack = `${titleLower} ${article.summary.toLowerCase()}`;
  let score = 0;
  for (const kw of keywordsLower) {
    if (haystack.includes(kw)) score += 1;
    if (titleLower.includes(kw)) score += 1;
  }
  return score;
}

// ---------- Handler --------------------------------------------------------

Deno.serve(async () => {
  if (!NEWS_API_KEY) {
    return new Response(
      JSON.stringify({ ok: false, error: 'NEWS_API_KEY secret not set' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

  // 1. Pull vendor names (sorted by product count desc) + all categories.
  //    The existing get_manufacturers_with_counts RPC orders by name, so we
  //    sort client-side by product_count for query-priority purposes.
  const [{ data: mfrRows, error: mfrErr }, { data: catRows, error: catErr }] =
    await Promise.all([
      sb.rpc('get_manufacturers_with_counts'),
      sb.from('categories').select('name').order('name'),
    ]);

  if (mfrErr || catErr) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: `catalog load failed: ${mfrErr?.message ?? ''} ${catErr?.message ?? ''}`,
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }

  interface MfrRow { name: string; product_count: number }
  interface CatRow { name: string }

  const vendors: string[] = ((mfrRows ?? []) as MfrRow[])
    .slice()
    .sort((a: MfrRow, b: MfrRow) => (b.product_count ?? 0) - (a.product_count ?? 0))
    .map((r: MfrRow) => r.name);
  const categories: string[] = ((catRows ?? []) as CatRow[]).map((r: CatRow) => r.name);

  // Full keyword pool used for scoring (after dedupe + min length filter).
  const allKeywords: string[] = [...new Set([...vendors, ...categories])].filter(
    (k: string) => k.length >= MIN_KEYWORD_LEN,
  );
  const keywordsLower = allKeywords.map((k: string) => k.toLowerCase());

  // Priority order for the NewsAPI query: top vendors first (most products),
  // then categories. We pack as many as fit into the 500-char limit.
  const priorityOrder: string[] = [
    ...vendors.filter((v: string) => v.length >= MIN_KEYWORD_LEN),
    ...categories.filter((c: string) => c.length >= MIN_KEYWORD_LEN),
  ];

  const { q, used: queryTerms } = buildQuery(priorityOrder);

  if (!q) {
    return new Response(
      JSON.stringify({ ok: false, error: 'no keywords available from catalog' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // 2. Call NewsAPI.
  const params = new URLSearchParams({
    q,
    pageSize: String(PAGE_SIZE),
    language: 'en',
    sortBy: 'publishedAt',
  });

  const res = await fetch(`https://newsapi.org/v2/everything?${params}`, {
    headers: { 'X-Api-Key': NEWS_API_KEY },
    signal: AbortSignal.timeout(15_000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    return new Response(
      JSON.stringify({ ok: false, error: `NewsAPI HTTP ${res.status}`, detail: body.slice(0, 300) }),
      { status: 502, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const data = (await res.json()) as NewsApiResponse;
  if (data.status !== 'ok' || !Array.isArray(data.articles)) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: `NewsAPI ${data.code ?? 'error'}: ${data.message ?? 'unknown'}`,
      }),
      { status: 502, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // 3. Map + score.
  const rows: NewsRow[] = data.articles
    .map((a): NewsRow | null => {
      if (!a.title || !a.url || a.title === '[Removed]') return null;
      const summary = (a.description ?? '').replace(/<[^>]+>/g, '').slice(0, 280);
      const score = scoreArticle({ title: a.title, summary }, keywordsLower);
      return {
        title: a.title.trim(),
        url: a.url,
        source: a.source?.name ?? 'Unknown',
        date: new Date(a.publishedAt).toISOString().slice(0, 10),
        summary,
        score,
      };
    })
    .filter((r): r is NewsRow => r !== null);

  // 4. Dedupe within batch by URL.
  const byUrl = new Map<string, NewsRow>();
  for (const r of rows) byUrl.set(r.url, r);
  const unique = [...byUrl.values()];

  if (unique.length === 0) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: 'no usable articles returned',
        queryUsed: q,
        totalResults: data.totalResults,
      }),
      { status: 502, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // 5. Upsert.
  const { error: upsertErr, count } = await sb
    .from('news')
    .upsert(unique, { onConflict: 'url', ignoreDuplicates: true, count: 'exact' });

  if (upsertErr) {
    return new Response(
      JSON.stringify({ ok: false, error: upsertErr.message }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // 6. Trim.
  const { data: cutoffRow } = await sb
    .from('news')
    .select('date')
    .order('date', { ascending: false })
    .range(KEEP_LATEST - 1, KEEP_LATEST - 1)
    .maybeSingle<{ date: string }>();

  let deleted = 0;
  if (cutoffRow?.date) {
    const { count: delCount } = await sb
      .from('news')
      .delete({ count: 'exact' })
      .lt('date', cutoffRow.date);
    deleted = delCount ?? 0;
  }

  return new Response(
    JSON.stringify({
      ok: true,
      attempted: unique.length,
      upsertedOrSkipped: count ?? unique.length,
      deletedOld: deleted,
      relevantCount: unique.filter((r) => r.score > 0).length,
      keywordsInQuery: queryTerms.length,
      keywordsTotal: allKeywords.length,
      totalAvailable: data.totalResults ?? null,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
});
