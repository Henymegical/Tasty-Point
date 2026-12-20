-- МЗС v18: подписки Web Push для отдельных устройств.
-- Выполнить один раз после migrate-v17.sql в Supabase SQL Editor.
-- Таблица закрыта RLS; доступ к ней есть только у серверной функции с service role.

begin;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  subscription jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions(user_id);

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant all on public.push_subscriptions to service_role;

commit;
