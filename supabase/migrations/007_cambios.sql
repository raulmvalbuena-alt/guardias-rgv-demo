-- 1) Una programación confirmada (runs.status = 'publicado') ya no se edita directamente: solo con las
--    funciones de abajo, que dejan registro (antes, después, quién, cuándo, tipo y motivo).
-- 2) Cambios entre profesionales (con aceptación del compañero) y cancelaciones libres.

create table if not exists assignment_changes (
  id bigserial primary key,
  run_id int not null references runs on delete cascade,
  day date not null, module text not null references modules(code),
  old_doctor text references doctors(code), new_doctor text references doctors(code),
  kind text not null check (kind in ('ajuste_rgv', 'cambio', 'cancelacion')),
  reason text, changed_by text not null, changed_at timestamptz not null default now()
);
create table if not exists swap_requests (
  id bigserial primary key,
  run_id int not null references runs on delete cascade,
  day date not null, module text not null references modules(code),
  from_doctor text not null references doctors(code), to_doctor text not null references doctors(code),
  from_email text not null, to_email text not null, reason text,
  status text not null default 'pendiente' check (status in ('pendiente', 'aceptado', 'rechazado', 'anulado')),
  created_at timestamptz not null default now(), resolved_at timestamptz
);
alter table assignment_changes enable row level security;
alter table swap_requests enable row level security;
create policy changes_rgv on assignment_changes for select to authenticated using (is_rgv());
create policy changes_own on assignment_changes for select to authenticated using (my_code() is not null and (old_doctor = my_code() or new_doctor = my_code()));
create policy swaps_rgv on swap_requests for select to authenticated using (is_rgv());
create policy swaps_own on swap_requests for select to authenticated using (my_code() is not null and (from_doctor = my_code() or to_doctor = my_code()));
grant select on assignment_changes, swap_requests to authenticated;
revoke all on assignment_changes, swap_requests from anon;
-- Nadie escribe directamente en estas tablas: solo las funciones (security definer)

-- Asignaciones: RGV solo modifica directamente las propuestas NO confirmadas
drop policy if exists assign_rgv on assignments;
create policy assign_rgv_read on assignments for select to authenticated using (is_rgv());
create policy assign_rgv_ins on assignments for insert to authenticated with check (is_rgv() and not exists (select 1 from runs r where r.id = run_id and r.status = 'publicado'));
create policy assign_rgv_upd on assignments for update to authenticated
  using (is_rgv() and not exists (select 1 from runs r where r.id = run_id and r.status = 'publicado'))
  with check (is_rgv() and not exists (select 1 from runs r where r.id = run_id and r.status = 'publicado'));
create policy assign_rgv_del on assignments for delete to authenticated using (is_rgv() and not exists (select 1 from runs r where r.id = run_id and r.status = 'publicado'));

-- Una programación confirmada no se puede "desconfirmar" ni sustituir por otra
create or replace function public.lock_published_run() returns trigger language plpgsql set search_path = public as $$
begin
  if old.status = 'publicado' and new.status is distinct from 'publicado' then
    raise exception 'La programación confirmada no se puede retirar: los cambios se hacen sobre ella y quedan registrados';
  end if;
  if new.status = 'publicado' and old.status is distinct from 'publicado'
     and exists (select 1 from runs r where r.period_id = new.period_id and r.status = 'publicado' and r.id <> new.id) then
    raise exception 'Este periodo ya tiene una programación confirmada';
  end if;
  return new;
end $$;
drop trigger if exists trg_lock_published_run on runs;
create trigger trg_lock_published_run before update on runs for each row execute function lock_published_run();

-- Comprobación básica de que un profesional puede hacer ese módulo ese día (mismas reglas que el motor)
create or replace function public.module_conflict(p_run int, p_day date, p_module text, p_doctor text) returns text
language plpgsql stable security definer set search_path = public as $$
declare blk text; mine text[]; prev_night boolean; pairs text[] := array['M1|T1','M2|T2A','M2|T2B','M3|T2A','M3|T2B','M4|T2C'];
begin
  select block into blk from modules where code = p_module;
  select coalesce(array_agg(module), '{}') into mine from assignments where run_id = p_run and day = p_day and doctor = p_doctor and module <> p_module;
  if exists (select 1 from unnest(mine) m join modules x on x.code = m where x.block = blk) then return 'ya tiene otro módulo de la misma franja ese día'; end if;
  if exists (select 1 from unnest(mine) m join modules x on x.code = m
             where not ((x.block = 'T' and blk = 'N') or (x.block = 'N' and blk = 'T')
                        or (m || '|' || p_module) = any(pairs) or (p_module || '|' || m) = any(pairs))) then
    return 'ese día ya tiene un módulo que no se puede combinar con este'; end if;
  select exists (select 1 from assignments a join modules x on x.code = a.module where a.run_id = p_run and a.doctor = p_doctor and a.day = p_day - 1 and x.block = 'N') into prev_night;
  if prev_night and blk <> 'N' then return 'sale de noche ese día'; end if;
  return null;
end $$;

create or replace function public.me_email() returns text language sql stable security definer set search_path = public as $$
  select email from auth.users where id = auth.uid()
$$;

