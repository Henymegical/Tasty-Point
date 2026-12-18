-- НАШИ МАКИ — Supabase schema
-- Run the whole file once in Supabase SQL Editor.

create extension if not exists pgcrypto;

create table if not exists public.collections (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Наши Маки',
  invite_code text not null unique,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.members (
  collection_id uuid not null references public.collections(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null default 'Участник',
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (collection_id, user_id)
);

create table if not exists public.restaurants (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid not null references public.collections(id) on delete cascade,
  name text not null default 'Вкусно — и точка',
  city text not null,
  region text not null default '',
  address text not null default '',
  lat double precision,
  lng double precision,
  note text not null default '',
  osm_type text,
  osm_id bigint,
  added_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint restaurants_lat_range check (lat is null or lat between -90 and 90),
  constraint restaurants_lng_range check (lng is null or lng between -180 and 180),
  constraint restaurants_coordinates_pair check ((lat is null and lng is null) or (lat is not null and lng is not null))
);

create table if not exists public.visits (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  visited_on date not null default current_date,
  note text not null default '',
  created_at timestamptz not null default now(),
  unique (restaurant_id, user_id)
);

alter table public.restaurants add column if not exists osm_type text;
alter table public.restaurants add column if not exists osm_id bigint;

create index if not exists restaurants_collection_idx on public.restaurants(collection_id);
create index if not exists restaurants_osm_idx on public.restaurants(collection_id, osm_type, osm_id);
create index if not exists visits_restaurant_idx on public.visits(restaurant_id);
create index if not exists visits_user_idx on public.visits(user_id);

-- SECURITY DEFINER avoids recursive RLS checks when membership is tested.
create or replace function public.is_collection_member(p_collection_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.members m
    where m.collection_id = p_collection_id and m.user_id = auth.uid()
  );
$$;

revoke all on function public.is_collection_member(uuid) from public;
grant execute on function public.is_collection_member(uuid) to authenticated;

create or replace function public.create_collection(p_name text, p_display_name text)
returns table(collection_id uuid, invite_code text)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_collection_id uuid := gen_random_uuid();
  v_invite_code text;
  v_name text := coalesce(nullif(trim(p_name), ''), 'Наши Маки');
  v_display_name text := coalesce(nullif(trim(p_display_name), ''), 'Я');
begin
  if auth.uid() is null then raise exception 'Нужно войти в аккаунт'; end if;
  loop
    v_invite_code := upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8));
    exit when not exists (select 1 from public.collections c where c.invite_code = v_invite_code);
  end loop;
  insert into public.collections(id, name, invite_code, created_by)
    values (v_collection_id, v_name, v_invite_code, auth.uid());
  insert into public.members(collection_id, user_id, display_name, role)
    values (v_collection_id, auth.uid(), v_display_name, 'owner');
  return query select v_collection_id, v_invite_code;
end;
$$;

create or replace function public.join_collection(p_invite_code text, p_display_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_collection_id uuid;
  v_display_name text := coalesce(nullif(trim(p_display_name), ''), 'Друг');
begin
  if auth.uid() is null then raise exception 'Нужно войти в аккаунт'; end if;
  select c.id into v_collection_id
    from public.collections c
    where upper(c.invite_code) = upper(trim(p_invite_code))
    for update;
  if v_collection_id is null then raise exception 'Код приглашения не найден'; end if;
  if not exists (select 1 from public.members m where m.collection_id = v_collection_id and m.user_id = auth.uid())
     and (select count(*) from public.members m where m.collection_id = v_collection_id) >= 2 then
    raise exception 'В этой коллекции уже два участника';
  end if;
  insert into public.members(collection_id, user_id, display_name, role)
    values (v_collection_id, auth.uid(), v_display_name, 'member')
    on conflict (collection_id, user_id) do update set display_name = excluded.display_name;
  return v_collection_id;
end;
$$;

revoke all on function public.create_collection(text, text) from public;
revoke all on function public.join_collection(text, text) from public;
grant execute on function public.create_collection(text, text) to authenticated;
grant execute on function public.join_collection(text, text) to authenticated;

alter table public.collections enable row level security;
alter table public.members enable row level security;
alter table public.restaurants enable row level security;
alter table public.visits enable row level security;

-- Collections: visible only to collection members.
drop policy if exists "members can read their collections" on public.collections;
create policy "members can read their collections" on public.collections
  for select to authenticated using (public.is_collection_member(id));

-- Members: users can see their group roster; users can see their own membership before joining.
drop policy if exists "members can read roster" on public.members;
create policy "members can read roster" on public.members
  for select to authenticated using (public.is_collection_member(collection_id) or user_id = auth.uid());

-- Restaurants: shared editing for every member of the collection.
drop policy if exists "members can read restaurants" on public.restaurants;
create policy "members can read restaurants" on public.restaurants
  for select to authenticated using (public.is_collection_member(collection_id));
drop policy if exists "members can add restaurants" on public.restaurants;
create policy "members can add restaurants" on public.restaurants
  for insert to authenticated with check (public.is_collection_member(collection_id) and added_by = auth.uid());
drop policy if exists "members can edit restaurants" on public.restaurants;
create policy "members can edit restaurants" on public.restaurants
  for update to authenticated using (public.is_collection_member(collection_id)) with check (public.is_collection_member(collection_id));
drop policy if exists "members can delete restaurants" on public.restaurants;
create policy "members can delete restaurants" on public.restaurants
  for delete to authenticated using (public.is_collection_member(collection_id));

-- Visits: both members can see all check-ins, but a user can only manage their own check-in.
drop policy if exists "members can read visits" on public.visits;
create policy "members can read visits" on public.visits
  for select to authenticated using (
    exists (select 1 from public.restaurants r where r.id = restaurant_id and public.is_collection_member(r.collection_id))
  );
drop policy if exists "users can add own visits" on public.visits;
create policy "users can add own visits" on public.visits
  for insert to authenticated with check (
    user_id = auth.uid() and exists (
      select 1 from public.restaurants r where r.id = restaurant_id and public.is_collection_member(r.collection_id)
    )
  );
drop policy if exists "users can edit own visits" on public.visits;
create policy "users can edit own visits" on public.visits
  for update to authenticated using (
    user_id = auth.uid() and exists (
      select 1 from public.restaurants r where r.id = restaurant_id and public.is_collection_member(r.collection_id)
    )
  ) with check (
    user_id = auth.uid() and exists (
      select 1 from public.restaurants r where r.id = restaurant_id and public.is_collection_member(r.collection_id)
    )
  );
drop policy if exists "users can delete own visits" on public.visits;
create policy "users can delete own visits" on public.visits
  for delete to authenticated using (
    user_id = auth.uid() and exists (
      select 1 from public.restaurants r where r.id = restaurant_id and public.is_collection_member(r.collection_id)
    )
  );

-- Table grants for the authenticated frontend role.
grant select on public.collections, public.members, public.restaurants, public.visits to authenticated;
grant insert, update, delete on public.restaurants to authenticated;
grant insert, update, delete on public.visits to authenticated;

-- Realtime: enable the three tables used by the app (ignore if already added).
do $$
begin
  alter publication supabase_realtime add table public.restaurants;
exception when duplicate_object then null;
when undefined_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.visits;
exception when duplicate_object then null;
when undefined_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.members;
exception when duplicate_object then null;
when undefined_object then null;
end $$;
