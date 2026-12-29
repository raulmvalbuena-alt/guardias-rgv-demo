// Arranca el motor de reparto al momento (GitHub Actions, workflow_dispatch) cuando RGV pide propuestas.
// Sin esto, el motor las recoge en su revisión programada (cada 10 min, a veces con retraso).
// El permiso de GitHub (GH_MOTOR_TOKEN) vive solo en los secretos de Supabase: solo sirve para lanzar este motor.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const ORIGINS = ['https://raulmvalbuena-alt.github.io', 'http://localhost:8765'];
const REPO = 'raulmvalbuena-alt/guardias-rgv-demo', WORKFLOW = 'motor.yml';
const cors = (o: string | null) => ({ 'Access-Control-Allow-Origin': o && ORIGINS.includes(o) ? o : ORIGINS[0],
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' });

Deno.serve(async (req) => {
  const h = cors(req.headers.get('origin'));
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...h, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  const auth = req.headers.get('Authorization') ?? '';
  if (!/^Bearer\s+\S+/i.test(auth)) return json({ error: 'Sesión no válida' }, 401);
  // Se comprueba con la sesión de quien llama: is_rgv exige coordinación RGV con verificación en dos pasos
  const asUser = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: rgv, error } = await asUser.rpc('is_rgv');
  if (error || rgv !== true) return json({ error: 'Solo la coordinación RGV' }, 403);
  // Solo si hay algo pendiente (evita lanzar el motor sin motivo)
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { count } = await admin.from('runs').select('id', { count: 'exact', head: true }).eq('status', 'solicitado');
  if (!count) return json({ started: false, reason: 'nada_pendiente' });
  const gh = Deno.env.get('GH_MOTOR_TOKEN');
  if (!gh) return json({ started: false, reason: 'sin_permiso' });
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: 'POST', headers: { Authorization: `Bearer ${gh}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'rgv-motor' },
    body: JSON.stringify({ ref: 'main' }) });
  if (r.status !== 204) return json({ started: false, reason: 'github_' + r.status });
  return json({ started: true });
});
