-- Jarvis knowledge base: city insights, partner notes, logistics and etiquette that are injected into every Jarvis prompt.
-- city = NULL means a global Les Clefs d'Or standard. Idempotent: safe to run more than once.
create table if not exists public.concierge_knowledge (
  id          uuid primary key default gen_random_uuid(),
  city        text,
  category    text not null check (category in ('local_insight', 'partner', 'logistics', 'etiquette')),
  title       text not null,
  content     text not null,
  tags        jsonb default '[]',
  is_active   boolean default true,
  created_at  timestamptz default now()
);
create index if not exists concierge_knowledge_active_city_idx on public.concierge_knowledge (is_active, city);

-- Доступ как у остальных таблиц: анонимным ничего; вошедший пользователь только читает; писать можно из SQL-редактора или сервисным ключом.
alter table public.concierge_knowledge enable row level security;
revoke all on public.concierge_knowledge from anon;
grant select on public.concierge_knowledge to authenticated;
drop policy if exists "authenticated_read" on public.concierge_knowledge;
create policy "authenticated_read" on public.concierge_knowledge for select to authenticated using (is_active);

-- стартовые записи: только если таблица пуста
insert into public.concierge_knowledge (city, category, title, content, tags)
select v.city, v.category, v.title, v.content, v.tags
from (values
  (null, 'etiquette', 'First 24 hours after a long-haul flight',
   'Protect the first day: no packed multi-stop sightseeing. Offer a bridge (light breakfast, thermal lounge or quiet orientation by chauffeur), early check-in if possible, and keep the first evening unhurried. Energy and mood decide how the whole stay feels.',
   '["arrival", "jet-lag", "pacing"]'::jsonb),
  (null, 'local_insight', 'Wellness pacing around meals',
   'Keep heavy meals and heat or deep-tissue treatments at least 90 minutes apart. A treatment of 60-90 minutes followed by a 60-90 minute return to the hotel and dressing time is the gold standard before a fine-dining dinner.',
   '["spa", "pacing", "dining"]'::jsonb),
  (null, 'etiquette', 'Discretion and tone',
   'Never mention a guest by name outside the booking. Offer one or two considered choices rather than a list. Confirm allergies and dietary needs with every venue before the guest arrives, and keep the stop-list visible on every handover.',
   '["discretion", "allergies", "tone"]'::jsonb),
  ('Dubai', 'logistics', 'Evening traffic around DIFC and Downtown',
   'On weekdays allow an extra 30-45 minutes between roughly 17:30 and 20:00 for transfers to and from DIFC and Downtown. A 19:30 table in these areas needs a hotel departure well before 18:45. Always confirm the drive time with the chauffeur.',
   '["traffic", "transfers", "difc", "downtown"]'::jsonb),
  ('Dubai', 'local_insight', 'Fridays start slower',
   'Late Friday morning and the midday prayer window are quieter and some venues and spas open or resume later. Confirm opening times for Friday bookings and avoid tight morning plans.',
   '["friday", "opening-hours"]'::jsonb),
  ('Dubai', 'partner', 'High-energy dining: terrace versus indoors',
   'Lively venues in the Zuma and Nobu style are loud and social by design. The terrace is usually pleasant from about November to April and too hot in summer, when indoor seating is the better choice. Ask for table placement (terrace, lively main room, quieter corner) rather than a menu format.',
   '["dining", "zuma", "nobu", "seating", "high-energy"]'::jsonb),
  ('Paris', 'local_insight', 'Museum closing days',
   'Many major museums close one weekday: the Louvre and the Centre Pompidou on Tuesdays, the Musee d''Orsay on Mondays. Always check the venue''s calendar for the exact date, and book timed entry or private access in advance.',
   '["museums", "closures", "culture"]'::jsonb),
  ('Mallorca', 'local_insight', 'Mediterranean summer rhythm and sea conditions',
   'In July and August plan beach, boat and terrace time before about 11:00 or after 17:00 and keep midday for shade and spa. Lunch is late (from about 14:00) and dinner from about 21:00. Sea plans depend on wind, so keep an indoor alternative ready, and note that many coastal restaurants close from November to March.',
   '["summer", "yacht", "beach", "seasonal"]'::jsonb)
) as v(city, category, title, content, tags)
where not exists (select 1 from public.concierge_knowledge);
