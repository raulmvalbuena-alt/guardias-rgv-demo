-- Aceptación de los módulos por cada profesional colaborador (o aviso de incidencia)
create table if not exists acceptances (
  run_id int references runs on delete cascade,
  doctor text references doctors(code),
  status text not null check (status in ('aceptado', 'incidencia')),
  comment text,
  updated_at timestamptz not null default now(),
  primary key (run_id, doctor)
);
alter table acceptances enable row level security;
create policy accept_rgv on acceptances for select to authenticated using (is_rgv());
create policy accept_own_read on acceptances for select to authenticated using (doctor = my_code());
create policy accept_own_ins on acceptances for insert to authenticated
  with check (doctor = my_code() and exists (select 1 from runs r where r.id = run_id and r.status = 'publicado')
    and exists (select 1 from assignments a where a.run_id = acceptances.run_id and a.doctor = my_code()));
create policy accept_own_upd on acceptances for update to authenticated
  using (doctor = my_code()) with check (doctor = my_code() and exists (select 1 from runs r where r.id = run_id and r.status = 'publicado'));
grant select, insert, update on acceptances to authenticated;
revoke all on acceptances from anon;
