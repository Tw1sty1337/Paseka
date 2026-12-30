-- Пасека PRO: private cloud sync storage
-- Run this whole script once in Supabase Dashboard -> SQL Editor.

create table if not exists public.paseka_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  constraint paseka_data_payload_object check (jsonb_typeof(payload) = 'object')
);

alter table public.paseka_data enable row level security;

revoke all on table public.paseka_data from anon;
grant select, insert, update on table public.paseka_data to authenticated;

drop policy if exists "Users can read their own Paseka data" on public.paseka_data;
create policy "Users can read their own Paseka data"
  on public.paseka_data
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert their own Paseka data" on public.paseka_data;
create policy "Users can insert their own Paseka data"
  on public.paseka_data
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own Paseka data" on public.paseka_data;
create policy "Users can update their own Paseka data"
  on public.paseka_data
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