-- RGV: ajuste sobre una programación confirmada (motivo obligatorio). Los afectados vuelven a aceptar.
create or replace function public.rgv_change(p_run int, p_day date, p_module text, p_doctor text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare cur text; why text;
begin
  if not is_rgv() then raise exception 'Solo la coordinación de RGV'; end if;
  if not exists (select 1 from runs where id = p_run and status = 'publicado') then raise exception 'Solo para programaciones confirmadas'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Indica el motivo del cambio'; end if;
  select doctor into cur from assignments where run_id = p_run and day = p_day and module = p_module for update;
  if not found then raise exception 'Módulo no encontrado'; end if;
  if cur is not distinct from p_doctor then return; end if;
  if p_doctor is not null then
    if not exists (select 1 from doctors where code = p_doctor and active) then raise exception 'Profesional no válido o inactivo'; end if;
    why := module_conflict(p_run, p_day, p_module, p_doctor);
    if why is not null then raise exception 'No se puede: %', why; end if;
  end if;
  update assignments set doctor = p_doctor where run_id = p_run and day = p_day and module = p_module;
  insert into assignment_changes(run_id, day, module, old_doctor, new_doctor, kind, reason, changed_by)
    values (p_run, p_day, p_module, cur, p_doctor, 'ajuste_rgv', trim(p_reason), coalesce(me_email(), 'RGV'));
  update swap_requests set status = 'anulado', resolved_at = now() where run_id = p_run and day = p_day and module = p_module and status = 'pendiente';
  delete from acceptances where run_id = p_run and doctor in (cur, p_doctor);
end $$;

-- Profesional: cancelar un módulo propio (libre). Queda vacante para que RGV lo ofrezca.
create or replace function public.doctor_cancel(p_run int, p_day date, p_module text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare me text := my_code();
begin
  if me is null then raise exception 'Sin acceso'; end if;
  if not exists (select 1 from runs where id = p_run and status = 'publicado') then raise exception 'Solo para programaciones confirmadas'; end if;
  if p_day < (now() at time zone 'Europe/Madrid')::date then raise exception 'No se puede cancelar un módulo de un día pasado'; end if;
  update assignments set doctor = null where run_id = p_run and day = p_day and module = p_module and doctor = me;
  if not found then raise exception 'Ese módulo no es tuyo'; end if;
  insert into assignment_changes(run_id, day, module, old_doctor, new_doctor, kind, reason, changed_by)
    values (p_run, p_day, p_module, me, null, 'cancelacion', nullif(trim(p_reason), ''), coalesce(me_email(), me));
  update swap_requests set status = 'anulado', resolved_at = now() where run_id = p_run and day = p_day and module = p_module and status = 'pendiente';
end $$;

-- Profesional: pedir a un compañero (por su correo) que se quede un módulo propio
create or replace function public.swap_request(p_run int, p_day date, p_module text, p_to_email text, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare me text := my_code(); dest text;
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
    values (p_run, p_day, p_module, me, dest, coalesce(me_email(), ''), lower(trim(p_to_email)), nullif(trim(p_reason), ''));
end $$;

-- El compañero acepta o rechaza; quien la pidió puede anularla mientras está pendiente
create or replace function public.swap_respond(p_id bigint, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me text := my_code(); r swap_requests; why text;
begin
  select * into r from swap_requests where id = p_id for update;
  if not found or r.status <> 'pendiente' then raise exception 'La solicitud ya no está pendiente'; end if;
  if me is null or me <> r.to_doctor then raise exception 'Esta solicitud no es para ti'; end if;
  if not p_accept then update swap_requests set status = 'rechazado', resolved_at = now() where id = p_id; return; end if;
  if r.day < (now() at time zone 'Europe/Madrid')::date then raise exception 'El día ya ha pasado'; end if;
  if not exists (select 1 from assignments where run_id = r.run_id and day = r.day and module = r.module and doctor = r.from_doctor) then
    update swap_requests set status = 'anulado', resolved_at = now() where id = p_id; raise exception 'El módulo ya no es de quien lo pidió'; end if;
  why := module_conflict(r.run_id, r.day, r.module, me);
  if why is not null then raise exception 'No puedes aceptarlo: %', why; end if;
  update assignments set doctor = me where run_id = r.run_id and day = r.day and module = r.module;
  insert into assignment_changes(run_id, day, module, old_doctor, new_doctor, kind, reason, changed_by)
    values (r.run_id, r.day, r.module, r.from_doctor, me, 'cambio', r.reason, coalesce(me_email(), me));
  update swap_requests set status = 'aceptado', resolved_at = now() where id = p_id;
end $$;
create or replace function public.swap_cancel(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  update swap_requests set status = 'anulado', resolved_at = now() where id = p_id and status = 'pendiente' and from_doctor = my_code();
  if not found then raise exception 'No se pudo anular'; end if;
end $$;

revoke execute on function public.module_conflict(int, date, text, text), public.me_email(), public.lock_published_run() from public, anon, authenticated;
revoke execute on function public.rgv_change(int, date, text, text, text), public.doctor_cancel(int, date, text, text),
  public.swap_request(int, date, text, text, text), public.swap_respond(bigint, boolean), public.swap_cancel(bigint) from public, anon;
grant execute on function public.rgv_change(int, date, text, text, text), public.doctor_cancel(int, date, text, text),
  public.swap_request(int, date, text, text, text), public.swap_respond(bigint, boolean), public.swap_cancel(bigint) to authenticated;
