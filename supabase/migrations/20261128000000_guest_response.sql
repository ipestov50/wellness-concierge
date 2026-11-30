-- Гостевой портал: «✓ Approve» / «✎ Adjust» на карточке. Гость отвечает по секретной ссылке, без входа.
-- Ответ пишется в сам запрос: доска владельца сразу видит новый статус и флаг «Нужна проверка».
alter table public.requests add column if not exists guest_response text check (guest_response in ('approved', 'adjust'));
alter table public.requests add column if not exists guest_feedback text;
alter table public.requests add column if not exists guest_responded_at timestamptz;

-- поездка по токену (так же, как в trip_portal): прямая ссылка поездки или постоянная ссылка клиента. Только для других security definer функций.
create or replace function public.trip_portal_trip(p_token text)
returns public.trips language plpgsql security definer set search_path = public stable as $$
declare t public.trips%rowtype;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{20,64}$' then return null; end if;
  select * into t from public.trips where share_token = p_token;
  if not found then
    select tr.* into t from public.trips tr join public.clients cl on cl.id = tr.client_id
     where cl.portal_token = p_token and cl.owner_id = tr.owner_id
     order by case when current_date between tr.start_date and coalesce(tr.end_date, tr.start_date) then 0
                   when tr.start_date >= current_date then 1 else 2 end,
              case when tr.start_date >= current_date then tr.start_date end asc nulls last,
              tr.start_date desc nulls last
     limit 1;
    if not found then return null; end if;
  end if;
  return t;
end $$;
revoke all on function public.trip_portal_trip(text) from public, anon, authenticated;

-- ответ гостя на один пункт; пункт ищется по тому же ключу, что и в портале: дата, время, название
create or replace function public.trip_portal_respond(p_token text, p_date date, p_time text, p_title text, p_action text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t public.trips%rowtype; z text; rid uuid;
  note text := nullif(left(btrim(coalesce(p_note, '')), 400), '');
begin
  if p_action not in ('approve', 'adjust') or p_date is null or nullif(btrim(coalesce(p_title, '')), '') is null then return null; end if;
  if p_action = 'adjust' and note is null then return null; end if;
  t := public.trip_portal_trip(p_token);
  if t.id is null then return null; end if;
  z := coalesce(t.tz, 'Europe/Paris');
  select r.id into rid from public.requests r
   where r.client_id = t.client_id and r.owner_id = t.owner_id
     and r.summary = p_title
     and (coalesce(r.deadline, r.updated_at) at time zone z)::date = p_date
     and coalesce(to_char(r.deadline at time zone z, 'HH24:MI'), '') = coalesce(p_time, '')
     and r.status <> 'cancelled' and r.archived_at is null
   order by r.updated_at desc limit 1;
  if rid is null then return null; end if;
  if p_action = 'approve' then
    update public.requests set guest_response = 'approved', guest_feedback = null, guest_responded_at = now(),
           status = case when status in ('new', 'clarifying', 'sourcing', 'awaiting_approval', 'booking') then 'confirmed' else status end
     where id = rid;
  else
    update public.requests set guest_response = 'adjust', guest_feedback = note, guest_responded_at = now(), needs_review = true
     where id = rid;
  end if;
  return jsonb_build_object('ok', true, 'state', case when p_action = 'approve' then 'approved' else 'adjust' end);
end $$;
revoke all on function public.trip_portal_respond(text, date, text, text, text, text) from public;
grant execute on function public.trip_portal_respond(text, date, text, text, text, text) to anon, authenticated;

-- уже данные ответы гостя: чтобы кнопка осталась «Approved» после перезагрузки
create or replace function public.trip_portal_responses(p_token text)
returns jsonb language plpgsql security definer set search_path = public stable as $$
declare t public.trips%rowtype; z text;
begin
  t := public.trip_portal_trip(p_token);
  if t.id is null then return '[]'::jsonb; end if;
  z := coalesce(t.tz, 'Europe/Paris');
  return coalesce((select jsonb_agg(jsonb_build_object(
            'date', to_char((coalesce(r.deadline, r.updated_at) at time zone z)::date, 'YYYY-MM-DD'),
            'time', to_char(r.deadline at time zone z, 'HH24:MI'),
            'title', r.summary, 'state', r.guest_response, 'note', r.guest_feedback))
          from public.requests r
         where r.client_id = t.client_id and r.owner_id = t.owner_id and r.guest_response is not null), '[]'::jsonb);
end $$;
revoke all on function public.trip_portal_responses(text) from public;
grant execute on function public.trip_portal_responses(text) to anon, authenticated;
