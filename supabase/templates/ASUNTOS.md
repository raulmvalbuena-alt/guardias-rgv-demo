# Plantillas de correo de acceso (Supabase Auth)

Se pegan en Supabase: Authentication > Emails > Templates. Necesitan SMTP propio (Authentication > Emails > SMTP Settings).

| Plantilla de Supabase | Archivo | Asunto |
|---|---|---|
| Confirm sign up | bienvenida_confirmacion.html | Bienvenida a la app de guardias de RGV Salud |
| Magic link | enlace_acceso.html | Tu enlace de acceso a la app de guardias |

Remitente sugerido: "RGV Salud · Guardias" desde una dirección del dominio de RGV.
La caducidad de 1 hora es la de Supabase por defecto (Authentication > Providers > Email > Email OTP expiration): si se cambia, actualizar el texto.
