-- Copia de lo que el profesional envió por última vez: permite enseñarle qué cambia antes de reenviar
alter table prefs add column if not exists sent_snapshot jsonb;
