// Supabase Edge Function: send-enquiry-email
//
// Triggered by a Supabase Database Webhook on INSERT into public.enquiries.
// Looks up the product details + the user's email/name, then sends a
// notification email to the admin via Resend.
//
// Deploy:
//   supabase secrets set RESEND_API_KEY=re_...
//   supabase secrets set ADMIN_EMAIL=a.pauly@analytica-data.com
//   supabase secrets set ENQUIRY_FROM_EMAIL="Rover Enquiries <noreply@your-verified-domain.com>"
//   supabase functions deploy send-enquiry-email --no-verify-jwt
//
// Webhook setup (Supabase Dashboard → Database → Webhooks):
//   Table:    public.enquiries
//   Events:   INSERT
//   Type:     Supabase Edge Functions
//   Function: send-enquiry-email
//   Method:   POST
//   HTTP Headers: (Authorization header is auto-injected)
//
// --no-verify-jwt is intentional: Database Webhooks don't sign requests with a
// user JWT. The function only ever uses the service-role key from env to look
// up related rows, so external callers can't escalate privileges via this URL.

import { createClient } from '@supabase/supabase-js';

// ---------- Config ----------------------------------------------------------

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const ADMIN_EMAIL = Deno.env.get('ADMIN_EMAIL') ?? 'a.pauly@analytica-data.com';
// Must be a domain you've verified in Resend, otherwise the send fails.
const FROM_EMAIL = Deno.env.get('ENQUIRY_FROM_EMAIL') ?? 'Rover Enquiries <onboarding@resend.dev>';

// ---------- Types -----------------------------------------------------------

interface EnquiryRow {
  id: string;
  user_id: string;
  product_id: string;
  subject: string;
  suppliers: string[];
  created_at: string;
}

interface WebhookPayload {
  type: 'INSERT' | 'UPDATE' | 'DELETE';
  table: string;
  schema: string;
  record: EnquiryRow;
  old_record: EnquiryRow | null;
}

interface ProductRow {
  manufacturer_part_number: string | null;
  name: string | null;
  description: string | null;
  price: number | null;
  currency: string | null;
}

// ---------- Helpers ---------------------------------------------------------

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toUTCString();
  } catch {
    return iso;
  }
}

function buildEmail(args: {
  enquiry: EnquiryRow;
  product: ProductRow | null;
  userEmail: string;
  userName: string;
}): { subject: string; html: string; text: string } {
  const { enquiry, product, userEmail, userName } = args;
  const productLabel = product?.manufacturer_part_number || product?.name || enquiry.product_id;

  const subject = `New enquiry: ${enquiry.subject}`;

  const text = [
    `New product enquiry received.`,
    ``,
    `Subject:      ${enquiry.subject}`,
    `Product:      ${productLabel}`,
    product?.name ? `Description:  ${product.name}` : '',
    product?.price != null ? `Price:        ${product.currency ?? ''} ${product.price}` : '',
    `Suppliers:    ${enquiry.suppliers.join(', ') || '(none)'}`,
    ``,
    `From:         ${userName} <${userEmail}>`,
    `Enquired on:  ${formatDate(enquiry.created_at)}`,
    ``,
    `Enquiry ID:   ${enquiry.id}`,
  ]
    .filter(Boolean)
    .join('\n');

  const html = `
<!doctype html>
<html>
  <body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#111;line-height:1.5">
    <h2 style="margin:0 0 12px">New product enquiry</h2>
    <table cellpadding="6" cellspacing="0" style="border-collapse:collapse;font-size:14px">
      <tr><td style="color:#666">Subject</td><td><b>${escapeHtml(enquiry.subject)}</b></td></tr>
      <tr><td style="color:#666">Product</td><td>${escapeHtml(productLabel)}</td></tr>
      ${product?.name ? `<tr><td style="color:#666">Name</td><td>${escapeHtml(product.name)}</td></tr>` : ''}
      ${
        product?.price != null
          ? `<tr><td style="color:#666">Price</td><td>${escapeHtml(product.currency ?? '')} ${product.price}</td></tr>`
          : ''
      }
      <tr><td style="color:#666">Suppliers</td><td>${
        enquiry.suppliers.length
          ? enquiry.suppliers.map(escapeHtml).join(', ')
          : '<i>(none)</i>'
      }</td></tr>
      <tr><td style="color:#666">From</td><td>${escapeHtml(userName)} &lt;${escapeHtml(userEmail)}&gt;</td></tr>
      <tr><td style="color:#666">Enquired on</td><td>${escapeHtml(formatDate(enquiry.created_at))}</td></tr>
      <tr><td style="color:#666">Enquiry ID</td><td><code>${escapeHtml(enquiry.id)}</code></td></tr>
    </table>
  </body>
</html>`.trim();

  return { subject, html, text };
}

// ---------- Handler ---------------------------------------------------------

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('method_not_allowed', { status: 405 });
  }

  let payload: WebhookPayload;
  try {
    payload = await req.json();
  } catch {
    return new Response('invalid_json', { status: 400 });
  }

  // Defensive: only act on enquiries inserts. The webhook should already be
  // scoped to this table+event, but if someone wires it wrong we silently
  // skip rather than send irrelevant emails.
  if (
    payload?.type !== 'INSERT' ||
    payload?.table !== 'enquiries' ||
    payload?.schema !== 'public' ||
    !payload?.record
  ) {
    return new Response('ignored', { status: 200 });
  }

  const enquiry = payload.record;
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

  // 1. Look up the product (best-effort: if it 404s we still send the email).
  const { data: product } = await admin
    .from('products')
    .select('manufacturer_part_number,name,description,price,currency')
    .eq('id', enquiry.product_id)
    .maybeSingle<ProductRow>();

  // 2. Look up the user (auth.users) for email + display name.
  const { data: userResp, error: userErr } = await admin.auth.admin.getUserById(
    enquiry.user_id,
  );
  if (userErr) {
    console.error('getUserById failed', userErr);
  }
  const user = userResp?.user ?? null;
  const userEmail = user?.email ?? '(unknown)';
  const userName =
    (user?.user_metadata?.full_name as string | undefined) ??
    (user?.user_metadata?.name as string | undefined) ??
    userEmail;

  // 3. Compose + send via Resend.
  const { subject, html, text } = buildEmail({ enquiry, product, userEmail, userName });

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: FROM_EMAIL,
      to: [ADMIN_EMAIL],
      reply_to: userEmail !== '(unknown)' ? userEmail : undefined,
      subject,
      html,
      text,
    }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error('resend send failed', res.status, detail);
    return new Response(JSON.stringify({ ok: false, status: res.status, detail }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  return new Response(JSON.stringify({ ok: true, enquiry_id: enquiry.id }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
