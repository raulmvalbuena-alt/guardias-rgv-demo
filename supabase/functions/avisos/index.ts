// Notificaciones push de la app (Web Push).
// Acciones: vapid (clave pública para suscribirse) | notify {change_id} | notify {swap_id}
// Las claves VAPID se generan aquí la primera vez y se guardan en push_config (solo servidor).
import { createClient } from 'jsr:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const ORIGINS = ['https://raulmvalbuena-alt.github.io', 'http://localhost:8765'];
const cors = (o: string | null) => ({ 'Access-Control-Allow-Origin': o && ORIGINS.includes(o) ? o : ORIGINS[0],
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' });
const fmt = (d: string) => { const [y, m, dd] = d.split('-'); return `${+dd}/${+m}`; };
const today = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Madrid' })).toISOString().slice(0, 10);
const urgent = (d: string) => (Date.parse(d) - Date.parse(today())) / 86400000 <= 2;

Deno.serve(async (req) => {
  const h = cors(req.headers.get('origin'));
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...h, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: who, error: e1 } = token ? await admin.auth.getUser(token) : ({ data: null, error: true } as any);
  if (e1 || !who?.user) return json({ error: 'Sesión no válida' }, 401);
  const me = who.user;
  let body: { action?: string; change_id?: number; swap_id?: number } = {};
  try { body = await req.json(); } catch { return json({ error: 'Petición no válida' }, 400); }

  // Claves VAPID: se crean una vez y no salen del servidor (salvo la pública)
  let { data: cfg } = await admin.from('push_config').select('*').eq('id', 1).maybeSingle();
  if (!cfg) {
    const k = webpush.generateVAPIDKeys();
    await admin.from('push_config').insert({ id: 1, public_key: k.publicKey, private_key: k.privateKey });
    ({ data: cfg } = await admin.from('push_config').select('*').eq('id', 1).maybeSingle());
  }
  if (body.action === 'vapid') return json({ publicKey: cfg!.public_key });
  if (body.action !== 'notify') return json({ error: 'Acción no válida' }, 400);
  webpush.setVapidDetails('https://raulmvalbuena-alt.github.io/guardias-rgv-demo/', cfg!.public_key, cfg!.private_key);

  try {
    // Destinatarios: correos → cuentas
    const users: any[] = [];
    for (let p = 1; p < 20; p++) { const { data, error } = await admin.auth.admin.listUsers({ page: p, perPage: 1000 }); if (error) throw error; users.push(...data.users); if (data.users.length < 1000) break; }
    const idByMail = new Map(users.map((u) => [String(u.email).toLowerCase(), u.id]));
    const { data: adms } = await admin.from('rgv_admins').select('email');
    const adminIds = (adms ?? []).map((a) => idByMail.get(String(a.email).toLowerCase())).filter(Boolean) as string[];
    const docIds = async (codes: (string | null)[]) => {
      const cs = codes.filter(Boolean) as string[]; if (!cs.length) return [];
      const { data } = await admin.from('doctors').select('email').in('code', cs);
      return (data ?? []).map((d) => idByMail.get(String(d.email ?? '').toLowerCase())).filter(Boolean) as string[];
    };
    const msgs: { ids: string[]; title: string; body: string; tag: string }[] = [];

    if (body.change_id) {
      const { data: c } = await admin.from('assignment_changes').select('*').eq('id', body.change_id).maybeSingle();
      if (!c || c.notified_at || Date.now() - Date.parse(c.changed_at) > 15 * 60000) return json({ ok: true, sent: 0 });
      const u = urgent(c.day) ? 'URGENTE · ' : '';
      if (c.kind === 'cancelacion') msgs.push({ ids: adminIds, title: u + 'Cancelación', body: `${c.old_doctor} ha cancelado ${c.module} del ${fmt(c.day)}. Queda sin cubrir.`, tag: 'chg' + c.id });
      if (c.kind === 'cambio') msgs.push({ ids: adminIds, title: 'Cambio entre profesionales', body: `${c.module} del ${fmt(c.day)}: ${c.old_doctor} → ${c.new_doctor}.`, tag: 'chg' + c.id });
      if (c.kind === 'ajuste_rgv') {
        msgs.push({ ids: await docIds([c.old_doctor, c.new_doctor]), title: u + 'RGV ha cambiado tu programación', body: `${c.module} del ${fmt(c.day)}. Revísalo en la app.`, tag: 'chg' + c.id });
        msgs.push({ ids: adminIds, title: 'Ajuste de la programación', body: `${c.module} del ${fmt(c.day)}: ${c.old_doctor ?? 'vacante'} → ${c.new_doctor ?? 'vacante'}.`, tag: 'chg' + c.id });
      }
      await admin.from('assignment_changes').update({ notified_at: new Date().toISOString() }).eq('id', c.id);
    } else if (body.swap_id) {
      const { data: r } = await admin.from('swap_requests').select('*').eq('id', body.swap_id).maybeSingle();
      if (!r || r.notified_status === r.status) return json({ ok: true, sent: 0 });
      if (r.status === 'pendiente') msgs.push({ ids: await docIds([r.to_doctor]), title: 'Te piden un cambio', body: `${r.from_email} te pide que hagas ${r.module} del ${fmt(r.day)}.`, tag: 'swp' + r.id });
      if (r.status === 'rechazado') msgs.push({ ids: await docIds([r.from_doctor]), title: 'Cambio rechazado', body: `${r.to_email} no puede hacer ${r.module} del ${fmt(r.day)}.`, tag: 'swp' + r.id });
      if (r.status === 'aceptado') {
        msgs.push({ ids: await docIds([r.from_doctor]), title: 'Cambio aceptado', body: `${r.to_email} hará ${r.module} del ${fmt(r.day)}.`, tag: 'swp' + r.id });
        msgs.push({ ids: adminIds, title: 'Cambio entre profesionales', body: `${r.module} del ${fmt(r.day)}: ${r.from_doctor} → ${r.to_doctor}.`, tag: 'swp' + r.id });
        await admin.from('assignment_changes').update({ notified_at: new Date().toISOString() })
          .match({ run_id: r.run_id, day: r.day, module: r.module, kind: 'cambio' }).is('notified_at', null);
      }
      await admin.from('swap_requests').update({ notified_status: r.status }).eq('id', r.id);
    } else return json({ error: 'Falta el aviso' }, 400);

    // Envío: a todos los dispositivos de cada destinatario (menos el de quien lo provoca)
    let sent = 0;
    for (const m of msgs) {
      const ids = [...new Set(m.ids)].filter((x) => x !== me.id); if (!ids.length) continue;
      const { data: subs } = await admin.from('push_subscriptions').select('*').in('user_id', ids);
      for (const s of subs ?? []) {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            JSON.stringify({ title: m.title, body: m.body, tag: m.tag, url: './' }), { TTL: 86400, urgency: m.title.startsWith('URGENTE') ? 'high' : 'normal' });
          sent++;
        } catch (e: any) {
          if (e?.statusCode === 404 || e?.statusCode === 410) await admin.from('push_subscriptions').delete().eq('id', s.id);
        }
      }
    }
    return json({ ok: true, sent });
  } catch (_e) {
    return json({ error: 'No se pudo enviar el aviso' }, 500);
  }
});
