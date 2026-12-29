-- Doblajes: además de aceptarlos, el profesional puede decir que los prefiere. El motor busca entonces días completos
-- (mañana + tarde, o tarde + noche) para él, sin saltarse sus límites ni los descansos.
alter table prefs add column if not exists prefer_mt boolean not null default false;
alter table prefs add column if not exists prefer_tn boolean not null default false;
alter table prefs drop constraint if exists prefs_prefer_needs_accept;
alter table prefs add constraint prefs_prefer_needs_accept check ((not prefer_mt or accept_mt) and (not prefer_tn or accept_tn));
