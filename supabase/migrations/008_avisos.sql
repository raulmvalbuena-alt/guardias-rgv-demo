-- Avisos: "visto" por coordinador, suscripciones push por dispositivo y claves VAPID (solo servidor)
create table if not exists rgv_seen (user_id uuid primary key default auth.uid(), seen_at timestamptz not null default now());
alter table rgv_seen enable row level security;
create policy seen_own on rgv_seen for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on rgv_seen from anon; grant select, insert, update on rgv_seen to authenticated;

create table if not exists push_subscriptions (
  id bigserial primary key, user_id uuid not null default auth.uid(),
  endpoint text not null unique, p256dh text not null, auth text not null,
  user_agent text, created_at timestamptz not null default now());
alter table push_subscriptions enable row level security;
create policy push_own on push_subscriptions for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on push_subscriptions from anon; grant select, insert, delete on push_subscriptions to authenticated;
grant usage on sequence push_subscriptions_id_seq to authenticated;

create table if not exists push_config (id int primary key check (id = 1), public_key text not null, private_key text not null);
alter table push_config enable row level security;   -- sin políticas: solo la clave de servidor la lee
revoke all on push_config from anon, authenticated;

alter table assignment_changes add column if not exists notified_at timestamptz;
alter table swap_requests add column if not exists notified_status text;

-- Las funciones de cambios devuelven el id, para poder avisar
drop function if exists public.rgv_change(int, date, text, text, text);
drop function if exists public.doctor_cancel(int, date, text, text);
drop function if exists public.swap_request(int, date, text, text, text);
drop function if exists public.swap_respond(bigint, boolean);

create function public.rgv_change(p_run int, p_day date, p_module text, p_doctor text, p_reason text) returns bigint
language plpgsql security definer set search_path = public as $$
declare cur text; why text; nid bigint;
begin
  if not is_rgv() then raise exception 'Solo la coordinación de RGV'; end if;
  if not exists (select 1 from runs where id = p_run and status = 'publicado') then raise exception 'Solo para programaciones confirmadas'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Indica el motivo del cambio'; end if;
  select doctor into cur from assignments where run_id = p_run and day = p_day and module = p_module for update;
  if not found then raise exception 'Módulo no encontrado'; end if;
  if cur is not distinct from p_doctor then return null; end if;
  if p_doctor is not null then
    if not exists (select 1 from doctors where code = p_doctor and active) then raise exception 'Profesional no válido o inactivo'; end if;
    why := module_conflict(p_run, p_day, p_module, p_doctor);
    if why is not null then raise exception 'No se puede: %', why; end if;
  end if;
  update assignments set doctor = p_doctor where run_id = p_run and day = p_day and module = p_module;
  insert into assignment_changes(run_id, day, module, old_doctor, new_doctor, kind, reason, changed_by)
    values (p_run, p_day, p_module, cur, p_doctor, 'ajuste_rgv', trim(p_reason), coalesce(me_email(), 'RGV')) returning id into nid;
  update swap_requests set status = 'anulado', resolved_at = now() where run_id = p_run and day = p_day and module = p_module and status = 'pendiente';
  delete from acceptances where run_id = p_run and doctor in (cur, p_doctor);
  return nid;
end $$;

create function public.doctor_cancel(p_run int, p_day date, p_module text, p_reason text) returns bigint
language plpgsql security definer set search_path = public as $$
declare me text := my_code(); nid bigint;
begin
  if me is null then raise exception 'Sin acceso'; end if;
  if not exists (select 1 from runs where id = p_run and status = 'publicado') then raise exception 'Solo para programaciones confirmadas'; end if;
  if p_day < (now() at time zone 'Europe/Madrid')::date then raise exception 'No se puede cancelar un módulo de un día pasado'; end if;
  update assignments set doctor = null where run_id = p_run and day = p_day and module = p_module and doctor = me;
  if not found then raise exception 'Ese módulo no es tuyo'; end if;
  insert into assignment_changes(run_id, day, module, old_doctor, new_doctor, kind, reason, changed_by)
    values (p_run, p_day, p_module, me, null, 'cancelacion', nullif(trim(p_reason), ''), coalesce(me_email(), me)) returning id into nid;
  update swap_requests set status = 'anulado', resolved_at = now() where run_id = p_run and day = p_day and module = p_module and status = 'pendiente';
  return nid;
