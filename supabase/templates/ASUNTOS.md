# Plantillas de correo de acceso (Supabase Auth)

Se pegan en Supabase: Authentication > Emails > Templates. Necesitan SMTP propio (Authentication > Emails > SMTP Settings).

| Plantilla de Supabase | Archivo | Asunto |
|---|---|---|
| Confirm sign up | bienvenida_confirmacion.html | Bienvenida a la app de módulos de RGV Salud |
| Magic link | enlace_acceso.html | Tu código de acceso a la app de RGV Salud |

Remitente sugerido: "RGV Salud" desde una dirección del dominio de RGV.
La caducidad de 1 hora es la de Supabase por defecto (Authentication > Providers > Email > Email OTP expiration): si se cambia, actualizar el texto.

Las plantillas incluyen el código ({{ .Token }}) para entrar desde la app instalada en el móvil, y el botón ({{ .ConfirmationURL }}) para el navegador.
