-- AL-AMIN MULTI TRADES catalogue setup
-- Run this in Supabase SQL Editor AFTER creating a Supabase project.
create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('car','phone','property')),
  title text not null,
  price text not null,
  description text default '',
  location text default '',
  condition text default '',
  status text not null default 'available' check (status in ('available','sold','rented','hidden')),
  image_urls text[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade
);

alter table public.listings enable row level security;
alter table public.admin_users enable row level security;

create or replace function public.is_alamin_admin()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.admin_users where user_id = auth.uid()); $$;

-- Visitors can see available stock only. Signed-in admins can manage listings.
drop policy if exists "Public can read available listings" on public.listings;
create policy "Public can read available listings" on public.listings
for select to anon, authenticated using (status = 'available' or public.is_alamin_admin());
drop policy if exists "Admins can insert listings" on public.listings;
create policy "Admins can insert listings" on public.listings
for insert to authenticated with check (public.is_alamin_admin());
drop policy if exists "Admins can update listings" on public.listings;
create policy "Admins can update listings" on public.listings
for update to authenticated using (public.is_alamin_admin()) with check (public.is_alamin_admin());
drop policy if exists "Admins can delete listings" on public.listings;
create policy "Admins can delete listings" on public.listings
for delete to authenticated using (public.is_alamin_admin());

insert into storage.buckets (id, name, public)
values ('listing-images', 'listing-images', true)
on conflict (id) do update set public = true;

drop policy if exists "Public can view listing images" on storage.objects;
create policy "Public can view listing images" on storage.objects
for select to anon, authenticated using (bucket_id = 'listing-images');
drop policy if exists "Admins can upload listing images" on storage.objects;
create policy "Admins can upload listing images" on storage.objects
for insert to authenticated with check (bucket_id = 'listing-images' and public.is_alamin_admin());
drop policy if exists "Admins can update listing images" on storage.objects;
create policy "Admins can update listing images" on storage.objects
for update to authenticated using (bucket_id = 'listing-images' and public.is_alamin_admin()) with check (bucket_id = 'listing-images' and public.is_alamin_admin());
drop policy if exists "Admins can delete listing images" on storage.objects;
create policy "Admins can delete listing images" on storage.objects
for delete to authenticated using (bucket_id = 'listing-images' and public.is_alamin_admin());

-- After creating your admin user in Supabase Authentication, copy that user's UID
-- and run: insert into public.admin_users (user_id) values ('PASTE-AUTH-USER-UID-HERE');
