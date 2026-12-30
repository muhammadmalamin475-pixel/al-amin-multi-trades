-- ============================================================
-- AL-AMIN LUXE GROUP — Catalogue database and image storage
-- Run in Supabase SQL Editor after creating your Supabase project.
--
-- Creates:
--   1. public.listings       — cars, phones and property listings
--   2. public.admin_users    — approved administrator user IDs
--   3. public.is_alamin_admin() — secure admin check for RLS
--   4. listing-images        — public image delivery, admin-only management
--
-- IMPORTANT:
--   - Create/sign in to your admin account through Supabase Auth first.
--   - Add its Auth user UID to public.admin_users using the final
--     instruction at the bottom of this file.
--   - Never put a Supabase service-role key in browser code.
-- ============================================================

create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  category text not null
    check (category in ('car', 'phone', 'property')),
  title text not null,
  price text not null,
  description text not null default '',
  location text not null default '',
  condition text not null default '',
  status text not null default 'available'
    check (status in ('available', 'sold', 'rented', 'hidden')),
  image_urls text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.admin_users (
  user_id uuid primary key
    references auth.users (id) on delete cascade
);

-- Enable row-level security.
alter table public.listings enable row level security;
alter table public.admin_users enable row level security;

-- Do not allow browser clients to read or modify the admin allow-list directly.
-- The SECURITY DEFINER function below performs the admin check.
revoke all on table public.admin_users from anon, authenticated;

-- Admin-check function. Empty search_path plus fully-qualified object names
-- protects against search_path object-shadowing attacks.
create or replace function public.is_alamin_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.admin_users
    where user_id = (select auth.uid())
  );
$function$;

-- The function must be executable by roles whose RLS policies call it.
revoke all on function public.is_alamin_admin() from public;
grant execute on function public.is_alamin_admin() to anon, authenticated;

-- Grant only the table operations used by the website.
grant select on table public.listings to anon, authenticated;
grant insert, update, delete on table public.listings to authenticated;

-- Remove and recreate the listing policies so this script can be rerun.
drop policy if exists "Public can read available listings" on public.listings;
create policy "Public can read available listings"
on public.listings
for select
to anon, authenticated
using (
  status = 'available'
  or (select public.is_alamin_admin())
);

drop policy if exists "Admins can insert listings" on public.listings;
create policy "Admins can insert listings"
on public.listings
for insert
to authenticated
with check ((select public.is_alamin_admin()));

drop policy if exists "Admins can update listings" on public.listings;
create policy "Admins can update listings"
on public.listings
for update
to authenticated
using ((select public.is_alamin_admin()))
with check ((select public.is_alamin_admin()));

drop policy if exists "Admins can delete listings" on public.listings;
create policy "Admins can delete listings"
on public.listings
for delete
to authenticated
using ((select public.is_alamin_admin()));

-- Create the image bucket. Public delivery is intentional so product images
-- can load on the public catalogue pages. Anyone with an image URL can view it.
-- Uploading, replacing and deleting objects remain admin-only through RLS.
insert into storage.buckets (id, name, public)
values ('listing-images', 'listing-images', true)
on conflict (id) do update
set public = true;

-- Remove and recreate storage policies.
drop policy if exists "Public can view listing images" on storage.objects;
drop policy if exists "Admins can upload listing images" on storage.objects;
drop policy if exists "Admins can update listing images" on storage.objects;
drop policy if exists "Admins can delete listing images" on storage.objects;

-- No public SELECT policy is created: public bucket URLs can serve images,
-- but unauthenticated visitors cannot list the bucket's object metadata.

create policy "Admins can upload listing images"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'listing-images'
  and (select public.is_alamin_admin())
);

create policy "Admins can update listing images"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'listing-images'
  and (select public.is_alamin_admin())
)
with check (
  bucket_id = 'listing-images'
  and (select public.is_alamin_admin())
);

create policy "Admins can delete listing images"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'listing-images'
  and (select public.is_alamin_admin())
);

-- ============================================================
-- FINAL STEP — approve your administrator account
--
-- 1. In Supabase Dashboard, open Authentication > Users.
-- 2. Copy the UID of the account you want to make an administrator.
-- 3. Replace the placeholder below with that UID, then run this
--    statement separately in SQL Editor.
--
-- Do not use an email address here. Use the exact Auth user UUID.
--
-- insert into public.admin_users (user_id)
-- values ('PASTE-AUTH-USER-UID-HERE')
-- on conflict (user_id) do nothing;
-- ============================================================
