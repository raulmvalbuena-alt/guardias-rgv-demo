-- RGV: verificación en dos pasos obligatoria (aal2). Profesionales: opcional, pero si la activan se exige siempre.
create or replace function public.is_rgv() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2' and exists (
    select 1 from rgv_admins a join auth.users u on lower(u.email) = lower(a.email)
    where u.id = auth.uid() and u.email_confirmed_at is not null)
$$;
create or replace function public.my_code() returns text language sql stable security definer set search_path = public as $$
  select d.code from doctors d join auth.users u on lower(u.email) = lower(d.email)
  where u.id = auth.uid() and u.email_confirmed_at is not null and d.active
    and (coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
         or not exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified'))
$$;
create or replace function public.rgv_status() returns text language sql stable security definer set search_path = public as $$
  select case
    when not exists (select 1 from rgv_admins a join auth.users u on lower(u.email) = lower(a.email)
                     where u.id = auth.uid() and u.email_confirmed_at is not null) then 'no'
    when coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2' then 'rgv'
    else 'rgv_sin_2fa' end
$$;
revoke execute on function public.is_rgv(), public.my_code(), public.rgv_status() from public, anon;
grant execute on function public.is_rgv(), public.my_code(), public.rgv_status() to authenticated;
