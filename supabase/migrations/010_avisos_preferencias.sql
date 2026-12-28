-- Avisos a RGV cuando un profesional envía o modifica sus preferencias
alter table rgv_admins add column if not exists notify_prefs boolean not null default true;

create table if not exists pref_events (
  id bigserial primary key, period_id int not null references periods on delete cascade, doctor text not null references doctors,
  kind text not null check (kind in ('enviada', 'modificada')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), notified_at timestamptz);
create index if not exists pref_events_upd on pref_events (updated_at desc);
alter table pref_events enable row level security;
create policy pref_events_rgv on pref_events for select to authenticated using (is_rgv());
revoke all on pref_events from anon; grant select on pref_events to authenticated;

-- Un solo aviso por envío: los cambios seguidos (pendientes o avisados hace menos de 30 min) se agrupan en el mismo
create or replace function public.log_pref_event(p_period int, p_doctor text, p_kind text) returns void
language plpgsql security definer set search_path = public as $$
declare ev pref_events;
begin
  select * into ev from pref_events where period_id = p_period and doctor = p_doctor
    and (notified_at is null or notified_at > now() - interval '30 minutes') order by id desc limit 1;
  if found then update pref_events set updated_at = now() where id = ev.id;
  else insert into pref_events(period_id, doctor, kind) values (p_period, p_doctor, p_kind); end if;
end $$;
revoke execute on function public.log_pref_event(int, text, text) from public, anon, authenticated;

-- Solo cuenta lo que hace el propio profesional desde la app (no las cargas de RGV)
create or replace function public.trg_prefs_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if my_code() is distinct from new.doctor or new.submitted_at is null then return new; end if;
  if tg_op = 'INSERT' or old.submitted_at is null then perform log_pref_event(new.period_id, new.doctor, 'enviada');
  elsif (to_jsonb(new) - 'updated_at' - 'submitted_at') is distinct from (to_jsonb(old) - 'updated_at' - 'submitted_at')
     or new.submitted_at is distinct from old.submitted_at then perform log_pref_event(new.period_id, new.doctor, 'modificada'); end if;
  return new;
end $$;
drop trigger if exists prefs_event on prefs;
create trigger prefs_event after insert or update on prefs for each row execute function trg_prefs_event();

create or replace function public.trg_avail_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare r availability;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if my_code() is distinct from r.doctor then return null; end if;
  if exists (select 1 from prefs where period_id = r.period_id and doctor = r.doctor and submitted_at is not null) then
    perform log_pref_event(r.period_id, r.doctor, 'modificada'); end if;
  return null;
end $$;
drop trigger if exists avail_event on availability;
create trigger avail_event after insert or update or delete on availability for each row execute function trg_avail_event();

-- Cada administrador decide si quiere el aviso en el móvil
create or replace function public.my_notify_prefs() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select notify_prefs from rgv_admins where lower(email) = lower(me_email())), false) where is_rgv() $$;
create or replace function public.set_notify_prefs(p boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_rgv() then raise exception 'Solo la coordinación de RGV'; end if;
  update rgv_admins set notify_prefs = p where lower(email) = lower(me_email());
end $$;
revoke execute on function public.my_notify_prefs(), public.set_notify_prefs(boolean) from public, anon;
grant execute on function public.my_notify_prefs(), public.set_notify_prefs(boolean) to authenticated;
