-- МЗС v19: независимые настройки Web Push для сообщений и истории активности.
-- Выполнить один раз после migrate-v18.sql в Supabase SQL Editor.

begin;

alter table public.push_subscriptions
  add column if not exists messages_enabled boolean not null default true,
  add column if not exists activity_enabled boolean not null default false;

commit;
