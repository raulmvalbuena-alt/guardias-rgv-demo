// Accesos a la app: solo la coordinación de RGV da o quita acceso a cada profesional.
// Acciones: list | grant {code} | revoke {code} | admins | admin_add {email} | admin_remove {email} | mfa_reset {email}
// Exige que quien llama sea de la coordinación RGV y haya completado la verificación en dos pasos (aal2).
import { createClient } from 'jsr:@supabase/supabase-js@2';

const ORIGINS = ['https://raulmvalbuena-alt.github.io', 'http://localhost:8765'];
const cors = (origin: string | null) => ({
  'Access-Control-Allow-Origin': origin && ORIGINS.includes(origin) ? origin : ORIGINS[0],
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
});

Deno.serve(async (req) => {
  const h = cors(req.headers.get('origin'));
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...h, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  // 1) ¿Quién llama? Solo RGV: sesión válida, correo verificado y en la lista de administradores
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: who, error: e1 } = token ? await admin.auth.getUser(token) : { data: null, error: true } as any;
  const me = who?.user;
  if (e1 || !me?.email || !me.email_confirmed_at) return json({ error: 'Sesión no válida' }, 401);
  // El token ya está validado por getUser: leemos su nivel de verificación (aal)
  let aal = 'aal1';
  try { const p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); aal = JSON.parse(atob(p + '='.repeat((4 - p.length % 4) % 4))).aal ?? 'aal1'; } catch { /* aal1 */ }
  if (aal !== 'aal2') return json({ error: 'Completa la verificación en dos pasos para gestionar accesos' }, 403);
  const { data: adms } = await admin.from('rgv_admins').select('email');
  if (!(adms ?? []).some((a) => String(a.email).toLowerCase() === me.email!.toLowerCase())) return json({ error: 'Solo la coordinación de RGV puede gestionar accesos' }, 403);

  let body: { action?: string; code?: string; email?: string } = {};
  try { body = await req.json(); } catch { return json({ error: 'Petición no válida' }, 400); }

  const users = async () => {
    const out: any[] = [];
    for (let page = 1; page < 20; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw error;
      out.push(...data.users);
      if (data.users.length < 1000) break;
    }
    return out;
  };
  const isBanned = (u: any) => !!u.banned_until && new Date(u.banned_until) > new Date();
  const hasMfa = (u: any) => (u?.factors ?? []).some((f: any) => f.status === 'verified');

  try {
    if (body.action === 'list') {
      const { data: docs } = await admin.from('doctors').select('code,email');
      const byMail = new Map((await users()).map((u) => [String(u.email).toLowerCase(), u]));
      return json((docs ?? []).map((d) => {
        const u = d.email ? byMail.get(d.email.toLowerCase()) : undefined;
        return { code: d.code, access: !!u && !isBanned(u), last_sign_in: u?.last_sign_in_at ?? null, mfa: hasMfa(u) };
      }));
    }

    // --- Coordinación RGV (administradores)
    const adminEmails = (adms ?? []).map((a) => String(a.email).toLowerCase());
    if (body.action === 'admins') {
      const byMail = new Map((await users()).map((u) => [String(u.email).toLowerCase(), u]));
      return json(adminEmails.sort().map((e) => { const u = byMail.get(e); return { email: e, me: e === me.email!.toLowerCase(), last_sign_in: u?.last_sign_in_at ?? null, mfa: hasMfa(u) }; }));
    }
    if (body.action === 'mfa_reset') {
      // Restablecer el segundo paso (móvil perdido): borra sus factores; la próxima vez lo vuelve a configurar
      const email = String(body.email ?? '').trim().toLowerCase();
      if (email === me.email!.toLowerCase()) return json({ error: 'No puedes restablecer tu propia verificación: pídeselo a otro administrador' }, 400);
      const u = (await users()).find((x) => String(x.email).toLowerCase() === email);
      if (!u) return json({ error: 'Cuenta no encontrada' }, 404);
      const { data: fs, error: le } = await admin.auth.admin.mfa.listFactors({ userId: u.id });
      if (le) throw le;
      for (const fct of fs?.factors ?? []) { const { error } = await admin.auth.admin.mfa.deleteFactor({ userId: u.id, id: fct.id }); if (error) throw error; }
      return json({ ok: true });
    }
    if (body.action === 'admin_add' || body.action === 'admin_remove') {
      const email = String(body.email ?? '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return json({ error: 'Correo no válido' }, 400);
      const existing = (await users()).find((u) => String(u.email).toLowerCase() === email);
      if (body.action === 'admin_add') {
        if (!adminEmails.includes(email)) { const { error } = await admin.from('rgv_admins').insert({ email }); if (error) throw error; }
        if (existing) { const { error } = await admin.auth.admin.updateUserById(existing.id, { ban_duration: 'none' }); if (error) throw error; }
        else { const { error } = await admin.auth.admin.createUser({ email, email_confirm: true }); if (error) throw error; }
        return json({ ok: true });
      }
      if (email === me.email!.toLowerCase()) return json({ error: 'No puedes quitarte tu propio permiso de administrador' }, 400);
      if (!adminEmails.includes(email)) return json({ ok: true });
      if (adminEmails.length <= 1) return json({ error: 'Tiene que quedar al menos un administrador' }, 400);
      const { error } = await admin.from('rgv_admins').delete().eq('email', (adms ?? []).find((a) => String(a.email).toLowerCase() === email)!.email);
      if (error) throw error;
      // Si no es también profesional, su cuenta deja de servir: se bloquea
      const { data: docs } = await admin.from('doctors').select('email');
      const asDoc = (docs ?? []).some((d) => String(d.email ?? '').toLowerCase() === email);
      if (!asDoc && existing) await admin.auth.admin.updateUserById(existing.id, { ban_duration: '876000h' });
      return json({ ok: true });
    }

    if (!/^P\d{2,3}$/.test(body.code ?? '')) return json({ error: 'Código de profesional no válido' }, 400);
    const { data: doc } = await admin.from('doctors').select('code,email,active').eq('code', body.code).maybeSingle();
    if (!doc) return json({ error: 'Profesional no encontrado' }, 404);
    if (!doc.email) return json({ error: 'Este profesional no tiene correo' }, 400);
    const email = doc.email.toLowerCase();
    const existing = (await users()).find((u) => String(u.email).toLowerCase() === email);

    if (body.action === 'grant') {
      if (!doc.active) return json({ error: 'El profesional está de baja (inactivo)' }, 400);
      if (existing) {
        const { error } = await admin.auth.admin.updateUserById(existing.id, { ban_duration: 'none' });
        if (error) throw error;
      } else {
        const { error } = await admin.auth.admin.createUser({ email, email_confirm: true });
        if (error) throw error;
      }
      return json({ ok: true });
    }
    if (body.action === 'revoke') {
      if ((adms ?? []).some((a) => String(a.email).toLowerCase() === email)) return json({ error: 'Ese correo es de la coordinación de RGV: no se le puede quitar el acceso desde aquí' }, 400);
      if (existing) {
        const { error } = await admin.auth.admin.updateUserById(existing.id, { ban_duration: '876000h' });
        if (error) throw error;
      }
      return json({ ok: true });
    }
    return json({ error: 'Acción no válida' }, 400);
  } catch (_e) {
    return json({ error: 'No se pudo completar la operación' }, 500);
  }
});
