-- МЗС v15: отключить копирование мака при редактировании.
-- Координаты и адрес существующего мака больше не меняются из интерфейса.
-- Выполнить один раз после migrate-v14.sql в SQL Editor Supabase.

DROP FUNCTION IF EXISTS public.fork_collection_place(uuid, uuid, jsonb, text);

NOTIFY pgrst, 'reload schema';
