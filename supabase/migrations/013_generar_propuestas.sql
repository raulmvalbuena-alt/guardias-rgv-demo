-- Generar propuestas: borra las anteriores del mismo periodo (salvo una programación ya publicada, que se conserva
-- con su historial) y pide dos nuevas al motor. Solo la coordinación RGV con verificación en dos pasos.
create or replace function public.generate_proposals(p_period int) returns int[]
language plpgsql security definer set search_path = public as $$
declare ids int[];
begin
  if not public.is_rgv() then raise exception 'Solo la coordinación RGV puede generar propuestas'; end if;
  if exists (select 1 from runs where period_id = p_period and status = 'en_curso') then
    raise exception 'El motor está calculando las propuestas de este periodo. Espera a que termine.';
  end if;
  delete from runs where period_id = p_period and status in ('ok', 'error', 'solicitado');
  with n as (insert into runs (period_id, scenario) values (p_period, 'cobertura'), (p_period, 'sin_exceso') returning id)
  select array_agg(id order by id) into ids from n;
  return ids;
end $$;
revoke execute on function public.generate_proposals(int) from public, anon;
grant execute on function public.generate_proposals(int) to authenticated;
