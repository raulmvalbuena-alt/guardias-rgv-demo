-- Usuarios de la demo: cambia los correos por los tuyos de prueba y ejecútalo.
insert into rgv_admins (email) values ('CORREO_RGV@ejemplo.com') on conflict do nothing;
update doctors set email = 'CORREO_MEDICO_1@ejemplo.com' where code = 'P13';
-- update doctors set email = 'CORREO_MEDICO_2@ejemplo.com' where code = 'P03';
