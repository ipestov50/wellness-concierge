-- Jarvis may save a few short auto-generated rules for a city that has none yet (rows are tagged "auto_generated"). Anonymous stays blocked.
grant insert on public.concierge_knowledge to authenticated;
drop policy if exists "authenticated_insert" on public.concierge_knowledge;
create policy "authenticated_insert" on public.concierge_knowledge for insert to authenticated with check (true);