end $$;

create function public.swap_request(p_run int, p_day date, p_module text, p_to_email text, p_reason text) returns bigint
language plpgsql security definer set search_path = public as $$
declare me text := my_code(); dest text; nid bigint;
begin
  if me is null then raise exception 'Sin acceso'; end if;
  if not exists (select 1 from runs where id = p_run and status = 'publicado') then raise exception 'Solo para programaciones confirmadas'; end if;
  if p_day < (now() at time zone 'Europe/Madrid')::date then raise exception 'No se puede cambiar un módulo de un día pasado'; end if;
  if not exists (select 1 from assignments where run_id = p_run and day = p_day and module = p_module and doctor = me) then raise exception 'Ese módulo no es tuyo'; end if;
  select code into dest from doctors where lower(email) = lower(trim(p_to_email)) and active;
  if dest is null or dest = me then raise exception 'No encontramos a otro profesional activo con ese correo'; end if;
  if exists (select 1 from swap_requests where run_id = p_run and day = p_day and module = p_module and status = 'pendiente') then
    raise exception 'Ya hay una solicitud pendiente para este módulo'; end if;
  insert into swap_requests(run_id, day, module, from_doctor, to_doctor, from_email, to_email, reason)
    values (p_run, p_day, p_module, me, dest, coalesce(me_email(), ''), lower(trim(p_to_email)), nullif(trim(p_reason), '')) returning id into nid;
  return nid;
end $$;

create function public.swap_respond(p_id bigint, p_accept boolean) returns bigint
language plpgsql security definer set search_path = public as $$
declare me text := my_code(); r swap_requests; why text;
begin
  select * into r from swap_requests where id = p_id for update;
  if not found or r.status <> 'pendiente' then raise exception 'La solicitud ya no está pendiente'; end if;
  if me is null or me <> r.to_doctor then raise exception 'Esta solicitud no es para ti'; end if;
  if not p_accept then update swap_requests set status = 'rechazado', resolved_at = now() where id = p_id; return p_id; end if;
  if r.day < (now() at time zone 'Europe/Madrid')::date then raise exception 'El día ya ha pasado'; end if;
  if not exists (select 1 from assignments where run_id = r.run_id and day = r.day and module = r.module and doctor = r.from_doctor) then
    update swap_requests set status = 'anulado', resolved_at = now() where id = p_id; raise exception 'El módulo ya no es de quien lo pidió'; end if;
  why := module_conflict(r.run_id, r.day, r.module, me);
  if why is not null then raise exception 'No puedes aceptarlo: %', why; end if;
  update assignments set doctor = me where run_id = r.run_id and day = r.day and module = r.module;
  insert into assignment_changes(run_id, day, module, old_doctor, new_doctor, kind, reason, changed_by)
    values (r.run_id, r.day, r.module, r.from_doctor, me, 'cambio', r.reason, coalesce(me_email(), me));
  update swap_requests set status = 'aceptado', resolved_at = now() where id = p_id;
  return p_id;
end $$;

revoke execute on function public.rgv_change(int, date, text, text, text), public.doctor_cancel(int, date, text, text),
  public.swap_request(int, date, text, text, text), public.swap_respond(bigint, boolean) from public, anon;
grant execute on function public.rgv_change(int, date, text, text, text), public.doctor_cancel(int, date, text, text),
  public.swap_request(int, date, text, text, text), public.swap_respond(bigint, boolean) to authenticated;
