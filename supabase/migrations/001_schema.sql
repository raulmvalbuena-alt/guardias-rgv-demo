-- Guardias RGV · demo. Esquema, seguridad por rol (RLS) y catálogo de módulos.
create table if not exists modules (
  code text primary key, block text not null check (block in ('M','T','N')),
  start_hour int not null, hours int not null, label text not null, sort int not null);
insert into modules values
 ('M1','M',8,7,'08–15 h',1),('M2','M',8,8,'08–16 h',2),('M3','M',10,6,'10–16 h',3),('M4','M',11,5,'11–16 h · Cons. rápida',4),
 ('T1','T',15,7,'15–22 h',5),('T2A','T',16,6,'16–22 h',6),('T2B','T',16,6,'16–22 h',7),('T2C','T',16,6,'16–22 h · Cons. rápida',8),
 ('N1','N',22,10,'22–08 h',9),('N2','N',22,10,'22–08 h',10)
on conflict do nothing;

create table if not exists doctors (
  code text primary key, display_name text not null, is_senior boolean not null default false,
  email text unique, active boolean not null default true);
create table if not exists rgv_admins (email text primary key);

create table if not exists periods (
  id serial primary key, name text not null, start_date date not null, end_date date not null,
  deadline date, status text not null default 'abierto'
  check (status in ('abierto','cerrado','propuesta','publicado')));
create table if not exists holidays (period_id int references periods on delete cascade, day date, name text, primary key (period_id, day));

create table if not exists prefs (
  period_id int references periods on delete cascade, doctor text references doctors,
  full_availability boolean not null default false,
  mode text not null default 'elegir' check (mode in ('elegir','todos')),
  hours_min int, hours_max int, max_nights int, max_weekends int,
  accept_2nights boolean not null default false, accept_mt boolean not null default true,
  accept_tn boolean not null default true, max_continuous int not null default 17,
  accept_tm boolean not null default false, notes text,
  submitted_at timestamptz, updated_at timestamptz default now(),
  primary key (period_id, doctor));
create table if not exists availability (
  period_id int references periods on delete cascade, doctor text references doctors,
  day date not null, module text references modules, available boolean not null,
  primary key (period_id, doctor, day, module));

create table if not exists runs (
  id serial primary key, period_id int references periods on delete cascade,
  scenario text not null check (scenario in ('cobertura','sin_exceso')),
  status text not null default 'solicitado' check (status in ('solicitado','en_curso','ok','error','aprobado','publicado')),
  requested_at timestamptz default now(), finished_at timestamptz, summary jsonb, error text);
create table if not exists assignments (
  run_id int references runs on delete cascade, day date not null, module text references modules,
  doctor text references doctors, senior_ref boolean not null default false,
  primary key (run_id, day, module));
create table if not exists approvals (
  id serial primary key, run_id int references runs on delete cascade, doctor text references doctors,
  kind text not null, detail text not null,
  decision text not null default 'pendiente' check (decision in ('pendiente','aprobado','cambiar')));
create table if not exists conflicts (id serial primary key, run_id int references runs on delete cascade, detail text not null);

-- Quién es quién (por el correo del usuario autenticado)
create or replace function is_rgv() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from rgv_admins where lower(email) = lower(auth.jwt() ->> 'email')) $$;
create or replace function my_code() returns text language sql stable security definer set search_path = public as
$$ select code from doctors where lower(email) = lower(auth.jwt() ->> 'email') $$;
revoke all on function is_rgv() from public; revoke all on function my_code() from public;
grant execute on function is_rgv() to authenticated; grant execute on function my_code() to authenticated;

alter table modules enable row level security; alter table doctors enable row level security;
alter table rgv_admins enable row level security; alter table periods enable row level security;
alter table holidays enable row level security; alter table prefs enable row level security;
alter table availability enable row level security; alter table runs enable row level security;
alter table assignments enable row level security; alter table approvals enable row level security;
alter table conflicts enable row level security;

-- Lectura común para usuarios autenticados
create policy modules_read on modules for select to authenticated using (true);
create policy periods_read on periods for select to authenticated using (true);
create policy holidays_read on holidays for select to authenticated using (true);
create policy doctors_read on doctors for select to authenticated using (is_rgv() or code = my_code());
create policy admins_read on rgv_admins for select to authenticated using (is_rgv());
-- RGV gestiona todo
create policy periods_rgv on periods for all to authenticated using (is_rgv()) with check (is_rgv());
create policy holidays_rgv on holidays for all to authenticated using (is_rgv()) with check (is_rgv());
create policy doctors_rgv on doctors for all to authenticated using (is_rgv()) with check (is_rgv());
create policy runs_rgv on runs for all to authenticated using (is_rgv()) with check (is_rgv());
create policy assign_rgv on assignments for all to authenticated using (is_rgv()) with check (is_rgv());
create policy approvals_rgv on approvals for all to authenticated using (is_rgv()) with check (is_rgv());
create policy conflicts_rgv on conflicts for all to authenticated using (is_rgv()) with check (is_rgv());
create policy prefs_rgv on prefs for select to authenticated using (is_rgv());
create policy avail_rgv on availability for select to authenticated using (is_rgv());
-- El médico: sus preferencias (solo mientras el periodo está abierto) y su cuadrante publicado
create policy prefs_own_read on prefs for select to authenticated using (doctor = my_code());
create policy prefs_own_write on prefs for insert to authenticated
  with check (doctor = my_code() and exists (select 1 from periods p where p.id = period_id and p.status = 'abierto'));
create policy prefs_own_update on prefs for update to authenticated
  using (doctor = my_code() and exists (select 1 from periods p where p.id = period_id and p.status = 'abierto'))
  with check (doctor = my_code());
create policy avail_own_read on availability for select to authenticated using (doctor = my_code());
create policy avail_own_ins on availability for insert to authenticated
  with check (doctor = my_code() and exists (select 1 from periods p where p.id = period_id and p.status = 'abierto'));
create policy avail_own_upd on availability for update to authenticated
  using (doctor = my_code() and exists (select 1 from periods p where p.id = period_id and p.status = 'abierto'))
  with check (doctor = my_code());
create policy avail_own_del on availability for delete to authenticated
  using (doctor = my_code() and exists (select 1 from periods p where p.id = period_id and p.status = 'abierto'));
create policy runs_pub on runs for select to authenticated using (status = 'publicado');
create policy assign_own on assignments for select to authenticated
  using (doctor = my_code() and exists (select 1 from runs r where r.id = run_id and r.status = 'publicado'));

create index if not exists assignments_doctor on assignments (doctor);
create index if not exists availability_doctor on availability (doctor, period_id);

-- Permisos para la API (las políticas RLS de arriba deciden qué filas ve cada uno)
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on all tables in schema public from anon;
revoke execute on function public.is_rgv() from anon; revoke execute on function public.my_code() from anon;
