-- Plantilla de la matriz de RGV: almacén privado, solo la coordinación RGV (con verificación en dos pasos) la lee o la cambia
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('plantillas', 'plantillas', false, 5242880, array['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do nothing;
create policy plantillas_rgv_read on storage.objects for select to authenticated using (bucket_id = 'plantillas' and public.is_rgv());
create policy plantillas_rgv_ins on storage.objects for insert to authenticated with check (bucket_id = 'plantillas' and public.is_rgv());
create policy plantillas_rgv_upd on storage.objects for update to authenticated using (bucket_id = 'plantillas' and public.is_rgv()) with check (bucket_id = 'plantillas' and public.is_rgv());
