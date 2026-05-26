-- 0016_enquiries.sql
--
-- Product enquiries feature.
--
-- 1. products.suppliers text[]
--    A simple list of supplier names per product. Powers the "select
--    suppliers" multi-select on the Send Enquiry form. Free-form strings;
--    no FK / lookup table by design (chosen for simplicity at this stage).
--
-- 2. public.enquiries
--    One row per "Send Enquiry" submission. user_id comes from the
--    authenticated caller's JWT (never from the URL or body), so RLS
--    prevents users from reading or impersonating others' enquiries.
--
-- Run once in: Supabase Dashboard → SQL Editor → New query → paste → Run.

-- ---------------------------------------------------------------------------
-- products.suppliers
-- ---------------------------------------------------------------------------

alter table public.products
  add column if not exists suppliers text[] not null default '{}';

-- ---------------------------------------------------------------------------
-- enquiries
-- ---------------------------------------------------------------------------

create table if not exists public.enquiries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  subject text not null,
  suppliers text[] not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists enquiries_user_created_idx
  on public.enquiries (user_id, created_at desc);

create index if not exists enquiries_product_idx
  on public.enquiries (product_id);

alter table public.enquiries enable row level security;

-- Users can read only their own enquiries.
drop policy if exists "enquiries_select_own" on public.enquiries;
create policy "enquiries_select_own"
  on public.enquiries
  for select
  using (auth.uid() = user_id);

-- Users can insert rows only for themselves. The backend uses the service
-- key so it bypasses this, but the policy guards against direct PostgREST
-- calls from a compromised anon client.
drop policy if exists "enquiries_insert_own" on public.enquiries;
create policy "enquiries_insert_own"
  on public.enquiries
  for insert
  with check (auth.uid() = user_id);
