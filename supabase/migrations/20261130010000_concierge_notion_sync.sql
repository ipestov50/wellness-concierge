-- Notion → Supabase: каждая строка Notion-плейбука помнит id своей страницы, чтобы повторная синхронизация обновляла, а не дублировала.
alter table public.concierge_knowledge add column if not exists notion_page_id text unique;
