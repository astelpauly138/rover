import { useQuery } from '@tanstack/react-query';
import { env } from '../../config/env';
import { queryKeys } from './keys';

const API_BASE = env.apiUrl;

export interface NewsItem {
  id: string;
  title: string;
  date: string;
  summary: string;
  source: string;
  url?: string;
  score?: number;
}

interface NewsRowFromApi {
  id: string;
  title: string;
  date: string;
  summary: string | null;
  source: string | null;
  url: string | null;
  score: number;
}

async function fetchNews(signal?: AbortSignal): Promise<NewsItem[]> {
  // Backend filters by min_score=2 by default — only catalog-relevant articles.
  const res = await fetch(`${API_BASE}/api/news`, { signal });
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  const rows = (await res.json()) as NewsRowFromApi[];
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    date: row.date,
    summary: row.summary ?? '',
    source: row.source ?? '',
    url: row.url ?? undefined,
    score: row.score ?? 0,
  }));
}

export function useNews() {
  return useQuery({
    queryKey: queryKeys.news.list(),
    queryFn: ({ signal }) => fetchNews(signal),
    staleTime: 5 * 60_000,
  });
}
