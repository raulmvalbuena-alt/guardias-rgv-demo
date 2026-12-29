// Configuración pública de la demo. La clave publicable de Supabase es pública por diseño:
// la seguridad la dan las políticas RLS de la base de datos.
window.APP_CONFIG = {
  SUPABASE_URL: 'https://vptqegmarectbegyoogm.supabase.co',
  SUPABASE_KEY: 'sb_publishable_1c0tq83VhWWfilFLfBrChQ_3KSo-3Zx',
  // Cifras del código que llega por correo (Supabase → Authentication → Email → «Email OTP Length»)
  OTP_LENGTH: 8
};
