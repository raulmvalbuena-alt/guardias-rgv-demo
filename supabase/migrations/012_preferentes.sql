-- Profesionales preferentes del periodo: RGV los marca cada mes y el motor les da primero las horas que pidieron (hasta su máximo).
-- Solo la coordinación RGV (con verificación en dos pasos) la ve y la cambia; los profesionales no tienen acceso.
create table if not exists period_priority (
  period_id int not null references periods on delete cascade,
  doctor text not null references doctors on delete cascade,
  marked_by text default auth.email(),
  marked_at timestamptz not null default now(),
  primary key (period_id, doctor)
);
alter table period_priority enable row level security;
revoke all on period_priority from anon;
grant select, insert, delete on period_priority to authenticated;
create policy period_priority_rgv_sel on period_priority for select to authenticated using (public.is_rgv());
create policy period_priority_rgv_ins on period_priority for insert to authenticated with check (public.is_rgv());
create policy period_priority_rgv_del on period_priority for delete to authenticated using (public.is_rgv());
