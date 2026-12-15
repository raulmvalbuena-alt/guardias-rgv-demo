-- Endurecimiento tras la revisión de seguridad (15/12/2026)

-- 1. Roles solo con correo verificado: se lee el correo de auth.users (confirmado), no el que traiga el token.
create or replace function public.is_rgv() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from rgv_admins a join auth.users u on lower(u.email) = lower(a.email)
                 where u.id = auth.uid() and u.email_confirmed_at is not null)
$$;
create or replace function public.my_code() returns text language sql stable security definer set search_path = public as $$
  select d.code from doctors d join auth.users u on lower(u.email) = lower(d.email)
  where u.id = auth.uid() and u.email_confirmed_at is not null and d.active
$$;
revoke execute on function public.is_rgv(), public.my_code() from public, anon;
grant execute on function public.is_rgv(), public.my_code() to authenticated;

-- 2. Al modificar una fila, la fila resultante debe seguir cumpliendo las mismas condiciones
--    (antes se podía mover disponibilidad o preferencias a un periodo ya cerrado).
drop policy if exists avail_own_upd on availability;
create policy avail_own_upd on availability for update to authenticated
  using (doctor = my_code() and exists (select 1 from periods p where p.id = period_id and p.status = 'abierto'))
  with check (doctor = my_code() and exists (select 1 from periods p where p.id = period_id and p.status = 'abierto'));
drop policy if exists prefs_own_update on prefs;
create policy prefs_own_update on prefs for update to authenticated
  using (doctor = my_code() and exists (select 1 from periods p where p.id = period_id and p.status = 'abierto'))
  with check (doctor = my_code() and exists (select 1 from periods p where p.id = period_id and p.status = 'abierto'));
drop policy if exists accept_own_upd on acceptances;
create policy accept_own_upd on acceptances for update to authenticated
  using (doctor = my_code())
  with check (doctor = my_code() and exists (select 1 from runs r where r.id = run_id and r.status = 'publicado')
    and exists (select 1 from assignments a where a.run_id = acceptances.run_id and a.doctor = my_code()));

-- 3. Privilegios mínimos: fuera TRUNCATE, TRIGGER y REFERENCES (TRUNCATE no pasa por RLS)
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;
alter default privileges in schema public revoke truncate, trigger, references on tables from anon, authenticated;

-- 4. Las horas por profesional no se guardan en el resumen visible
update runs set summary = summary::jsonb - 'hours' where summary::jsonb ? 'hours';
