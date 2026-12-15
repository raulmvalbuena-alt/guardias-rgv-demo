# Guardias RGV · demo

Demo de la app de gestión de módulos de urgencias con médicos autónomos: los médicos marcan su disponibilidad, un motor de optimización propone el cuadrante y RGV lo revisa, aprueba y publica.

**Estado:** demo de validación. Usa datos de ejemplo con códigos (P01–P17), sin nombres reales.

## Cómo funciona

| Parte | Qué hace | Dónde vive |
| --- | --- | --- |
| Web (`docs/`) | Pantallas del médico (Mis datos, Mi disponibilidad, Mi cuadrante) y de RGV (Panel, Revisión, Médicos) | GitHub Pages |
| Base de datos (`supabase/`) | Preferencias, disponibilidad, propuestas y aprobaciones. Cada médico solo ve lo suyo; RGV ve todo (RLS) | Supabase (UE) |
| Motor (`motor/`) | Reparte los módulos con OR-Tools CP-SAT respetando descansos, disponibilidad y límites | GitHub Actions |

El acceso es con un enlace al correo (sin contraseña). El rol sale del correo: si está en `rgv_admins` entra como RGV; si está en `doctors.email`, como ese médico.

Cuando RGV pulsa **Generar**, se crean dos ejecuciones `solicitado` (cobertura completa y sin superar máximos). La Action `Motor de reparto` revisa cada 10 minutos (o a mano desde Actions), calcula y guarda el resultado.

## Puesta en marcha

1. **Supabase:** aplicar `supabase/migrations/001_schema.sql` y `002_demo_seed.sql`. Dar de alta los correos: `insert into rgv_admins values ('tu@correo')` y `update doctors set email='otro@correo' where code='P13'`.
2. **Auth → URL Configuration:** poner la URL de GitHub Pages como *Site URL* y en *Redirect URLs*.
3. **Web:** en `docs/config.js`, la URL del proyecto y la clave publicable (es pública por diseño; la seguridad la dan las políticas RLS).
4. **GitHub Pages:** Settings → Pages → *Deploy from a branch* → `main` / `docs`.
5. **Motor:** Settings → Secrets and variables → Actions: `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` (secreta, nunca en el código).

## Reglas que aplica el motor

- Combinaciones del día permitidas: M1+T1, M2/M3+T2A/T2B, M4+T2C y tarde+noche. Nunca mañana+noche.
- Tras una noche, nada de mañana ni tarde ese día. Nunca 3 noches seguidas; 2 seguidas solo si el médico las acepta, y quedan pendientes de aprobar por RGV.
- Disponibilidad, horas máximas (estrictas en el escenario "sin superar máximos"), noches y fines de semana máximos, doblajes aceptados y jornada continuada máxima de cada médico.
- Busca un sénior en cada bloque de mañana y tarde, y reparte horas, noches y festivos.
