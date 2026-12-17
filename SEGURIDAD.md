# Seguridad: estado y pendientes

Última revisión: 15/12/2026. Repetirla antes de cada paso a datos reales.

## Corregido en esta revisión
- **Roles solo con correo verificado.** `is_rgv()` y `my_code()` leen el correo confirmado de `auth.users`, no el del token. Un usuario con correo sin confirmar no obtiene permisos de RGV ni de profesional. Un profesional dado de baja (`active = false`) pierde el acceso.
- **Cambios que se salían del periodo abierto.** Al editar disponibilidad o preferencias, la fila resultante también tiene que estar en un periodo abierto. Antes se podía mover a un periodo cerrado. Lo mismo con las aceptaciones.
- **Privilegios mínimos.** Se retiran TRUNCATE, TRIGGER y REFERENCES a `anon` y `authenticated`.
- **Horas de otros profesionales.** El motor ya no las guarda en el resumen de la programación, que cada profesional puede leer.
- **Logs públicos de GitHub Actions.** El motor solo escribe el tipo de error. El detalle queda en la base de datos.
- **Librerías de terceros.** supabase-js 2.120.1 y SheetJS 0.18.5 se sirven desde `docs/vendor/` con versión fija, no desde un CDN.
- **Política de seguridad de contenido (CSP)** en `index.html`. Solo admite scripts propios y conexiones a nuestro Supabase. Además, `Referrer-Policy: no-referrer`.
- **Workflow** con `permissions: contents: read`.

## Ya estaba bien
- RLS activa en todas las tablas. Sin sesión (`anon`) no se lee nada.
- Cada profesional solo ve sus preferencias, su disponibilidad y sus módulos de programaciones confirmadas. Las validaciones, peticiones y datos de otros son solo para RGV.
- La clave `service_role` solo está en los secretos de GitHub Actions, nunca en el código ni en el historial.
- Sin nombres reales en el repositorio: solo códigos P01–P17. La tabla de equivalencias la guarda RGV.
- La web no inserta HTML: todo el texto se escribe como texto, así que no hay XSS por comentarios o nombres.
- Supabase en la UE (París).

## Acceso por invitación (17/12/2026)
- La app pide el código con `shouldCreateUser: false` y muestra el mismo mensaje exista o no la cuenta (no revela qué correos están dados de alta).
- Solo RGV da o quita acceso a profesionales y el permiso de administrador (sección "Coordinación RGV"), desde "Profesionales", mediante la función `accesos` (Supabase Edge Function). La función comprueba la sesión, que el correo esté verificado y que esté en `rgv_admins`; usa la clave de servidor solo dentro de Supabase. Quitar acceso bloquea la cuenta sin borrar datos.
- **Imprescindible:** desactivar "Allow new users to sign up" en Supabase. Sin eso, alguien podría crear cuenta llamando directamente a la API.

## Verificación en dos pasos (17/12/2026)
- **Coordinación RGV: obligatoria.** `is_rgv()` solo es verdadero con sesión `aal2`; la función `accesos` también exige `aal2`. Sin el segundo paso, un administrador no ve ningún dato de coordinación: la app le obliga a configurarlo (código QR para Google/Microsoft Authenticator).
- **Profesionales: opcional** desde "Mis preferencias". Si la activan, `my_code()` exige `aal2`, así que entrar solo con el correo ya no basta.
- Si alguien pierde el móvil, otro administrador lo restablece en "Profesionales". Conviene tener al menos dos administradores.

## Programación confirmada y cambios (17/12/2026)
- Una programación confirmada no se edita directamente (políticas de `assignments`) ni se puede retirar o sustituir por otra del mismo mes (disparador en `runs`).
- Todo cambio posterior pasa por funciones que lo registran en `assignment_changes` (antes, después, quién, cuándo, tipo y motivo): ajuste de RGV (motivo obligatorio; los afectados vuelven a aceptar), cambio entre profesionales (el compañero lo acepta en su app) y cancelación libre (queda vacante para RGV).
- Las funciones comprueban permisos, que el módulo sea de quien lo pide, que el día no haya pasado y los conflictos de horario (mismas reglas que el motor).

## Avisos (17/12/2026)
- Notificaciones push (Web Push) desde la función `avisos`. Las claves VAPID las genera la propia función y quedan en `push_config`, una tabla que solo lee el servidor.
- Cada dispositivo se suscribe con su sesión (`push_subscriptions`, cada usuario solo ve las suyas). Las suscripciones caducadas se borran solas.
- El texto de los avisos lleva solo códigos, fechas y módulos, nunca nombres, porque se ve en la pantalla bloqueada.
- Un aviso solo se envía para un cambio real, reciente y aún no avisado, así que no se puede usar para mandar mensajes inventados.

## Pendiente de configurar en el panel de Supabase (manual)
- [ ] Authentication → Sign In / Providers: **desactivar "Allow new users to sign up"** (después de que el correo de RGV haya entrado al menos una vez).
- [ ] Authentication → URL Configuration: *Site URL* y *Redirect URLs* solo con la dirección de GitHub Pages, sin comodines.
- [ ] Authentication → Providers → Email: *Confirm email* y *Secure email change* activados.
- [ ] Authentication → Rate limits: límites de correos y de verificaciones razonables.
- [ ] SMTP propio. Para producción, con el dominio de RGV y SPF/DKIM.

## Riesgos aceptados en la demo (revisar antes de producción)
- **El acceso depende del buzón de correo.** El buzón de RGV debe tener verificación en dos pasos.
- **SheetJS 0.18.5 tiene vulnerabilidades conocidas al *leer* ficheros.** La app solo los *escribe*. Si algún día importa Excel, actualizar a la versión de cdn.sheetjs.com.
- **Plan gratuito de Supabase.** Sin copias de seguridad diarias y con pausa por inactividad. Para producción: plan de pago o proyecto de RGV, contrato de encargado de tratamiento (RGPD) y registro de actividades.
- **Repositorio público.** Correcto mientras solo haya códigos. Los logs de Actions también son públicos.
