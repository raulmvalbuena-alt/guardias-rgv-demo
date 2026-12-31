// Librerías servidas desde la propia web (vendor/), con versión fija: sin dependencias de CDN de terceros
const { createClient } = window.supabase;

const sb = createClient(window.APP_CONFIG.SUPABASE_URL, window.APP_CONFIG.SUPABASE_KEY);
const $app = document.getElementById('app'), $tabs = document.getElementById('tabs');
// Pinta la vista ignorando huecos (null/false) que dejan las partes condicionales
const show = (...k) => $app.replaceChildren(...k.flat(Infinity).filter((x) => x != null && x !== false));
// Una vista que termina de cargar tarde no debe pisar la pestaña que el usuario ya ha abierto
// Lee todas las filas de una consulta por páginas (la API devuelve como mucho 1000 de una vez)
async function allRows(q) { const out = []; for (let i = 0; ; i += 1000) { const { data, error } = await q().range(i, i + 999); if (error) throw error; out.push(...data); if (data.length < 1000) return { data: out, error: null }; } }
const showIf = (tab, ...k) => { if (S.tab && S.tab !== tab) return; show(...k); };
const nm = (c) => (S.names && S.names[c]) || c;
const S = { role: null, code: null, email: null, tab: null, mods: [], periods: [], sel: 0, runId: null, periodId: null };

// ---------- utilidades ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const toast = (t) => { const e = document.getElementById('toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (e.hidden = true), 3000); };
const iso = (d) => d.toISOString().slice(0, 10);
const D = (s) => new Date(s + 'T12:00:00');
const addDays = (s, n) => { const d = D(s); d.setDate(d.getDate() + n); return iso(d); };
const DOW = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'], DOWL = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fmt = (s) => { const d = D(s); return `${DOW[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`; };
const daysOf = (p) => { const out = []; for (let s = p.start_date; s <= p.end_date; s = addDays(s, 1)) out.push(s); return out; };
const must = ({ data, error }) => { if (error) { toast('Error: ' + error.message); throw error; } return data; };
const RANGE = (a, b, st = 1) => { const o = []; for (let i = a; i <= b; i += st) o.push(i); return o; };

// Reglas de combinación del mismo día (iguales que la plantilla Excel y el motor)
function checkDay(on, nightAt) {
  const red = {}, ora = {}, msgs = [], has = (m) => on.has(m);
  const pair = (a, bs, txt) => { const hit = bs.filter(has); if (has(a) && hit.length) { red[a] = 1; hit.forEach((b) => (red[b] = 1)); msgs.push(['r', txt]); } };
  pair('M1', ['T2A', 'T2B', 'T2C'], 'M1 + T2: queda 1 h sin cobertura (15–16 h).');
  pair('T1', ['M2', 'M3', 'M4'], 'T1 se solapa con M2, M3 o M4 (15–16 h).');
  pair('M4', ['T2A', 'T2B'], 'Tras M4 la tarde solo puede ser T2C.');
  pair('T2C', ['M1', 'M2', 'M3'], 'T2C no se combina con M1, M2 ni M3.');
  const n0 = nightAt(0);
  const run3 = [[-2, -1, 0], [-1, 0, 1], [0, 1, 2]].some((w) => w.every((k) => nightAt(k)));
  if (run3) { ['N1', 'N2'].filter(has).forEach((m) => (red[m] = 1)); msgs.push(['r', '3 noches seguidas no se permiten.']); }
  const mor = ['M1', 'M2', 'M3', 'M4'].filter(has);
  if (mor.length && n0) { mor.forEach((m) => (ora[m] = 1)); ['N1', 'N2'].filter(has).forEach((m) => (ora[m] = 1)); msgs.push(['o', 'Mañana + noche el mismo día: RGV lo revisará por criterios de seguridad del servicio.']); }
  if (n0 && !run3 && (nightAt(-1) || nightAt(1))) { ['N1', 'N2'].filter(has).forEach((m) => (ora[m] = 1)); msgs.push(['o', '2 noches seguidas: RGV lo revisará por criterios de seguridad del servicio.']); }
  return { red, ora, msgs };
}

// ---------- arranque y sesión ----------
async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return renderLogin();
  S.email = session.user.email;
  // Verificación en dos pasos: si la cuenta la tiene activada, se pide el código antes de nada
  const lvl = (await sb.auth.mfa.getAuthenticatorAssuranceLevel()).data || {};
  if (lvl.nextLevel === 'aal2' && lvl.currentLevel !== 'aal2') return renderMfaChallenge();
  // La coordinación RGV está obligada a tenerla: si aún no la ha configurado, primero eso
  if ((await sb.rpc('rgv_status')).data === 'rgv_sin_2fa') return renderMfaEnroll(true, () => boot());
  const [rgv, code] = await Promise.all([sb.rpc('is_rgv'), sb.rpc('my_code')]);
  leaveAuth();
  S.role = rgv.data ? 'rgv' : code.data ? 'medico' : null; S.code = code.data;
  document.getElementById('who').textContent = S.email + (S.code ? ' · ' + S.code : '') + (S.role === 'rgv' ? ' · RGV' : '');
  document.getElementById('logout').hidden = false;
  if (!S.role) { show(h('div', { class: 'card login' }, h('h1', {}, 'Sin acceso'), h('p', { class: 'sub' }, 'Tu correo no tiene acceso a la app. Pide a RGV que te dé acceso.'))); return; }
  // Nombres de los profesionales (RGV ve todos; cada profesional, el suyo). Se muestran en lugar del código.
  S.names = Object.fromEntries(must(await sb.from('doctors').select('code,display_name')).map((d) => [d.code, d.display_name && d.display_name !== d.code ? d.display_name : d.code]));
  if (S.code) document.getElementById('who').textContent = S.email + ' · ' + nm(S.code);
  S.mods = must(await sb.from('modules').select('*').order('sort'));
  S.periods = must(await sb.from('periods').select('*').order('start_date'));
  S.news = S.role === 'rgv' ? await countNews() : 0;
  const tabs = S.role === 'rgv' ? [['panel', 'Panel del mes' + (S.news ? ` (${S.news})` : '')], ['revision', 'Revisión de la programación'], ['medicos', 'Profesionales']] : [['datos', 'Mis preferencias'], ['calendario', 'Mi disponibilidad'], ['resumen', 'Revisar y enviar'], ['cuadrante', 'Mis módulos']];
  S.tab = S.tab || tabs[0][0];
  $tabs.replaceChildren(...tabs.map(([k, t]) => h('button', { type: 'button', 'aria-current': S.tab === k ? 'page' : null, onclick: () => { S.tab = k; boot(); } }, t)));
  await ({ datos: viewDatos, calendario: viewCalendario, resumen: viewResumen, cuadrante: viewCuadrante, panel: viewPanel, revision: viewRevision, medicos: viewMedicos })[S.tab]();
  if (S.tab === 'datos') { const c = await mfaCard(), pc = await pushCard(false); if (S.tab === 'datos') $app.append(pc, c); }
}
document.getElementById('logout').onclick = async () => { await sb.auth.signOut(); location.reload(); };
// Al volver a la app (p. ej. desde la app de autenticación) Supabase avisa de nuevo: no hay que reiniciar una configuración en curso
sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_IN' && !S.role && !S.enrolling && !S.entering) boot(); });

// ---------- Avisos ----------
// Pide al servidor que envíe las notificaciones push de un cambio (si falla, el cambio ya está hecho y registrado)
function notify(ref) { if (ref && (ref.change_id || ref.swap_id || ref.prefs)) sb.functions.invoke('avisos', { body: { action: 'notify', ...ref } }).catch(() => {}); }
// Avisar a RGV de que un profesional ha enviado o cambiado sus preferencias: se espera un poco para agrupar cambios seguidos
let prefTimer = null;
function prefsChanged(now) {
  clearTimeout(prefTimer);
  if (now) return notify({ prefs: true });
  prefTimer = setTimeout(() => { prefTimer = null; notify({ prefs: true }); }, 20000);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && prefTimer) prefsChanged(true); });

// Coordinación: cambios que esa persona aún no ha visto
async function countNews() {
  const seen = (must(await sb.from('rgv_seen').select('seen_at')) [0] || {}).seen_at || '1970-01-01';
  const [{ count: c1 }, { count: c2 }, { count: c3 }] = await Promise.all([
    sb.from('assignment_changes').select('id', { count: 'exact', head: true }).gt('changed_at', seen),
    sb.from('swap_requests').select('id', { count: 'exact', head: true }).gt('created_at', seen),
    sb.from('pref_events').select('id', { count: 'exact', head: true }).gt('updated_at', seen)]);
  return (c1 || 0) + (c2 || 0) + (c3 || 0);
}
async function newsCard() {
  const seen = (must(await sb.from('rgv_seen').select('seen_at'))[0] || {}).seen_at || '1970-01-01';
  const [chg, swp] = await Promise.all([sb.from('assignment_changes').select('*').order('changed_at', { ascending: false }).limit(40),
    sb.from('swap_requests').select('*').eq('status', 'pendiente').order('created_at')].map((q) => q.then(must)));
  const today = new Date().toISOString().slice(0, 10), lim = addDays(today, 2);
  // Cancelaciones de los próximos 2 días que siguen sin cubrir: urgentes aunque ya se hayan visto
  const urg = [];
  for (const c of chg.filter((c) => c.kind === 'cancelacion' && c.day >= today && c.day <= lim)) {
    const a = must(await sb.from('assignments').select('doctor').match({ run_id: c.run_id, day: c.day, module: c.module }))[0];
    if (a && !a.doctor) urg.push(c);
  }
  const fresh = chg.filter((c) => c.changed_at > seen && !urg.includes(c));
  const K = { ajuste_rgv: 'Ajuste de RGV', cambio: 'Cambio entre profesionales', cancelacion: 'Cancelación' };
  const line = (c) => h('li', {}, h('b', {}, `${fmt(c.day)} · ${c.module}`), ` — ${K[c.kind]}: ${c.old_doctor ? nm(c.old_doctor) : 'vacante'} → ${c.new_doctor ? nm(c.new_doctor) : 'sin cubrir'}`, c.reason ? h('span', { class: 'note' }, ` · «${c.reason}»`) : null);
  const markSeen = async () => { must(await sb.from('rgv_seen').upsert({ seen_at: new Date().toISOString() })); boot(); };
  // Preferencias enviadas o modificadas desde la última vez
  const pev = must(await sb.from('pref_events').select('*').gt('updated_at', seen).order('updated_at', { ascending: false }).limit(30));
  const pids = [...new Set(pev.map((e) => e.period_id))];
  const pruns = pids.length ? must(await sb.from('runs').select('period_id,finished_at,status').in('period_id', pids).in('status', ['ok', 'publicado'])) : [];
  const stale = (e) => e.kind === 'modificada' && pruns.some((r) => r.period_id === e.period_id && r.finished_at && r.finished_at < e.updated_at);
  const openPrefs = async (e) => { const per = S.periods.find((x) => x.id === e.period_id), d = (must(await sb.from('doctors').select('*').eq('code', e.doctor)))[0];
    const x = (must(await sb.from('prefs').select('*').eq('period_id', e.period_id).eq('doctor', e.doctor)))[0];
    if (per && d && x) showPrefs(per, d, x); };
  const pline = (e) => { const per = S.periods.find((x) => x.id === e.period_id);
    return h('li', {}, h('b', {}, nm(e.doctor)), ` ${e.kind === 'enviada' ? 'ha enviado' : 'ha modificado'} sus preferencias · ${per ? per.name : ''} · ${new Date(e.updated_at).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })} `,
      h('button', { class: 'btn sec small', type: 'button', onclick: () => openPrefs(e) }, 'Ver'),
      stale(e) ? h('div', { class: 'note warntx' }, 'Las propuestas de este periodo son anteriores al cambio: vuelve a generarlas para tenerlo en cuenta.') : null); };
  const wants = (await sb.rpc('my_notify_prefs')).data !== false;
  const prefSwitch = h('label', { class: 'radio', style: 'padding:0' }, h('input', { type: 'checkbox', checked: wants, onchange: async (ev) => {
    const { error } = await sb.rpc('set_notify_prefs', { p: ev.target.checked }); toast(error ? 'No se pudo guardar' : ev.target.checked ? 'Te avisaremos de las preferencias recibidas' : 'Ya no te avisaremos de las preferencias recibidas'); } }),
    h('span', {}, 'Avisarme en el móvil cuando un profesional envíe o cambie sus preferencias'));
  return h('div', { class: 'card news' }, h('div', { class: 'row between' }, h('h2', {}, 'Novedades'), await pushCard(true)),
    pev.length ? [h('h3', { class: 'h3' }, `Preferencias · ${pev.length}`), h('ul', {}, pev.map(pline))] : null,
    urg.length ? h('div', { class: 'urgent' }, h('b', {}, `Urgente: ${urg.length} módulo${urg.length > 1 ? 's' : ''} cancelado${urg.length > 1 ? 's' : ''} en los próximos 2 días y sin cubrir`), h('ul', {}, urg.map(line))) : null,
    swp.length ? h('p', {}, h('span', { class: 'badge warn' }, `${swp.length} cambio${swp.length > 1 ? 's' : ''} entre profesionales pendiente${swp.length > 1 ? 's' : ''} de aceptar`)) : null,
    fresh.length ? h('ul', {}, fresh.map(line)) : null,
    fresh.length || pev.length ? h('button', { class: 'btn sec small', type: 'button', onclick: markSeen }, 'Marcar como visto')
      : !urg.length && !swp.length ? h('p', { class: 'note' }, 'No hay novedades desde la última vez.') : null,
    h('p', { class: 'note' }, 'Para resolver un módulo sin cubrir, abre "Revisión de la programación" del mes y pulsa la casilla en rojo.'), prefSwitch);
}

// Notificaciones push en este dispositivo
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const b64ToBytes = (b) => { const p = '='.repeat((4 - (b.length % 4)) % 4), r = atob((b + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...r].map((c) => c.charCodeAt(0))); };
async function pushCard(compact) {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (!pushSupported()) return h('span', { class: 'note' }, ios && !standalone() ? 'Para recibir avisos en el iPhone, instala la app en la pantalla de inicio.' : 'Este navegador no admite avisos.');
  const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
  const on = sub && Notification.permission === 'granted';
  const enable = async () => {
    try {
      if ((await Notification.requestPermission()) !== 'granted') return toast('Has bloqueado los avisos. Actívalos en los ajustes del navegador.');
      const { data, error } = await sb.functions.invoke('avisos', { body: { action: 'vapid' } }); if (error) throw error;
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(data.publicKey) });
      const j = s.toJSON();
      const { error: e2 } = await sb.from('push_subscriptions').insert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_agent: navigator.userAgent.slice(0, 200) });
      if (e2 && !/duplicate/i.test(e2.message)) throw e2;
      toast('Avisos activados en este dispositivo'); boot();
    } catch (e) { toast('No se pudieron activar los avisos'); }
  };
  const disable = async () => { const j = sub.toJSON(); await sb.from('push_subscriptions').delete().eq('endpoint', j.endpoint); await sub.unsubscribe(); toast('Avisos desactivados en este dispositivo'); boot(); };
  const btn = on ? h('button', { class: 'link dark', type: 'button', onclick: disable }, 'Desactivar avisos en este dispositivo')
    : h('button', { class: 'btn small', type: 'button', onclick: enable }, 'Activar avisos en este dispositivo');
  if (compact) return btn;
  return h('div', { class: 'card' }, h('h2', {}, 'Avisos en el móvil'),
    h('p', { class: 'note' }, on ? 'Recibirás un aviso cuando alguien te pida un cambio, cuando acepten o rechacen el tuyo y cuando RGV cambie tu programación.'
      : 'Activa los avisos para enterarte al momento de solicitudes de cambio y de cambios en tu programación.'), btn);
}

// ---------- Entrada (diseño común: marca con latido arriba, acción abajo) ----------
const SVGNS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}, ...kids) => { const el = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); kids.forEach((k) => el.append(k)); return el; };
const AUTH_STEPS = { email: .25, code: .6, mfa: .85, done: 1 };
function authShell(step, ...body) {
  $tabs.replaceChildren(); document.getElementById('install').hidden = true;
  const bar = h('div', { class: 'auth-bar' }, h('i', { style: `width:${Math.round((AUTH_STEPS[step] ?? .5) * 100)}%` }));
  const ekg = sv('svg', { viewBox: '0 0 390 64', class: 'auth-ekg', 'aria-hidden': 'true' },
    sv('defs', {}, sv('linearGradient', { id: 'ekgfade', x1: '0', x2: '1', y1: '0', y2: '0' },
      sv('stop', { offset: '0', 'stop-color': '#53C0B7', 'stop-opacity': '0' }), sv('stop', { offset: '.3', 'stop-color': '#53C0B7', 'stop-opacity': '.6' }),
      sv('stop', { offset: '.7', 'stop-color': '#1F8A80' }), sv('stop', { offset: '1', 'stop-color': '#1F8A80' }))),
    sv('path', { class: 'ekg', d: 'M0 36H70l5-4 5 4h8l4-20 6 38 5-26 4 8H160l5-4 5 4h8l4-20 6 38 5-26 4 8H250l5-4 5 4h8l5-28 7 48 6-32 4 12H330', stroke: 'url(#ekgfade)', 'stroke-width': '2.4', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
    sv('circle', { class: 'ekgdot', cx: '330', cy: '36', r: '3.5', fill: '#1F8A80' }));
  const mark = h('div', { class: 'auth-mark' }, step === 'done' ? h('span', { class: 'burst' }) : [h('span', { class: 'halo' }), h('span', { class: 'halo halo2' })],
    h('span', { class: 'disc' }, h('img', { src: 'brand/simbolo-rgv.svg', alt: '', width: 62, height: 58 })));
  const bodyEl = h('div', { class: 'auth-body' }, ...body);
  // Si la pantalla de entrada ya está puesta, solo cambia el contenido: el latido y el halo siguen sin reiniciarse
  const cur = $app.querySelector(':scope > .auth');
  if (cur && document.body.classList.contains('auth-mode')) {
    cur.querySelector('.auth-bar i').style.width = bar.firstChild.style.width;
    if (step === 'done') cur.querySelector('.auth-mark').replaceWith(mark);
    cur.querySelector('.auth-body').replaceWith(bodyEl);
    return;
  }
  document.body.classList.add('auth-mode');
  show(h('div', { class: 'auth' }, bar,
    h('section', { class: 'auth-stage' }, mark, h('p', { class: 'auth-name' }, 'RGV Salud'), h('p', { class: 'auth-area' }, 'Urgencias'), ekg), bodyEl));
}
const leaveAuth = () => document.body.classList.remove('auth-mode');
// Casillas de código: un campo real (teclado numérico, pegar y autocompletar del móvil) y las casillas encima, solo visuales
function codeBoxes(n, label, onFull) {
  const half = n / 2, input = h('input', { class: 'cin', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: n, 'aria-label': label, spellcheck: 'false' });
  const boxes = RANGE(0, n - 1).map((i) => h('span', { class: 'cbox' + (i === half - 1 ? ' gap' : '') }));
  const row = h('div', { class: 'crow' + (n === 8 ? ' n8' : ''), 'aria-hidden': 'true' }, ...boxes);
  const trace = sv('svg', { viewBox: '0 0 334 60', class: 'ctrace', 'aria-hidden': 'true' }, sv('path', { d: 'M0 30H132l6-5 6 5h8l6-22 8 46 7-32 5 8H334', stroke: '#53C0B7', 'stroke-width': '3', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  const wrap = h('div', { class: 'cwrap' }, input, row, trace);
  let busy = false;
  const paint = () => {
    const v = input.value, focused = document.activeElement === input;
    boxes.forEach((b, i) => { b.textContent = v[i] || ''; b.classList.toggle('on', !!v[i]); b.classList.toggle('cur', focused && !busy && i === Math.min(v.length, n - 1)); });
  };
  input.addEventListener('input', () => {
    if (busy) return;
    input.value = input.value.replace(/\D/g, '').slice(0, n); wrap.classList.remove('err'); paint();
    if (input.value.length === n) onFull(input.value);
  });
  input.addEventListener('focus', paint); input.addEventListener('blur', paint);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && input.value.length >= 6 && !busy) { e.preventDefault(); onFull(input.value); } });
  return {
    el: wrap, input, focus: () => setTimeout(() => input.focus(), 60),
    squeeze: () => { busy = true; input.blur(); wrap.classList.add('squeeze'); paint(); },
    trace: () => wrap.classList.add('tracing'),
    fail: () => { busy = false; wrap.classList.remove('squeeze'); void wrap.offsetWidth; wrap.classList.add('err'); input.value = ''; paint(); input.focus(); },
  };
}
// Animación de confirmación (casillas → línea → latido) mientras se comprueba el código; respeta «reducir movimiento»
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, calm() ? 0 : ms));
async function checkCode(cb, status, run) {
  S.entering = true; // la propia pantalla decide qué viene después (evita que la app se pinte a mitad de la animación)
  status.className = 'auth-status busy'; status.textContent = 'Comprobando…';
  cb.squeeze();
  const [res] = await Promise.all([run(), wait(450)]);
  if (res && res.error) { S.entering = false; return res; }
  cb.trace(); await wait(750);
  return res;
}
async function authDone() {
  authShell('done', h('div', { class: 'auth-ok pop', 'aria-hidden': 'true' }, sv('svg', { viewBox: '0 0 32 32', width: 28, height: 28 }, sv('path', { d: 'M8.5 16.5l5 5 10-11', stroke: '#fff', 'stroke-width': '3.4', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))),
    h('h1', { class: 'auth-h' }, 'Ya estás dentro'), h('p', { class: 'auth-p' }, 'Abriendo tu mes…'), h('div', { class: 'auth-load' }, h('i')));
  await wait(900); S.entering = false; leaveAuth(); boot();
}
const authHelp = (left, right, bottom) => h('div', { class: 'auth-foot' }, h('div', { class: 'auth-help' }, h('span', {}, left), right), bottom ? h('p', { class: 'auth-small' }, bottom) : null);
const authLogout = () => h('button', { class: 'auth-link muted', type: 'button', onclick: async () => { await sb.auth.signOut(); location.reload(); } }, 'Salir');

// ---------- Verificación en dos pasos (app de autenticación) ----------
function mfaShell(title, ...body) {
  authShell('mfa', h('h1', { class: 'auth-h' }, title), h('div', { class: 'auth-flow' }, ...body), h('div', { class: 'auth-foot' }, authLogout()));
}
async function renderMfaChallenge() {
  const f = ((await sb.auth.mfa.listFactors()).data || {}).totp || [];
  const factor = f.find((x) => x.status === 'verified');
  if (!factor) return renderMfaEnroll(true, () => boot());
  const status = h('p', { class: 'auth-status', role: 'status' }, 'Se comprueba solo al escribir la última cifra.');
  const cb = codeBoxes(6, 'Código de tu app de autenticación', async (v) => {
    const r = await checkCode(cb, status, () => sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code: v }));
    if (r.error) { cb.fail(); status.className = 'auth-status err'; status.textContent = 'Código incorrecto o caducado. Escribe el que muestra ahora tu app de autenticación.'; }
    else authDone();
  });
  authShell('mfa', h('h1', { class: 'auth-h' }, 'Confirma que eres tú'),
    h('p', { class: 'auth-p' }, 'Abre tu app de autenticación y escribe el código de 6 cifras de «RGV Salud».'),
    h('div', { class: 'auth-code' }, cb.el, status),
    authHelp('¿No es tu cuenta?', authLogout(), 'Si has cambiado de móvil, otro administrador de RGV puede reiniciar tu verificación en dos pasos.'));
  const hint = status.textContent;
  cb.input.addEventListener('input', () => { if (status.classList.contains('err')) { status.className = 'auth-status'; status.textContent = hint; } });
  cb.focus();
}
async function renderMfaEnroll(mandatory, onDone) {
  // Se reutiliza la configuración en curso (aunque el móvil recargue la app al volver de la app de autenticación):
  // así la clave no cambia entre que la añades y escribes el código.
  const all = ((await sb.auth.mfa.listFactors()).data || {}).all || [];
  let saved = null; try { saved = JSON.parse(sessionStorage.getItem('rgv-mfa-enroll') || 'null'); } catch (e) {}
  let data = saved && all.some((x) => x.id === saved.id && x.status !== 'verified') && Date.now() - saved.t < 15 * 60000 ? saved : null;
  if (!data) {
    for (const x of all.filter((x) => x.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: x.id });
    const r = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'RGV Salud ' + Math.random().toString(36).slice(2, 8), issuer: 'RGV Salud' });
    if (r.error) return mfaShell('Verificación en dos pasos', h('p', { class: 'sub' }, 'No se pudo iniciar la configuración. Vuelve a intentarlo en unos minutos.'));
    data = { id: r.data.id, totp: { qr_code: r.data.totp.qr_code, secret: r.data.totp.secret, uri: r.data.totp.uri }, t: Date.now() };
    try { sessionStorage.setItem('rgv-mfa-enroll', JSON.stringify(data)); } catch (e) {}
  }
  S.enrolling = data;
  const done = () => { S.enrolling = null; try { sessionStorage.removeItem('rgv-mfa-enroll'); } catch (e) {} onDone(); };
  const mobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
  const secretTxt = data.totp.secret.replace(/(.{4})/g, '$1 ').trim();
  const msg = h('p', { class: 'note', role: 'alert' });
  const code = h('input', { id: 'totp', type: 'text', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9]{6}', maxlength: 6, placeholder: '123456', class: 'otp' });
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); msg.textContent = '';
    const { error: ve } = await sb.auth.mfa.challengeAndVerify({ factorId: data.id, code: code.value.replace(/\D/g, '') });
    if (ve) { msg.textContent = 'Código incorrecto. Comprueba que has añadido la cuenta «RGV Salud» que aparece ahora y escribe el código que muestra en este momento. Si la hora del móvil no es automática, actívala.'; code.select(); }
    else { toast('Verificación en dos pasos activada'); done(); }
  } }, h('div', { class: 'field' }, h('label', { for: 'totp' }, '3. Escribe el código de 6 cifras que muestra la app'), code), h('button', { class: 'btn wide', type: 'submit' }, 'Activar'), msg);
  mfaShell('Activa la verificación en dos pasos',
    h('p', { class: 'sub' }, mandatory ? 'Es obligatoria para la coordinación de RGV, porque ve los datos de todos los profesionales. Solo se configura una vez.' : 'Además del código del correo, te pediremos el de tu app de autenticación. Así nadie puede entrar aunque acceda a tu correo.'),
    h('p', {}, '1. Instala en el móvil una app de autenticación (Google Authenticator, Microsoft Authenticator…).'),
    mobile ? [
      h('p', {}, '2. Añade la cuenta «RGV Salud» a tu app de autenticación:'),
      h('a', { class: 'btn wide', href: data.totp.uri, style: 'display:flex;align-items:center;justify-content:center;text-decoration:none' }, 'Añadir a mi app de autenticación'),
      h('p', { class: 'note' }, 'Si el botón no abre la app, cópiala a mano: en la app elige «Introducir clave de configuración», nombre «RGV Salud» y esta clave:'),
      h('div', { class: 'row' }, h('code', { class: 'secret' }, secretTxt), h('button', { class: 'btn sec small', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(data.totp.secret); toast('Clave copiada'); } catch (e) { toast('No se pudo copiar: escríbela a mano'); } } }, 'Copiar clave')),
      h('p', { class: 'note' }, 'Después vuelve aquí: esta pantalla no cambia mientras lo haces.')]
    : [h('p', {}, '2. En la app del móvil, añade una cuenta escaneando este código:'),
      h('img', { src: data.totp.qr_code, alt: 'Código QR para la app de autenticación', width: 200, height: 200, class: 'qr' }),
      h('p', { class: 'note' }, 'Si no puedes escanearlo, elige «Introducir clave de configuración» y escribe: ', h('code', { class: 'secret' }, secretTxt))],
    form,
    !mandatory ? h('button', { class: 'link dark', type: 'button', onclick: async () => { await sb.auth.mfa.unenroll({ factorId: data.id }); done(); } }, 'Cancelar') : null);
  setTimeout(() => code.focus(), 50);
}
// Tarjeta en "Mis preferencias": la verificación es opcional para los profesionales
async function mfaCard() {
  const f = (((await sb.auth.mfa.listFactors()).data || {}).totp || []).filter((x) => x.status === 'verified');
  return h('div', { class: 'card' }, h('h2', {}, 'Verificación en dos pasos'),
    f.length ? [h('p', {}, h('span', { class: 'badge ok' }, 'Activada'), ' Al entrar te pedimos también el código de tu app de autenticación.'),
      h('button', { class: 'btn sec small', type: 'button', onclick: () => confirmDlg('¿Desactivar la verificación en dos pasos?', 'Para entrar bastará con el código que te llega por correo.', 'Desactivar', async () => {
        for (const x of f) await sb.auth.mfa.unenroll({ factorId: x.id }); toast('Verificación en dos pasos desactivada'); await sb.auth.refreshSession(); boot(); }) }, 'Desactivar')]
    : [h('p', { class: 'note' }, 'Opcional. Además del código del correo, te pediremos el de una app de autenticación del móvil. Así nadie puede entrar aunque acceda a tu correo.'),
      h('button', { class: 'btn small', type: 'button', onclick: () => renderMfaEnroll(false, () => { S.tab = 'datos'; boot(); }) }, 'Activar')]);
}

function renderLogin(sentTo) {
  if (!sentTo) {
    const msg = h('p', { class: 'auth-status err', role: 'alert' });
    const email = h('input', { id: 'em', type: 'email', required: true, autocomplete: 'email', inputmode: 'email', placeholder: 'nombre@correo.com', autocapitalize: 'off', spellcheck: 'false' });
    const btn = h('button', { class: 'auth-cta', type: 'submit', disabled: true }, 'Enviar código');
    const valid = () => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim());
    email.addEventListener('input', () => { btn.disabled = !valid(); msg.textContent = ''; });
    const form = h('form', { class: 'auth-form', onsubmit: async (e) => {
      e.preventDefault(); if (!valid()) return; btn.disabled = true; btn.textContent = 'Enviando…'; msg.textContent = '';
      const to = email.value.trim();
      const { error } = await sb.auth.signInWithOtp({ email: to, options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: false } });
      btn.disabled = false; btn.textContent = 'Enviar código';
      // Solo entran los correos a los que RGV ha dado acceso. El mensaje es el mismo exista o no la cuenta,
      // para no revelar qué correos están dados de alta.
      if (error && /rate|seconds/i.test(error.message)) msg.textContent = 'Has pedido varios códigos seguidos. Espera un minuto y vuelve a intentarlo.';
      else if (error && !/signup|not allowed|not found|disabled/i.test(error.message)) msg.textContent = 'No se pudo enviar el código. Inténtalo de nuevo en unos minutos.';
      else { try { sessionStorage.setItem('rgv-otp-sent', String(Date.now())); } catch (e2) {} renderLogin(to); }
    } },
      h('h1', { class: 'auth-h' }, 'Entra en tu cuenta'),
      h('p', { class: 'auth-p' }, 'Te enviamos un código de un solo uso. Sin contraseñas.'),
      h('label', { class: 'auth-field', for: 'em' }, h('span', {}, 'Correo'), email), msg,
      h('div', { class: 'auth-foot' }, btn, h('p', { class: 'auth-small center' }, 'Acceso solo por invitación de RGV Salud')));
    authShell('email', form);
    return;
  }
  const N = Number(window.APP_CONFIG.OTP_LENGTH) || 8;
  const status = h('p', { class: 'auth-status', role: 'status' }, 'Se comprueba solo al escribir la última cifra. Puedes pegarlo.');
  const cb = codeBoxes(N, 'Código de acceso del correo', async (v) => {
    const r = await checkCode(cb, status, () => sb.auth.verifyOtp({ email: sentTo, token: v, type: 'email' }));
    if (r.error) { cb.fail(); status.className = 'auth-status err'; status.textContent = 'Ese código no es válido o ha caducado. Revisa el último correo o pide uno nuevo.'; return; }
    const lvl = (await sb.auth.mfa.getAuthenticatorAssuranceLevel()).data || {};
    if (lvl.nextLevel === 'aal2' && lvl.currentLevel !== 'aal2') { S.entering = false; return renderMfaChallenge(); }
    authDone();
  });
  // Reenvío: Supabase permite un código nuevo cada 60 s por correo
  let sentAt = Date.now(); try { sentAt = Number(sessionStorage.getItem('rgv-otp-sent')) || sentAt; } catch (e) {}
  const resend = h('button', { class: 'auth-link', type: 'button' });
  const tick = () => {
    if (!resend.isConnected) return;
    const left = Math.max(0, 60 - Math.floor((Date.now() - sentAt) / 1000));
    resend.disabled = left > 0; resend.textContent = left > 0 ? `Reenviar en ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Reenviar código';
    if (left > 0) setTimeout(tick, 1000);
  };
  resend.onclick = async () => {
    resend.disabled = true;
    const { error } = await sb.auth.signInWithOtp({ email: sentTo, options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: false } });
    if (error && /rate|seconds/i.test(error.message)) toast('Espera un poco antes de pedir otro código');
    else toast('Te hemos enviado un código nuevo');
    sentAt = Date.now(); try { sessionStorage.setItem('rgv-otp-sent', String(sentAt)); } catch (e) {} tick();
  };
  authShell('code', h('h1', { class: 'auth-h' }, 'Revisa tu correo'),
    h('p', { class: 'auth-p' }, `Si tienes acceso, te hemos enviado un código de ${N} cifras a`),
    h('div', { class: 'auth-chip' }, h('span', {}, sentTo), h('button', { class: 'auth-link', type: 'button', onclick: () => renderLogin() }, 'Cambiar')),
    h('div', { class: 'auth-code' }, cb.el, status),
    authHelp('¿No te ha llegado?', resend, 'Mira también en correo no deseado. Si sigue sin llegar, pide a la coordinación de RGV que revise tu acceso.'));
  const hint = status.textContent;
  cb.input.addEventListener('input', () => { if (status.classList.contains('err')) { status.className = 'auth-status'; status.textContent = hint; } });
  tick(); cb.focus();
}

// ---------- Instalar en el móvil ----------
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; showInstall(); });
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function showInstall() {
  const box = document.getElementById('install');
  let hidden = false; try { hidden = localStorage.getItem('rgv-install-hide') === '1'; } catch (e) {}
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (standalone() || hidden || !(deferredInstall || ios) || matchMedia('(min-width: 900px)').matches) { box.hidden = true; return; }
  const close = () => { try { localStorage.setItem('rgv-install-hide', '1'); } catch (e) {} box.hidden = true; };
  box.replaceChildren(h('div', { class: 'install' },
    h('div', {}, h('b', {}, 'Instala la app en tu móvil'),
      h('div', { class: 'note' }, deferredInstall ? 'Tendrás el icono de RGV Salud en la pantalla de inicio.' : 'En Safari, pulsa Compartir y luego "Añadir a pantalla de inicio".')),
    h('div', { class: 'row' },
      deferredInstall ? h('button', { class: 'btn', type: 'button', onclick: async () => { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; box.hidden = true; } }, 'Instalar') : null,
      h('button', { class: 'link dark', type: 'button', onclick: close, 'aria-label': 'Ocultar aviso de instalación' }, 'Ahora no'))));
  box.hidden = false;
}
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
showInstall();

// ---------- MÉDICO ----------
const openPeriod = () => S.periods.filter((p) => p.status === 'abierto').slice(-1)[0];

async function loadMine(p) {
  const pref = must(await sb.from('prefs').select('*').eq('period_id', p.id).eq('doctor', S.code).maybeSingle());
  const av = must(await sb.from('availability').select('day,module,available').eq('period_id', p.id).eq('doctor', S.code));
  const map = {}; av.forEach((a) => (map[a.day + '|' + a.module] = a.available));
  return { pref: pref || { period_id: p.id, doctor: S.code, full_availability: false, mode: 'elegir', accept_2nights: false, accept_mt: true, accept_tn: true, prefer_mt: false, prefer_tn: false, max_continuous: 17, accept_tm: false }, map };
}

async function viewDatos() {
  const p = openPeriod();
  if (!p) return showIf('datos', h('div', { class: 'card' }, 'No hay ningún periodo abierto para enviar preferencias.'));
  const { pref } = await loadMine(p);
  const sel = (id, label, val, opts, help) => h('div', { class: 'field' }, h('label', { for: id }, label),
    h('select', { id }, opts.map(([v, t]) => h('option', { value: v, selected: String(val) === String(v) }, t))), help ? h('span', { class: 'note' }, help) : null);
  const nums = (a, b, st, u) => [['', '—'], ...RANGE(a, b, st).map((n) => [n, n + (u || '')])];
  const tog = (key, label) => { const b = h('button', { type: 'button', class: 'pill', 'aria-pressed': String(!!pref[key]), 'aria-label': label, onclick: () => { pref[key] = !pref[key]; b.setAttribute('aria-pressed', String(pref[key])); b.textContent = pref[key] ? 'Sí' : 'No'; } }, pref[key] ? 'Sí' : 'No'); return h('div', { class: 'toggle' }, h('span', {}, label), b); };
  // Doblajes: No · Acepto · Lo prefiero (con «Lo prefiero» el motor busca días completos para ti)
  const need = { mt: 14, tn: 16 };
  const tri = (k, label, sub) => {
    const A = 'accept_' + k, P = 'prefer_' + k, val = () => (!pref[A] ? 'no' : pref[P] ? 'pref' : 'si');
    const warn = h('span', { class: 'note warntx', role: 'status' });
    const btns = [['no', 'No'], ['si', 'Acepto'], ['pref', 'Lo prefiero']].map(([v, t]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(val() === v),
      onclick: () => { pref[A] = v !== 'no'; pref[P] = v === 'pref'; paint(); } }, t));
    const paint = () => { btns.forEach((b, i) => b.setAttribute('aria-checked', String(['no', 'si', 'pref'][i] === val())));
      const cont = +(form && form.querySelector('#cont') ? form.querySelector('#cont').value : pref.max_continuous || 17);
      warn.textContent = pref[A] && cont < need[k] ? `Con un máximo de ${cont} h seguidas no se te puede proponer este doblaje: sube el máximo a ${k === 'mt' ? '14' : '16 o 17'} h.` : ''; };
    S.triPaint = (S.triPaint || []).concat(paint);
    return h('div', { class: 'tri' }, h('div', {}, h('span', { class: 'tri-l' }, label), h('span', { class: 'note' }, sub)),
      h('div', { class: 'trisel', role: 'radiogroup', 'aria-label': label }, ...btns), warn);
  };
  S.triPaint = [];
  let form;
  form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); const v = (id) => form.querySelector('#' + id).value;
    Object.assign(pref, { full_availability: v('full') === 'true', mode: v('mode'), hours_min: v('hmin') || null, hours_max: v('hmax') || null, max_nights: v('nmax') === '' ? null : +v('nmax'), max_weekends: v('wmax') === '' ? null : +v('wmax'), max_continuous: +v('cont'), notes: form.querySelector('#notes').value || null, updated_at: new Date().toISOString() });
    must(await sb.from('prefs').upsert(pref)); if (pref.submitted_at) prefsChanged(); toast('Datos guardados'); S.tab = 'calendario'; boot();
  } },
    h('div', { class: 'grid2' },
      h('div', { class: 'card' }, h('h2', {}, 'Disponibilidad y horas'),
        sel('full', 'Disponibilidad completa', pref.full_availability, [['false', 'No: marco yo los módulos'], ['true', 'Sí: cualquier día y horario']], 'Con "Sí", solo marcas lo que NO puedes.'),
        sel('mode', 'Qué hacer con lo que marco', pref.mode, [['elegir', 'Me vale cualquiera de los que marco'], ['todos', 'Quiero todos los que marco']]),
        sel('hmin', 'Horas mínimas del periodo', pref.hours_min ?? '', nums(0, 250, 5, ' h')),
        sel('hmax', 'Horas máximas del periodo', pref.hours_max ?? '', nums(0, 250, 5, ' h')),
        sel('nmax', 'Máximo de noches', pref.max_nights ?? '', nums(0, 15, 1)),
        sel('wmax', 'Máximo de fines de semana con actividad', pref.max_weekends ?? '', nums(0, 4, 1))),
      h('div', { class: 'card' }, h('h2', {}, '¿Qué aceptas?'),
        tri('mt', 'Doblar mañana + tarde', 'Jornada de 11 a 14 h el mismo día'),
        tri('tn', 'Doblar tarde + noche', 'Jornada de 16 a 17 h, hasta las 08 del día siguiente'),
        h('p', { class: 'note' }, 'Con «Lo prefiero» te proponemos días completos siempre que se pueda, en vez de módulos sueltos en más días.'),
        tog('accept_2nights', '2 noches seguidas (lo aprueba RGV)'), tog('accept_tm', 'Tarde y mañana del día siguiente'),
        sel('cont', 'Máximo de horas seguidas que aceptas', pref.max_continuous, [7, 8, 10, 11, 12, 14, 16, 17].map((n) => [n, n + ' h'])),
        h('div', { class: 'field' }, h('label', { for: 'notes' }, 'Observaciones (opcional)'), h('textarea', { id: 'notes', rows: 3 }, pref.notes || '')))),
    h('button', { class: 'btn', type: 'submit' }, 'Guardar y pasar a mi disponibilidad'));
  form.querySelector('#cont').addEventListener('change', () => S.triPaint.forEach((f) => f()));
  S.triPaint.forEach((f) => f());
  showIf('datos', h('h1', {}, 'Mis preferencias del mes'), h('p', { class: 'sub' }, `${p.name} · ${fmt(p.start_date)} a ${fmt(p.end_date)} · nos ayuda recibirla antes del ${fmt(p.deadline)}`), form);
}

const X = (hr) => ((hr - 8 + 24) % 24) / 24 * 100;
const PAIRS = new Set(['M1|T1', 'M2|T2A', 'M2|T2B', 'M3|T2A', 'M3|T2B', 'M4|T2C']);
const hh = (n) => String(n).padStart(2, '0');
const ticks = () => h('div', { class: 'ticks', 'aria-hidden': 'true' }, [8, 12, 16, 20, 0, 4].map((t) => h('span', { style: `left:${X(t)}%` }, hh(t))));
// Lo máximo que el motor podría asignar un día: un módulo suelto o una pareja permitida
// Lo máximo que se le podría proponer un día: un módulo suelto o una pareja permitida que acepte y quepa en su jornada máxima
function maxDay(on, pref = {}) {
  let best = 0; const ms = S.mods.filter((m) => on(m.code)), lim = pref.max_continuous || 17;
  ms.forEach((a) => { best = Math.max(best, a.hours); ms.forEach((b) => {
    const mt = PAIRS.has(a.code + '|' + b.code) && pref.accept_mt !== false, tn = a.block === 'T' && b.block === 'N' && pref.accept_tn !== false;
    if ((mt || tn) && a.hours + b.hours <= lim) best = Math.max(best, a.hours + b.hours); }); });
  return best;
}

async function viewCalendario() {
  const p = openPeriod();
  if (!p) return showIf('calendario', h('div', { class: 'card' }, 'No hay ningún periodo abierto.'));
  const { pref, map } = await loadMine(p);
  const days = daysOf(p), full = !!pref.full_availability;
  const noNights = pref.max_nights === 0;
  // Con 0 noches máximas, las noches no cuentan como disponibles aunque tenga disponibilidad completa
  const eff = (d, m) => { const v = map[d + '|' + m]; if (noNights && m[0] === 'N') return false; return v === undefined ? full : v; };
  const marked = (d, m) => map[d + '|' + m] === true;
  const night = (d) => marked(d, 'N1') || marked(d, 'N2');
  const T_ = ['T1', 'T2A', 'T2B', 'T2C'], M_ = ['M1', 'M2', 'M3', 'M4'];
  const check = (d) => {
    const c = checkDay(new Set(S.mods.map((m) => m.code).filter((m) => marked(d, m))), (k) => night(addDays(d, k)));
    // Su propia preferencia: no salir a las 22 h y entrar a las 08 h del día siguiente
    if (pref.accept_tm === false) {
      const nx = addDays(d, 1), pv = addDays(d, -1), tHoy = T_.filter((m) => marked(d, m)), mMan = ['M1', 'M2'].filter((m) => marked(nx, m));
      if (tHoy.length && mMan.length) { tHoy.forEach((m) => (c.red[m] = 1)); c.msgs.push(['r', 'Tarde hasta las 22 h y M1/M2 a las 08 h del día siguiente: dijiste que no lo aceptas, así que solo se te propondrá una de las dos.']); }
      if (T_.some((m) => marked(pv, m))) ['M1', 'M2'].filter((m) => marked(d, m)).forEach((m) => (c.red[m] = 1));
    }
    // No acepta 2 noches seguidas: deja de ser "revisión de RGV" y pasa a aviso rojo
    if (pref.accept_2nights === false && night(d) && (night(addDays(d, -1)) || night(addDays(d, 1)))) {
      c.msgs = c.msgs.filter(([, t]) => !t.startsWith('2 noches seguidas')); ['N1', 'N2'].forEach((m) => { delete c.ora[m]; if (marked(d, m)) c.red[m] = 1; });
      c.msgs.push(['r', 'Noche también el día anterior o el siguiente: dijiste que no aceptas 2 noches seguidas, así que solo se te propondrá una de cada dos.']);
    }
    // "Quiero todos los que marco" con varias mañanas o varias tardes el mismo día
    if (pref.mode === 'todos' && (M_.filter((m) => marked(d, m)).length > 1 || T_.filter((m) => marked(d, m)).length > 1))
      c.msgs.push(['r', 'Con «Quiero todos los que marco», marca una sola mañana y una sola tarde. Si son alternativas, elige «Me vale cualquiera» en Mis preferencias.']);
    return c;
  };
  S.sel = Math.min(S.sel, days.length - 1);
  const d = days[S.sel], cs = check(d), dd = D(d);
  let th = 0, tn = 0, tr = 0;
  days.forEach((x) => { th += maxDay((m) => eff(x, m), pref); if (eff(x, 'N1') || eff(x, 'N2')) tn++; if (check(x).msgs.some((y) => y[0] === 'r')) tr++; });
  const save = async (patch) => { must(await sb.from('prefs').upsert({ ...pref, ...patch, updated_at: new Date().toISOString() })); if (pref.submitted_at) prefsChanged(); viewCalendario(); };
  const toggle = async (m) => {
    const now = eff(d, m), want = !now;
    if (want === full) must(await sb.from('availability').delete().match({ period_id: p.id, doctor: S.code, day: d, module: m }));
    else must(await sb.from('availability').upsert({ period_id: p.id, doctor: S.code, day: d, module: m, available: want }));
    if (pref.submitted_at) prefsChanged();
    viewCalendario();
  };
  // Calendario mensual (semanas de lunes a domingo)
  const lead = (D(days[0]).getDay() + 6) % 7;
  const cal = h('div', { class: 'month' },
    ['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((x) => h('span', { class: 'dow', 'aria-hidden': 'true' }, x)),
    RANGE(1, lead).map(() => h('span', {})),
    days.map((x, i) => {
      const c = check(x), bad = c.msgs.some((y) => y[0] === 'r'), xd = D(x);
      const seg = (b) => h('i', { class: 'seg ' + b + (S.mods.some((m) => m.block === b && eff(x, m.code)) ? ' on' : '') });
      return h('button', { type: 'button', class: 'cday' + (xd.getDay() % 6 === 0 ? ' we' : '') + (bad ? ' bad' : ''), 'aria-current': i === S.sel ? 'true' : null,
        'aria-label': `${DOWL[xd.getDay()]} ${xd.getDate()}${bad ? ', con incompatibilidades' : ''}`, onclick: () => { S.sel = i; viewCalendario(); } },
        h('b', {}, xd.getDate()), h('span', { class: 'segs' }, seg('M'), seg('T'), seg('N')));
    }));
  // Cinta de 24 h del día
  const ribbon = h('div', { class: 'ribbon' }, h('span', {}), ticks(),
    S.mods.map((m) => { const on = eff(d, m.code), end = (m.start_hour + m.hours) % 24;
      const k = cs.red[m.code] ? ' r' : on ? ' on ' + m.block : '', pend = cs.ora[m.code] ? ' pend' : '';
      return [h('span', { class: 'lane-code' }, m.code), h('div', { class: 'lane' },
        h('button', { type: 'button', class: 'bar' + k + pend, style: `left:${X(m.start_hour)}%;width:${m.hours / 24 * 100}%`, 'aria-pressed': String(on),
          'aria-label': `${m.code} ${hh(m.start_hour)}–${hh(end)} h: ${on ? 'disponible' : 'no disponible'}`, onclick: () => toggle(m.code) }, `${hh(m.start_hour)}–${hh(end)}`))]; }));
  const best = maxDay((m) => eff(d, m), pref);
  showIf('calendario', h('div', { class: 'doc' },
    h('div', { class: 'head' }, h('div', {}, h('p', { class: 'sub' }, `RGV Salud · Urgencias · ${nm(S.code)}`), h('h1', {}, 'Mi disponibilidad · ' + p.name)),
      p.deadline ? h('p', { class: 'sub right' }, 'Antes del ' + fmt(p.deadline) + ', si puedes') : null),
    h('section', { class: 'sec row between' }, h('div', {}, h('b', {}, 'Disponibilidad completa'), h('div', { class: 'note' }, 'Todo disponible; marcas solo las excepciones')),
      h('button', { type: 'button', class: 'switch', 'aria-pressed': String(full), 'aria-label': 'Disponibilidad completa', onclick: () => save({ full_availability: !full }) }, h('i'))),
    h('section', { class: 'sec' }, cal),
    h('section', { class: 'sec' },
      h('div', { class: 'row between' }, h('h2', {}, `${DOWL[dd.getDay()]} ${dd.getDate()} de ${MES[dd.getMonth()]}`), h('span', { class: 'note' }, best ? `Máximo posible: ${best} h` : 'Sin disponibilidad')),
      h('p', { class: 'hint' }, 'Marca todo lo que quieras ofrecer. Cada día te propondremos como máximo un módulo de mañana, uno de tarde y uno de noche, y solo entre los que marques.'),
      ribbon,
      noNights ? h('div', { class: 'warn o' }, h('i'), 'Tu máximo de noches es 0: no se te propondrán noches. Puedes cambiarlo en Mis preferencias.') : null,
      cs.msgs.map(([t, x]) => h('div', { class: 'warn ' + t }, h('i'), x))),
    h('section', { class: 'sec foot' },
      h('div', { class: 'stats' }, h('div', {}, h('b', {}, th), 'h máx. posibles'), h('div', {}, h('b', {}, tn), 'días con noche'), h('div', { class: tr ? 'bad' : '' }, h('b', {}, tr), 'a revisar')),
      h('div', { class: 'row' }, h('span', { class: 'note' }, pref.submitted_at ? 'Enviada el ' + new Date(pref.submitted_at).toLocaleString('es-ES') : 'Aún no enviada'),
        h('button', { class: 'btn', type: 'button', onclick: () => { S.tab = 'resumen'; boot(); } }, 'Revisar y enviar')))));
}

// ---------- Paso 3: revisar y enviar ----------
// Resumen en lenguaje normal + como mucho 3 avisos (los más importantes), cada uno con un solo arreglo.
// Solo impide enviar si no hay nada marcado o el mínimo de horas supera el máximo.
async function viewResumen() {
  const p = openPeriod();
  if (!p) return showIf('resumen', h('div', { class: 'card' }, 'No hay ningún periodo abierto.'));
  const { pref, map } = await loadMine(p);
  const days = daysOf(p), full = !!pref.full_availability, nmax = pref.max_nights ?? 15, todos = pref.mode === 'todos';
  const eff = (d, m) => { const v = map[d + '|' + m]; if (nmax === 0 && m[0] === 'N') return false; return v === undefined ? full : v; };
  const blk = (d, b) => S.mods.some((m) => m.block === b && eff(d, m.code));
  const anyMark = Object.values(map).some((v) => v === true);
  const used = days.filter((d) => S.mods.some((m) => eff(d, m.code)));
  const nMods = days.reduce((t, d) => t + S.mods.filter((m) => eff(d, m.code)).length, 0);
  const nightDays = days.filter((d) => blk(d, 'N')), nN = nightDays.length;
  // tramos de noches seguidas
  const runs = []; nightDays.forEach((d) => { const r = runs[runs.length - 1]; if (r && addDays(r[1], 1) === d) r[1] = d; else runs.push([d, d]); });
  const len = (r) => Math.round((D(r[1]) - D(r[0])) / 864e5) + 1;
  const usableN = runs.reduce((t, r) => t + (pref.accept_2nights ? len(r) - Math.floor(len(r) / 3) : Math.ceil(len(r) / 2)), 0);
  const dayBest = days.reduce((t, d) => t + maxDay((m) => eff(d, m) && m[0] !== 'N', pref), 0);
  const nightH = Math.max(...S.mods.filter((m) => m.block === 'N').map((m) => m.hours), 0);
  const cap = dayBest + Math.min(usableN, nmax) * nightH;
  const blockMax = (d, b) => Math.max(0, ...S.mods.filter((m) => m.block === b && eff(d, m.code)).map((m) => m.hours));
  const markedH = days.reduce((t, d) => t + blockMax(d, 'M') + blockMax(d, 'T') + blockMax(d, 'N'), 0);
  const isWe = (d) => D(d).getDay() % 6 === 0;
  const nWe = new Set(used.filter(isWe).map((d) => (D(d).getDay() === 0 ? addDays(d, -1) : d))).size;
  const dm = (d) => D(d).getDate();
  const fmtRun = (r) => (r[0] === r[1] ? 'el ' + dm(r[0]) : `del ${dm(r[0])} al ${dm(r[1])}`);
  const join = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1]);
  const save = async (patch) => { must(await sb.from('prefs').upsert({ ...pref, ...patch, updated_at: new Date().toISOString() })); if (pref.submitted_at) prefsChanged(); viewResumen(); };
  const goCal = () => { S.tab = 'calendario'; boot(); }, goDatos = () => { S.tab = 'datos'; boot(); };
  // Lo que impide enviar
  const B = [];
  if (!full && !anyMark) B.push(['No has marcado ningún día.', 'Ir a mi disponibilidad', goCal]);
  if (pref.hours_min != null && pref.hours_max != null && +pref.hours_min > +pref.hours_max) B.push([`El mínimo de horas (${pref.hours_min} h) es mayor que el máximo (${pref.hours_max} h).`, 'Corregir las horas', goDatos]);
  // Avisos, de más a menos importante
  const W = [];
  const lim = pref.max_continuous || 17;
  if (runs.some((r) => len(r) > 1) && !pref.accept_2nights)
    W.push([`Marcas noches seguidas (${join(runs.filter((r) => len(r) > 1).map(fmtRun))}), pero no aceptas 2 noches seguidas.`, 'Aceptar 2 noches seguidas', () => save({ accept_2nights: true })]);
  if ((pref.accept_tn && lim < 16) || (pref.accept_mt && lim < 14))
    W.push([`Tu máximo de ${lim} h seguidas no deja hacer el doblaje ${pref.accept_tn && lim < 16 ? 'tarde + noche' : 'mañana + tarde'} que aceptas.`, 'Subir el máximo a 17 h', () => save({ max_continuous: 17 })]);
  if (pref.hours_min && used.length && cap < pref.hours_min)
    W.push([`Con los días marcados llegarías a unas ${cap} h, menos que tu mínimo de ${pref.hours_min} h.`, 'Marcar más días', goCal]);
  if (todos && pref.hours_max && markedH > pref.hours_max)
    W.push([`Quieres todos los que marcas (unas ${markedH} h), más que tu máximo de ${pref.hours_max} h.`, 'Me vale cualquiera de los que marco', () => save({ mode: 'elegir' })]);
  if (todos) {
    const c = [];
    days.forEach((d) => { const n = addDays(d, 1);
      if (blk(d, 'M') && blk(d, 'N')) c.push(`el ${dm(d)} mañana y noche`);
      if (blk(d, 'N') && (blk(n, 'M') || blk(n, 'T')) && days.includes(n)) c.push(`el ${dm(d)} noche y el ${dm(n)} ${blk(n, 'M') ? 'mañana' : 'tarde'}`);
      if (!pref.accept_tm && blk(d, 'T') && ['M1', 'M2'].some((m) => eff(n, m)) && days.includes(n)) c.push(`el ${dm(d)} tarde y el ${dm(n)} mañana`); });
    if (c.length) W.push([`Marcas módulos que no se pueden hacer juntos (${c[0]}${c.length > 1 ? ` y ${c.length - 1} más` : ''}).`, 'Revisar esos días', goCal]);
    if (runs.some((r) => len(r) > 2)) W.push(['Marcas más de dos noches seguidas; alguna se quedará fuera.', 'Revisar esos días', goCal]);
    if (pref.max_weekends != null && nWe > pref.max_weekends) W.push([`Marcas días en ${nWe} fines de semana y aceptas ${pref.max_weekends}.`, `Aceptar ${nWe} fines de semana`, () => save({ max_weekends: nWe })]);
  }
  if (pref.max_nights === 0 && Object.entries(map).some(([k, v]) => v && k.split('|')[1][0] === 'N'))
    W.push(['Marcas noches, pero tu máximo de noches es 0.', 'Cambiar el máximo de noches', goDatos]);
  const shown = [...B.map((x) => ['r', ...x]), ...W.slice(0, Math.max(0, 3 - B.length)).map((x) => ['o', ...x])];
  const more = W.length - Math.max(0, 3 - B.length);
  // Resumen en frases
  const snap = { hours: [pref.hours_min, pref.hours_max], mode: pref.mode, nights: pref.max_nights, two: !!pref.accept_2nights, we: pref.max_weekends,
    mt: pref.accept_mt ? (pref.prefer_mt ? 'pref' : 'si') : 'no', tn: pref.accept_tn ? (pref.prefer_tn ? 'pref' : 'si') : 'no', cont: lim, tm: !!pref.accept_tm,
    days: used.length, mods: nMods, nN };
  const hrs = (a, b) => (a == null && b == null ? 'sin horas indicadas' : `entre ${a ?? 0} y ${b ?? '—'} h`);
  const hrsS = (a, b) => (a == null && b == null ? 'sin horas' : `${a ?? 0}–${b ?? '—'} h`);
  const dbl = [pref.accept_mt ? 'mañana + tarde' + (pref.prefer_mt ? ' (lo prefieres)' : '') : null, pref.accept_tn ? 'tarde + noche' + (pref.prefer_tn ? ' (lo prefieres)' : '') : null].filter(Boolean);
  const s1 = (used.length ? `Ofreces ${hrs(pref.hours_min, pref.hours_max)}` : 'Todavía no has marcado ningún día') + (used.length ? (full ? ', con disponibilidad completa' : '') + (todos ? ' y quieres todos los módulos que marcas.' : '; te vale cualquiera de los módulos que marcas.') : '.');
  const s2 = `Hasta ${nmax} noches${nmax ? (pref.accept_2nights ? ', 2 seguidas sí' : ', nunca 2 seguidas') : ''}; hasta ${pref.max_weekends ?? 4} fines de semana. ${dbl.length ? 'Doblas ' + join(dbl) : 'Sin doblajes'}, con un máximo de ${lim} h seguidas.`;
  // Cambios respecto a lo enviado
  const prev = pref.sent_snapshot, L = { mt: { no: 'No', si: 'Acepto', pref: 'Lo prefiero' } };
  const diffs = !prev ? [] : [
    JSON.stringify(prev.hours) !== JSON.stringify(snap.hours) ? `horas ${hrsS(...prev.hours)} → ${hrsS(...snap.hours)}` : null,
    prev.mode !== snap.mode ? `«${prev.mode === 'todos' ? 'quiero todos' : 'me vale cualquiera'}» → «${snap.mode === 'todos' ? 'quiero todos' : 'me vale cualquiera'}»` : null,
    prev.nights !== snap.nights ? `noches ${prev.nights ?? '—'} → ${snap.nights ?? '—'}` : null,
    prev.two !== snap.two ? `2 noches seguidas ${prev.two ? 'sí' : 'no'} → ${snap.two ? 'sí' : 'no'}` : null,
    prev.we !== snap.we ? `fines de semana ${prev.we ?? '—'} → ${snap.we ?? '—'}` : null,
    prev.mt !== snap.mt ? `mañana + tarde ${L.mt[prev.mt]} → ${L.mt[snap.mt]}` : null,
    prev.tn !== snap.tn ? `tarde + noche ${L.mt[prev.tn]} → ${L.mt[snap.tn]}` : null,
    prev.cont !== snap.cont ? `horas seguidas ${prev.cont} → ${snap.cont} h` : null,
    prev.tm !== snap.tm ? `tarde y mañana siguiente ${prev.tm ? 'sí' : 'no'} → ${snap.tm ? 'sí' : 'no'}` : null,
    prev.days !== snap.days || prev.mods !== snap.mods ? `disponibilidad ${prev.days} días / ${prev.mods} módulos → ${snap.days} días / ${snap.mods} módulos` : null].filter(Boolean);
  // Calendario pequeño del mes
  const lead = (D(days[0]).getDay() + 6) % 7;
  const cal = h('div', { class: 'rv-month', role: 'img', 'aria-label': `Marcas ${used.length} días, ${nMods} módulos y ${nN} noches` },
    ['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((x) => h('span', { class: 'dow', 'aria-hidden': 'true' }, x)), RANGE(1, lead).map(() => h('span', {})),
    days.map((d) => { const on = used.includes(d);
      return h('div', { class: 'rv-day' + (on ? ' on' : '') }, h('b', {}, dm(d)), h('span', { class: 'segs' }, ['M', 'T', 'N'].map((b) => h('i', { class: 'seg ' + b + (blk(d, b) ? ' on' : '') })))); }));
  const blocked = B.length > 0, sent = !!pref.submitted_at && !diffs.length && S.justSent;
  const send = async (btn) => {
    btn.disabled = true; btn.textContent = 'Enviando…';
    must(await sb.from('prefs').upsert({ ...pref, submitted_at: new Date().toISOString(), sent_snapshot: snap, updated_at: new Date().toISOString() }));
    prefsChanged(true); S.justSent = true; viewResumen();
  };
  if (sent) {
    S.justSent = false;
    return showIf('resumen', h('div', { class: 'rv rv-done' },
      h('div', { class: 'rv-ok', 'aria-hidden': 'true' }, '✓'), h('h1', {}, 'Preferencias enviadas'),
      h('p', { class: 'sub' }, `La coordinación de RGV ya las tiene. Recibirás un aviso cuando se publique la programación de ${p.name}.`),
      h('div', { class: 'card rv-facts' },
        h('div', {}, h('span', {}, 'Enviado'), h('b', {}, new Date(pref.submitted_at).toLocaleString('es-ES', { dateStyle: 'long', timeStyle: 'short' }))),
        p.deadline ? h('div', {}, h('span', {}, 'Puedes cambiarlo hasta'), h('b', {}, fmt(p.deadline))) : null,
        h('div', {}, h('span', {}, 'Ofreces'), h('b', {}, `${hrsS(pref.hours_min, pref.hours_max)} · ${used.length} días`))),
      h('p', { class: 'note' }, 'Si cambias algo después, la coordinación recibe un aviso con el cambio.'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => viewResumen() }, 'Volver a ver el resumen')));
  }
  const btn = h('button', { class: 'btn rv-send', type: 'button', disabled: blocked }, blocked ? 'Corrige lo marcado en rojo para enviar' : pref.submitted_at ? (diffs.length ? 'Reenviar con los cambios' : 'Volver a enviar') : 'Enviar a la coordinación');
  btn.onclick = () => send(btn);
  showIf('resumen', h('div', { class: 'rv' },
    h('p', { class: 'sub' }, `RGV Salud · Urgencias · paso 3 de 3 · ${nm(S.code)}`), h('h1', {}, 'Revisa y envía · ' + p.name),
    h('p', { class: 'rv-lead' }, s1), h('p', { class: 'rv-p' }, s2),
    h('button', { class: 'linkbtn', type: 'button', onclick: goDatos }, 'Cambiar mis preferencias'),
    diffs.length ? h('p', { class: 'rv-diff' }, 'Cambias ' + diffs.join(' · ') + '.') : null,
    shown.length ? h('section', { class: 'rv-issues' }, h('h2', {}, 'Antes de enviar, revisa'),
      shown.map(([t, text, label, fn]) => h('div', { class: 'rv-issue ' + t }, h('i', { 'aria-hidden': 'true' }), h('div', {}, h('p', {}, text), h('button', { class: 'linkbtn', type: 'button', onclick: fn }, label)))),
      more > 0 ? h('p', { class: 'note' }, `+${more} más: revísalo en tu disponibilidad.`) : null)
      : used.length ? h('p', { class: 'rv-allok' }, h('span', { 'aria-hidden': 'true' }, '✓'), 'Todo cuadra.') : null,
    h('section', { class: 'rv-month-wrap' }, h('h2', {}, 'Tu mes'),
      h('div', { class: 'rv-stats' }, [[used.length, 'días'], [nMods, 'módulos'], [nN, 'noches']].map(([v, k]) => h('div', {}, h('b', {}, v), h('span', {}, k)))),
      cal,
      h('div', { class: 'rv-legend' }, h('span', {}, h('i', { class: 'seg M on' }), 'Mañana'), h('span', {}, h('i', { class: 'seg T on' }), 'Tarde'), h('span', {}, h('i', { class: 'seg N on' }), 'Noche'),
        h('button', { class: 'linkbtn', type: 'button', onclick: goCal }, 'Cambiar'))),
    h('div', { class: 'rv-foot' }, btn, h('p', { class: 'note' }, blocked ? '' : shown.length ? 'Puedes enviarlo así; la coordinación verá lo mismo que tú.' : p.deadline ? `Podrás cambiarlo hasta el ${fmt(p.deadline)}.` : ''))));
}

async function viewCuadrante() {
  const rows = must(await sb.from('assignments').select('day,module,run_id').eq('doctor', S.code).order('day'));
  if (!rows.length) {
    const swp0 = must(await sb.from('swap_requests').select('*').order('created_at', { ascending: false }).limit(50));
    return showIf('cuadrante', h('h1', {}, 'Mis módulos'), swapBox(swp0), h('div', { class: 'card' }, 'Todavía no hay ninguna programación confirmada con módulos tuyos.'));
  }
  const runs = must(await sb.from('runs').select('id,period_id').in('id', [...new Set(rows.map((r) => r.run_id))]));
  const accs = must(await sb.from('acceptances').select('*').eq('doctor', S.code));
  const [chg, swp] = await Promise.all([sb.from('assignment_changes').select('*').order('changed_at', { ascending: false }).limit(50), sb.from('swap_requests').select('*').order('created_at', { ascending: false }).limit(50)].map((q) => q.then(must)));
  const mod = Object.fromEntries(S.mods.map((m) => [m.code, m]));
  const byRun = {};
  rows.forEach((r) => ((byRun[r.run_id] = byRun[r.run_id] || {})[r.day] = [...((byRun[r.run_id] || {})[r.day] || []), r.module]));
  const today = new Date().toISOString().slice(0, 10);
  showIf('cuadrante', h('h1', {}, 'Mis módulos'), swapBox(swp), ...runs.map((run) => {
    const p = S.periods.find((x) => x.id === run.period_id), days = byRun[run.id];
    const list = Object.entries(days).sort(), hrs = rows.filter((r) => r.run_id === run.id).reduce((a, r) => a + mod[r.module].hours, 0);
    const nts = rows.filter((r) => r.run_id === run.id && mod[r.module].block === 'N').length;
    const acc = accs.find((a) => a.run_id === run.id);
    return h('div', {}, h('p', { class: 'sub' }, `${p ? p.name : ''} · programación confirmada`), acceptBox(run, acc),
      h('div', { class: 'kpis' }, h('div', { class: 'kpi' }, h('b', {}, hrs + ' h'), h('span', {}, 'horas')), h('div', { class: 'kpi' }, h('b', {}, rows.filter((r) => r.run_id === run.id).length), h('span', {}, 'módulos')), h('div', { class: 'kpi' }, h('b', {}, nts), h('span', {}, nts === 1 ? 'noche' : 'noches'))),
      h('div', { class: 'card flush' }, h('div', { class: 'mine head-row' }, h('span', {}, 'Día'), ticks(), h('span', { class: 'r' }, 'Horas')),
        list.map(([d, ms]) => { ms.sort((x, y) => mod[x].sort - mod[y].sort); const a = mod[ms[0]], z = mod[ms[ms.length - 1]], end = (z.start_hour + z.hours) % 24, dd = D(d);
          return h('div', { class: 'mine' }, h('span', {}, h('b', {}, dd.getDate()), ' ', DOW[dd.getDay()].toLowerCase()),
            h('div', {}, h('div', { class: 'lane' }, ms.map((c) => h('i', { class: 'bar on ' + mod[c].block, style: `left:${X(mod[c].start_hour)}%;width:${mod[c].hours / 24 * 100}%` }))),
              h('small', {}, `${ms.join(' + ')} · ${hh(a.start_hour)}:00–${hh(end)}:00`)),
            h('div', { class: 'r' }, h('b', {}, ms.reduce((x, c) => x + mod[c].hours, 0) + ' h'),
              d >= today ? h('button', { class: 'link dark', type: 'button', onclick: () => changeDlg(run, d, ms) }, 'Cambiar') : null)); })),
      historyBox(chg.filter((c) => c.run_id === run.id), false));
  }));
}

// Diálogo del profesional: cancelar un módulo o pedir a un compañero que se lo quede
function changeDlg(run, day, ms) {
  const dlg = document.querySelector('dialog') || document.body.appendChild(document.createElement('dialog'));
  const selM = h('select', { id: 'chm' }, ms.map((m) => h('option', { value: m }, m)));
  const act = h('select', { id: 'cha' }, h('option', { value: 'swap' }, 'Pedir a un compañero que lo haga'), h('option', { value: 'cancel' }, 'Cancelar este módulo'));
  const mail = h('input', { id: 'chmail', type: 'email', placeholder: 'correo del compañero', autocomplete: 'off' });
  const why = h('textarea', { id: 'chwhy', rows: 2, maxlength: 300 });
  const mailField = h('div', { class: 'field' }, h('label', { for: 'chmail' }, 'Correo del compañero (con el que ya lo has hablado)'), mail);
  const hint = h('p', { class: 'note' });
  const upd = () => { mailField.hidden = act.value !== 'swap';
    hint.textContent = act.value === 'swap' ? 'Le llegará la solicitud en su app. El cambio se hace cuando la acepte; hasta entonces el módulo sigue siendo tuyo.' : 'El módulo queda sin cubrir y RGV lo ofrecerá a otro profesional. Queda registrado.'; };
  act.onchange = upd; upd();
  const go = async () => {
    const m = selM.value;
    const { data: nid, error } = act.value === 'swap'
      ? (mail.value.trim() ? await sb.rpc('swap_request', { p_run: run.id, p_day: day, p_module: m, p_to_email: mail.value.trim(), p_reason: why.value }) : { error: { message: 'Escribe el correo del compañero' } })
      : await sb.rpc('doctor_cancel', { p_run: run.id, p_day: day, p_module: m, p_reason: why.value });
    if (error) return toast(error.message);
    notify(act.value === 'swap' ? { swap_id: nid } : { change_id: nid });
    dlg.close(); toast(act.value === 'swap' ? 'Solicitud enviada a tu compañero' : 'Módulo cancelado'); viewCuadrante();
  };
  dlg.replaceChildren(h('h2', {}, 'Cambiar un módulo · ' + fmt(day)),
    ms.length > 1 ? h('div', { class: 'field' }, h('label', { for: 'chm' }, 'Módulo'), selM) : h('p', {}, h('b', {}, ms[0])),
    h('div', { class: 'field' }, h('label', { for: 'cha' }, 'Qué quieres hacer'), act), mailField,
    h('div', { class: 'field' }, h('label', { for: 'chwhy' }, 'Motivo (opcional)'), why), hint,
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: go }, 'Confirmar'), h('button', { class: 'btn sec', type: 'button', onclick: () => dlg.close() }, 'Volver')));
  dlg.showModal();
}

// Solicitudes de cambio: recibidas (aceptar o rechazar) y enviadas (anular)
function swapBox(swp) {
  const pend = swp.filter((r) => r.status === 'pendiente'), recent = swp.filter((r) => r.status !== 'pendiente').slice(0, 5);
  if (!swp.length) return null;
  const act = async (fn, args, ok) => { const { data: nid, error } = await sb.rpc(fn, args); if (error) return toast(error.message); if (fn === 'swap_respond') notify({ swap_id: nid }); toast(ok); viewCuadrante(); };
  const ST = { aceptado: 'ok', rechazado: 'err', anulado: '' };
  return h('div', { class: 'card' }, h('h2', {}, 'Solicitudes de cambio'),
    pend.length ? pend.map((r) => { const mine = r.from_doctor === S.code;
      return h('div', { class: 'row between swap' }, h('div', {}, h('b', {}, `${fmt(r.day)} · ${r.module}`),
          h('div', { class: 'note' }, mine ? `Pedido a ${r.to_email}: pendiente de que lo acepte` : `${r.from_email} te pide que hagas este módulo`, r.reason ? ' · «' + r.reason + '»' : '')),
        mine ? h('button', { class: 'btn sec small', type: 'button', onclick: () => act('swap_cancel', { p_id: r.id }, 'Solicitud anulada') }, 'Anular')
          : h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => act('swap_respond', { p_id: r.id, p_accept: true }, 'Aceptado: el módulo ya es tuyo') }, 'Aceptar'),
              h('button', { class: 'btn sec small', type: 'button', onclick: () => act('swap_respond', { p_id: r.id, p_accept: false }, 'Solicitud rechazada') }, 'Rechazar'))); })
      : h('p', { class: 'note' }, 'No tienes solicitudes pendientes.'),
    recent.length ? h('div', { class: 'note', style: 'margin-top:8px' }, 'Últimas: ', recent.map((r, i) => [i ? ' · ' : '', `${fmt(r.day)} ${r.module} `, h('span', { class: 'badge ' + (ST[r.status] || '') }, r.status)])) : null);
}

// Historial de cambios de una programación confirmada (profesional: los suyos; RGV: todos)
function historyBox(chg, rgv) {
  const K = { ajuste_rgv: 'Ajuste de RGV', cambio: 'Cambio entre profesionales', cancelacion: 'Cancelación' };
  return h('div', { class: 'card' }, h('h2', {}, rgv ? `Historial de cambios (${chg.length})` : 'Cambios en tus módulos'),
    chg.length ? h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Día', 'Módulo', 'Antes', 'Después', 'Tipo', 'Motivo', 'Quién y cuándo'].map((t) => h('th', {}, t)))),
      h('tbody', {}, chg.map((c) => h('tr', {}, h('td', {}, fmt(c.day)), h('td', {}, c.module), h('td', {}, c.old_doctor ? nm(c.old_doctor) : 'Vacante'), h('td', {}, c.new_doctor ? nm(c.new_doctor) : h('span', { class: 'badge err' }, 'Vacante')),
        h('td', {}, K[c.kind] || c.kind), h('td', { class: 'note' }, c.reason || '—'), h('td', { class: 'note' }, (rgv ? c.changed_by + ' · ' : '') + new Date(c.changed_at).toLocaleString('es-ES')))))))
      : h('p', { class: 'note' }, 'Sin cambios desde que se confirmó.'));
}


// El profesional acepta los módulos propuestos o comunica una incidencia
function acceptBox(run, acc) {
  const send = async (status, comment) => {
    must(await sb.from('acceptances').upsert({ run_id: run.id, doctor: S.code, status, comment: comment || null, updated_at: new Date().toISOString() }));
    toast(status === 'aceptado' ? 'Has aceptado estos módulos' : 'Incidencia enviada a RGV'); viewCuadrante();
  };
  const incid = () => {
    const dlg = document.querySelector('dialog') || document.body.appendChild(document.createElement('dialog'));
    const ta = h('textarea', { id: 'inc', rows: 4, required: true });
    dlg.replaceChildren(h('h2', {}, 'Comunicar una incidencia'), h('p', { class: 'note' }, 'Indica qué módulos no puedes hacer o qué quieres cambiar. RGV buscará otro profesional.'),
      h('div', { class: 'field' }, h('label', { for: 'inc' }, 'Detalle'), ta),
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => { if (!ta.value.trim()) return ta.focus(); dlg.close(); send('incidencia', ta.value.trim()); } }, 'Enviar a RGV'),
        h('button', { class: 'btn sec', type: 'button', onclick: () => dlg.close() }, 'Cancelar')));
    dlg.showModal();
  };
  const when = acc ? new Date(acc.updated_at).toLocaleString('es-ES') : '';
  return h('section', { class: 'sec accept ' + (acc ? acc.status : 'pend') },
    h('div', {}, h('b', {}, !acc ? 'Revisa y acepta estos módulos' : acc.status === 'aceptado' ? 'Has aceptado estos módulos' : 'Has comunicado una incidencia'),
      h('div', { class: 'note' }, !acc ? 'Son los que RGV te propone entre los que ofreciste. Si alguno no te encaja, coméntalo y buscaremos otro profesional.'
        : acc.status === 'aceptado' ? 'Aceptado el ' + when + '.' : `Enviada el ${when}: "${acc.comment || ''}"`)),
    h('div', { class: 'row' },
      !acc || acc.status !== 'aceptado' ? h('button', { class: 'btn', type: 'button', onclick: () => send('aceptado') }, 'Acepto estos módulos') : null,
      h('button', { class: 'btn sec', type: 'button', onclick: incid }, acc && acc.status === 'incidencia' ? 'Cambiar la incidencia' : 'Comunicar una incidencia')));
}

// ---------- RGV ----------
function periodPicker(onchange) {
  S.periodId = S.periodId || (S.periods.find((p) => p.status !== 'abierto') || S.periods[0]).id;
  return h('select', { 'aria-label': 'Periodo', onchange: (e) => { S.periodId = +e.target.value; S.runId = null; onchange(); } },
    S.periods.map((p) => h('option', { value: p.id, selected: p.id === S.periodId }, `${p.name} (${p.status})`)));
}

// Pide dos propuestas nuevas: borra las anteriores no publicadas del periodo y arranca el motor al momento
async function requestProposals(periodId) {
  must(await sb.rpc('generate_proposals', { p_period: periodId }));
  S.runId = null;
  const { data } = await sb.functions.invoke('motor', { body: {} });
  toast(data && data.started ? 'Motor en marcha. Las propuestas estarán en 3 o 4 minutos.' : 'Pedido al motor. Tarda unos minutos (se revisa cada 10 min).');
}
async function viewPanel() {
  const news = await newsCard();
  const pick = periodPicker(viewPanel), p = S.periods.find((x) => x.id === S.periodId);
  const [docs, prefs, runs, prios] = await Promise.all([sb.from('doctors').select('*').eq('active', true).order('code'), sb.from('prefs').select('*').eq('period_id', p.id), sb.from('runs').select('*').eq('period_id', p.id).order('id', { ascending: false }), sb.from('period_priority').select('doctor').eq('period_id', p.id)].map((q) => q.then(must)));
  const prioSet = new Set(prios.map((x) => x.doctor));
  // Preferente: RGV lo marca cada mes; el motor le da primero las horas que pidió, hasta su máximo
  const setPrio = async (code, on, box) => {
    box.disabled = true;
    const { error } = on ? await sb.from('period_priority').insert({ period_id: p.id, doctor: code }) : await sb.from('period_priority').delete().eq('period_id', p.id).eq('doctor', code);
    box.disabled = false;
    if (error) { box.checked = !on; return toast('No se pudo guardar: ' + error.message); }
    if (on) prioSet.add(code); else prioSet.delete(code);
    toast((on ? `${nm(code)} es preferente este mes.` : `${nm(code)} ya no es preferente.`) + (runs.some((r) => ['ok', 'publicado'].includes(r.status)) ? ' Genera las propuestas de nuevo para aplicarlo.' : ''));
  };
  const pf = Object.fromEntries(prefs.map((x) => [x.doctor, x])), days = daysOf(p), need = days.length * S.mods.reduce((a, m) => a + m.hours, 0);
  const sent = docs.filter((d) => pf[d.code] && pf[d.code].submitted_at), pend = docs.filter((d) => !(pf[d.code] && pf[d.code].submitted_at));
  const cap = prefs.reduce((a, x) => a + (x.hours_max || 0), 0), withMax = prefs.filter((x) => x.hours_max != null).length;
  const old = runs.filter((r) => ['ok', 'error', 'solicitado'].includes(r.status)).length;
  const gen = () => {
    const go = async () => { await requestProposals(p.id); viewPanel(); };
    if (!old) return go();
    confirmDlg('¿Generar propuestas nuevas?', `Se borrarán las ${old} propuestas anteriores de ${p.name} que no están publicadas. Una programación ya publicada se conserva.`, 'Generar', go);
  };
  const setStatus = async (st) => { must(await sb.from('periods').update({ status: st }).eq('id', p.id)); S.periods = must(await sb.from('periods').select('*').order('start_date')); viewPanel(); };
  const mail = pend.filter((d) => d.email).map((d) => d.email).join(',');
  showIf('panel', news,
    h('div', { class: 'row', style: 'justify-content:space-between' }, h('div', {}, h('h1', {}, p.name), h('p', { class: 'sub' }, `${fmt(p.start_date)} a ${fmt(p.end_date)} · fecha de referencia ${p.deadline ? fmt(p.deadline) : '—'}`)), pick),
    h('div', { class: 'kpis' },
      h('div', { class: 'kpi' }, h('b', {}, `${sent.length} de ${docs.length}`), h('span', {}, 'preferencias entregadas')),
      h('div', { class: 'kpi' }, h('b', {}, days.length * S.mods.length), h('span', {}, `módulos a cubrir · ${need.toLocaleString('es-ES')} h`)),
      h('div', { class: 'kpi' + (cap < need ? ' red' : '') }, h('b', {}, (cap - need > 0 ? '+' : '') + (cap - need).toLocaleString('es-ES') + ' h'), h('span', {}, `máximos declarados (${withMax} profesionales) frente a lo necesario`)),
      h('div', { class: 'kpi' }, h('b', {}, p.status), h('span', {}, 'estado del periodo'))),
    h('div', { class: 'grid2' },
      h('div', { class: 'card' }, h('div', { class: 'row', style: 'justify-content:space-between' }, h('h2', {}, 'Entregas'),
          mail ? h('a', { class: 'btn sec', href: 'mailto:' + mail + '?subject=' + encodeURIComponent('Preferencias ' + p.name), style: 'display:inline-flex;align-items:center;text-decoration:none' }, `Escribir a ${pend.length} sin respuesta`) : null),
        h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Profesional', 'Estado', 'Horas', 'Noches máx.', 'Modo'].map((t) => h('th', {}, t)), h('th', { title: 'El motor le da primero las horas que pidió, hasta su máximo. Se marca cada mes.' }, 'Preferente'))),
          h('tbody', {}, docs.map((d) => { const x = pf[d.code], ok = x && x.submitted_at;
            return h('tr', {}, h('td', {}, h('b', {}, nm(d.code)), d.is_senior ? ' · sénior' : ''), h('td', {}, h('div', { class: 'row', style: 'gap:8px;flex-wrap:nowrap' }, h('span', { class: 'badge ' + (ok ? 'ok' : '') }, ok ? 'Recibida' : 'Sin respuesta'),
                x ? h('button', { class: 'btn sec small', type: 'button', 'aria-label': 'Ver lo que ha marcado ' + nm(d.code), onclick: () => showPrefs(p, d, x) }, 'Ver') : null)),
              h('td', {}, x && x.hours_max != null ? `${x.hours_min ?? 0}–${x.hours_max} h` : '—'), h('td', {}, x && x.max_nights != null ? x.max_nights : '—'),
              h('td', {}, x ? (x.mode === 'todos' ? 'Todos los marcados' : x.full_availability ? 'Disponibilidad completa' : 'Elige') : '—'),
              h('td', { class: 'center' }, (() => { const box = h('input', { type: 'checkbox', class: 'prio', checked: prioSet.has(d.code), 'aria-label': 'Preferente este mes: ' + nm(d.code) });
                box.addEventListener('change', () => setPrio(d.code, box.checked, box)); return box; })())); }))),
        h('p', { class: 'note' }, 'Preferente: el motor le da primero las horas que pidió, hasta su máximo; el resto se reparte entre los demás. Solo lo ve la coordinación y se marca cada mes, antes de generar las propuestas.'))),
      h('div', {},
        h('div', { class: 'card' }, h('h2', {}, 'Periodo'), h('div', { class: 'row' },
          h('button', { class: 'btn sec', type: 'button', onclick: () => setStatus('abierto'), disabled: p.status === 'abierto' }, 'Abrir preferencias'),
          h('button', { class: 'btn sec', type: 'button', onclick: () => setStatus('cerrado'), disabled: p.status === 'cerrado' }, 'Cerrar preferencias'))),
        h('div', { class: 'card' }, h('h2', {}, 'Preparar programación'), h('p', { class: 'note' }, 'El motor hace dos propuestas: cubrir todo aunque haya que superar máximos, o no superar ningún máximo y dejar vacantes.'),
          h('button', { class: 'btn', type: 'button', onclick: gen, disabled: runs.some((r) => ['solicitado', 'en_curso'].includes(r.status)) }, 'Generar las dos propuestas')),
        h('div', { class: 'card' }, h('h2', {}, 'Propuestas'), runs.length ? runs.map((r) => { const s = r.summary || {};
          return h('div', { class: 'toggle' }, h('div', {}, h('b', {}, r.scenario === 'cobertura' ? 'Cobertura completa' : 'Sin superar máximos'), h('div', { class: 'note' },
            r.status === 'ok' || r.status === 'publicado' ? `${s.covered} de ${s.total} módulos · ${s.vacant_hours} h vacantes · ${s.over_hours} h sobre máximos` : r.status === 'error' ? 'Error: ' + (r.error || '') : 'En cola del motor')),
            h('span', { class: 'badge ' + ({ publicado: 'ok', ok: 'ok', error: 'err' }[r.status] || 'warn') }, r.status),
            ['ok', 'publicado'].includes(r.status) ? h('button', { class: 'btn sec', type: 'button', onclick: () => { S.runId = r.id; S.tab = 'revision'; boot(); } }, 'Revisar') : null); }) : h('p', { class: 'note' }, 'Aún no hay propuestas.')))));
}

async function viewRevision() {
  const pick = periodPicker(viewRevision), p = S.periods.find((x) => x.id === S.periodId);
  const runs = must(await sb.from('runs').select('*').eq('period_id', p.id).in('status', ['ok', 'publicado']).order('id'));
  if (!runs.length) return showIf('revision', h('div', { class: 'row', style: 'justify-content:space-between' }, h('h1', {}, 'Revisión'), pick), h('div', { class: 'card' }, 'No hay propuestas para este periodo. Genera una desde el Panel.'));
  const run = runs.find((r) => r.id === S.runId) || runs.find((r) => r.status === 'publicado') || runs[0]; S.runId = run.id;
  const accs = must(await sb.from('acceptances').select('*').eq('run_id', run.id));
  const [rchg, rswp] = run.status === 'publicado' ? await Promise.all([sb.from('assignment_changes').select('*').eq('run_id', run.id).order('changed_at', { ascending: false }),
    sb.from('swap_requests').select('*').eq('run_id', run.id).eq('status', 'pendiente').order('created_at')].map((q) => q.then(must))) : [[], []];
  const [asg, appr, conf, docs, prefs, avl, prio] = await Promise.all([sb.from('assignments').select('*').eq('run_id', run.id), sb.from('approvals').select('*').eq('run_id', run.id).order('id'),
    sb.from('conflicts').select('*').eq('run_id', run.id), sb.from('doctors').select('*').order('code'), sb.from('prefs').select('*').eq('period_id', p.id),
    allRows(() => sb.from('availability').select('doctor,day,module,available').eq('period_id', p.id).order('doctor').order('day').order('module')),
    sb.from('period_priority').select('doctor').eq('period_id', p.id)].map((q) => (q.then ? q.then(must) : q)));
  const days = daysOf(p), g = {}; asg.forEach((a) => (g[a.day + '|' + a.module] = a));
  const mod = Object.fromEntries(S.mods.map((m) => [m.code, m])), pend = appr.filter((a) => a.decision === 'pendiente').length;
  // Horas del mes del periodo (si el periodo se alarga al mes siguiente por festivos, esos días cuentan en el siguiente)
  const month = p.start_date.slice(0, 7), hours = {};
  asg.forEach((a) => { if (a.doctor && a.day.slice(0, 7) === month) hours[a.doctor] = (hours[a.doctor] || 0) + mod[a.module].hours; });
  const pf = Object.fromEntries(prefs.map((x) => [x.doctor, x]));
  const dlg = document.querySelector('dialog') || document.body.appendChild(document.createElement('dialog'));
  // Tiempo real: si otro coordinador guarda un cambio en esta programación, la pantalla se recarga al momento
  if (S.rt) { sb.removeChannel(S.rt); S.rt = null; }
  S.rt = sb.channel('rev-' + run.id).on('postgres_changes', { event: '*', schema: 'public', table: 'assignments', filter: 'run_id=eq.' + run.id }, (ev) => {
    if (S.tab !== 'revision' || S.runId !== run.id) { if (S.rt) sb.removeChannel(S.rt); S.rt = null; return; }
    const n = ev.new || {}, k = n.day + '|' + n.module + '|' + (n.doctor || '');
    if (S.ownSave && S.ownSave.k === k && Date.now() - S.ownSave.t < 15000) { S.ownSave = null; return; }
    clearTimeout(S.rtT); S.rtT = setTimeout(() => {
      const open = dlg.open; if (open) dlg.close();
      toast(open ? 'Otro coordinador acaba de cambiar la programación. Está actualizada: vuelve a abrir la casilla.' : 'Otro coordinador ha cambiado la programación. Está actualizada.');
      viewRevision();
    }, 500);
  }).subscribe();
  // Cambiar quién hace un módulo: solo se proponen quienes lo ofrecieron y cumplen sus reglas (las mismas que usa el motor)
  const AV = {}; avl.forEach((r) => ((AV[r.doctor] = AV[r.doctor] || {})[r.day + '|' + r.module] = r.available));
  const PRIO = new Set(prio.map((x) => x.doctor));
  const blockOf = (k) => mod[k].block;
  const weKey = (d) => { const x = D(d).getDay(); return x === 6 ? d : x === 0 ? addDays(d, -1) : null; };
  const editCell = (day, m) => {
    const cur = g[day + '|' + m], curDoc = cur && cur.doctor, H = mod[m].hours, b = blockOf(m);
    const onDay = (c, d) => S.mods.filter((x) => g[d + '|' + x.code] && g[d + '|' + x.code].doctor === c && !(d === day && x.code === m)).map((x) => x.code);
    const night = (c, d) => onDay(c, d).some((k) => blockOf(k) === 'N') || (d === day && b === 'N');
    const judge = (d0) => {
      const c = d0.code, x = pf[c];
      if (!x || !x.submitted_at) return { c, group: 'rest', why: 'No ha enviado preferencias' };
      const v = (AV[c] || {})[day + '|' + m], offered = (x.max_nights === 0 && b === 'N') ? false : v === undefined ? !!x.full_availability : v;
      const bad = [], warn = [], tags = [];
      if (!offered) bad.push(v === false || x.full_availability ? 'No está disponible ese módulo' : 'No ofreció ' + (S.mods.some((k) => (AV[c] || {})[day + '|' + k.code]) ? 'ese módulo' : 'ese día'));
      const mine = onDay(c, day), lim = x.max_continuous || 17;
      if (mine.some((k) => blockOf(k) === b)) bad.push('Ya hace ' + mine.join(' + ') + ' ese día');
      else if (mine.length > 1) bad.push('Ya hace ' + mine.join(' + ') + ' ese día');
      else if (mine.length === 1) {
        const o = mine[0], bs = [b, blockOf(o)].sort().join(''), hh2 = H + mod[o].hours;
        if (bs === 'MT') { const pair = b === 'M' ? m + '|' + o : o + '|' + m;
          if (!PAIRS.has(pair)) bad.push(`${m} y ${o} no forman un doblaje permitido`); else if (!x.accept_mt) bad.push('No acepta doblar mañana + tarde');
          else if (hh2 > lim) bad.push(`Doblaría ${hh2} h y su máximo seguido es ${lim} h`); else tags.push(`Doblaría con su ${o} (${hh2} h)${x.prefer_mt ? ', lo prefiere' : ''}`); }
        else if (bs === 'NT') { if (!x.accept_tn) bad.push('No acepta doblar tarde + noche'); else if (hh2 > lim) bad.push(`Doblaría ${hh2} h y su máximo seguido es ${lim} h`); else tags.push(`Doblaría con su ${o} (${hh2} h)${x.prefer_tn ? ', lo prefiere' : ''}`); }
        else bad.push(`Ya hace ${o}: mañana y noche no caben el mismo día`);
      }
      const prev = addDays(day, -1), next = addDays(day, 1);
      if (b !== 'N' && night(c, prev)) bad.push(`Sale de noche ese día (${onDay(c, prev).filter((k) => blockOf(k) === 'N')[0]} del ${D(prev).getDate()})`);
      if (b === 'N') { const nx = onDay(c, next).filter((k) => blockOf(k) !== 'N'); if (nx.length) bad.push(`Al día siguiente tiene ${nx.join(' + ')}`); }
      if (!x.accept_tm) { if (b === 'T' && onDay(c, next).some((k) => k === 'M1' || k === 'M2')) bad.push('No acepta tarde y mañana del día siguiente');
        if ((m === 'M1' || m === 'M2') && onDay(c, prev).some((k) => blockOf(k) === 'T')) bad.push('No acepta tarde y mañana del día siguiente'); }
      if (b === 'N') {
        let run = 1; for (let d = prev; night(c, d); d = addDays(d, -1)) run++; for (let d = next; night(c, d); d = addDays(d, 1)) run++;
        if (run >= 3) bad.push('Serían ' + run + ' noches seguidas');
        else if (run === 2) (x.accept_2nights ? warn : bad).push(x.accept_2nights ? '2 noches seguidas: hay que validarlo' : 'No acepta 2 noches seguidas');
        const nN = asg.filter((a) => a.doctor === c && blockOf(a.module) === 'N' && !(a.day === day && a.module === m)).length;
        if (x.max_nights != null && nN + 1 > x.max_nights) warn.push(`Pasaría a ${nN + 1} noches; su máximo es ${x.max_nights}`);
      }
      const wk = weKey(day);
      if (wk && x.max_weekends != null) { const ws = new Set(asg.filter((a) => a.doctor === c && !(a.day === day && a.module === m)).map((a) => weKey(a.day)).filter(Boolean));
        if (!ws.has(wk) && ws.size + 1 > x.max_weekends) warn.push(`Pasaría a ${ws.size + 1} fines de semana; acepta ${x.max_weekends}`); }
      const hNow = hours[c] || 0, hNew = hNow + (day.slice(0, 7) === month ? H : 0);
      if (x.hours_max != null && hNew > x.hours_max) warn.push(`+${hNew - x.hours_max} h sobre su máximo de ${x.hours_max} h`);
      if (d0.is_senior) tags.unshift('Sénior'); if (PRIO.has(c)) tags.unshift('Preferente');
      return { c, x, hNow, hNew, tags, warn, bad, group: bad.length ? 'rest' : warn.length ? 'warn' : 'ok', why: (bad.length ? bad : warn).join(' · ') };
    };
    const all = docs.filter((d) => d.active !== false && d.code !== curDoc).map(judge);
    const ratio = (r) => (r.x && r.x.hours_min ? r.hNow / r.x.hours_min : 9);
    const ok = all.filter((r) => r.group === 'ok').sort((a1, a2) => ratio(a1) - ratio(a2)), wr = all.filter((r) => r.group === 'warn').sort((a1, a2) => ratio(a1) - ratio(a2)), rest = all.filter((r) => r.group === 'rest');
    let sel = null, selGroup = null;
    const locked = run.status === 'publicado';
    const why = h('textarea', { id: 'reaswhy', rows: 2, maxlength: 300 }), whyBox = h('div', { class: 'field', hidden: true }, h('label', { for: 'reaswhy' }), why);
    const sum = h('p', { class: 'note cm-sum', role: 'status' }, 'Elige a quién proponer.');
    const saveBtn = h('button', { class: 'btn', type: 'button', disabled: true }, locked ? 'Registrar cambio' : 'Guardar cambio');
    const refresh = () => {
      dlg.querySelectorAll('.cm-opt').forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.c === (sel ?? ''))));
      const needWhy = locked || selGroup === 'rest';
      whyBox.hidden = !needWhy || sel === null;
      whyBox.querySelector('label').textContent = locked ? 'Motivo del cambio (obligatorio: la programación ya está publicada)' : 'Motivo (obligatorio: no lo ofreció o no cumple sus reglas)';
      const r = all.find((y) => y.c === sel);
      sum.textContent = sel === null ? 'Elige a quién proponer.' : sel === '' ? `${m} del ${D(day).getDate()} quedará vacante.` : selGroup === 'rest' ? `${nm(sel)}: ${r.why}. Indica el motivo.` : selGroup === 'warn' ? `Se guardará con aviso: ${r.why}.` : `${nm(sel)} pasará a ${r.hNew} h.`;
      if (locked && sel !== null) sum.textContent += ' Los afectados tendrán que volver a aceptar.';
      saveBtn.disabled = sel === null || (needWhy && why.value.trim().length < 3);
    };
    why.addEventListener('input', refresh);
    const opt = (r, group) => { const x = r.x || {};
      const pct = x.hours_max ? Math.min(100, (r.hNow / x.hours_max) * 100) : 0;
      return h('button', { type: 'button', class: 'cm-opt ' + group, 'data-c': r.c, 'aria-pressed': 'false', onclick: () => { sel = r.c; selGroup = group; refresh(); } },
        h('span', { class: 'cm-top' }, h('b', {}, nm(r.c)), h('span', {}, group === 'rest' ? '' : r.hNow + ' h')),
        group === 'ok' ? h('span', { class: 'cm-bar' }, h('span', { class: 'cm-track' }, h('i', { style: `width:${pct}%`, class: x.hours_min && r.hNow < x.hours_min ? 'low' : '' })), h('small', {}, x.hours_min != null ? `pide ${x.hours_min}–${x.hours_max ?? '—'} h` : '')) : null,
        group === 'ok' ? (r.tags.length ? h('small', { class: 'cm-tag' }, r.tags.join(' · ')) : null) : h('small', { class: 'cm-why' }, (group === 'warn' && r.tags.length ? r.tags.join(' · ') + ' · ' : '') + r.why));
    };
    const warnList = h('div', { class: 'cm-list', hidden: true }, wr.map((r) => opt(r, 'warn')));
    const restList = h('div', { class: 'cm-list', hidden: true }, h('p', { class: 'note' }, 'No ofrecieron este módulo o no cumplen sus reglas. Elígelo solo si lo has hablado con esa persona.'), rest.map((r) => opt(r, 'rest')));
    const warnHead = h('button', { type: 'button', class: 'cm-head warn', 'aria-expanded': 'false', onclick: () => { warnList.hidden = !warnList.hidden; warnHead.setAttribute('aria-expanded', String(!warnList.hidden)); } }, h('span', {}, 'Con aviso'), h('span', {}, wr.length));
    const restBtn = h('button', { type: 'button', class: 'linkbtn cm-all', onclick: () => { restList.hidden = !restList.hidden; restBtn.textContent = restList.hidden ? `Mostrar a todos (${rest.length} más)` : 'Ocultar al resto'; } }, `Mostrar a todos (${rest.length} más)`);
    saveBtn.onclick = async () => {
      if (saveBtn.disabled) return; saveBtn.disabled = true;
      // Por seguridad: comprobar que nadie ha cambiado la casilla mientras el panel estaba abierto
      const now = must(await sb.from('assignments').select('doctor').match({ run_id: run.id, day, module: m }));
      if ((now[0] && now[0].doctor) !== curDoc) { dlg.close(); toast('Otro coordinador acaba de cambiar esta casilla. Revisa la programación actualizada.'); return viewRevision(); }
      S.ownSave = { k: day + '|' + m + '|' + (sel || ''), t: Date.now() };
      if (locked) {
        const { data: nid, error } = await sb.rpc('rgv_change', { p_run: run.id, p_day: day, p_module: m, p_doctor: sel || null, p_reason: why.value });
        if (error) { saveBtn.disabled = false; return toast(error.message); }
        if (nid) notify({ change_id: nid });
        dlg.close(); toast('Cambio registrado. Los afectados tendrán que volver a aceptar.'); return viewRevision();
      }
      let upd = sb.from('assignments').update({ doctor: sel || null }).match({ run_id: run.id, day, module: m });
      upd = curDoc ? upd.eq('doctor', curDoc) : upd.is('doctor', null);
      const done = must(await upd.select('day'));
      if (!done.length) { S.ownSave = null; dlg.close(); toast('Otro coordinador acaba de cambiar esta casilla. Revisa la programación actualizada.'); return viewRevision(); }
      dlg.close(); toast(sel ? `${nm(sel)} hará ${m} el ${D(day).getDate()}.` : `${m} del ${D(day).getDate()} queda vacante.`); viewRevision();
    };
    dlg.className = 'drawer';
    dlg.replaceChildren(
      h('div', { class: 'cm-hd' }, h('p', { class: 'sub' }, locked ? 'Cambiar en la programación publicada' : 'Cambiar en la propuesta'),
        h('h2', {}, `${DOWL[D(day).getDay()]} ${D(day).getDate()} · ${m}`), h('p', { class: 'note' }, 'Ahora: ', h('b', {}, curDoc ? nm(curDoc) : 'vacante'))),
      h('div', { class: 'cm-body' },
        curDoc ? h('button', { type: 'button', class: 'cm-opt vac', 'data-c': '', 'aria-pressed': 'false', onclick: () => { sel = ''; selGroup = 'ok'; refresh(); } }, h('b', {}, 'Dejar vacante'), h('small', {}, 'Se ofrecerá como módulo libre')) : null,
        h('div', { class: 'cm-head ok' }, h('span', {}, 'Pueden hacerlo'), h('span', {}, ok.length)),
        ok.length ? ok.map((r) => opt(r, 'ok')) : h('p', { class: 'note cm-empty' }, 'Nadie más lo ofreció cumpliendo sus reglas.'),
        wr.length ? [warnHead, warnList] : null, rest.length ? [restBtn, restList] : null),
      h('div', { class: 'cm-ft' }, whyBox, sum, h('div', { class: 'row' }, saveBtn, h('button', { class: 'btn sec', type: 'button', onclick: () => dlg.close() }, 'Cancelar'))));
    dlg.addEventListener('close', () => { dlg.className = ''; }, { once: true });
    dlg.showModal();
  };
  const grid = h('table', { class: 'sched' }, h('thead', {}, h('tr', {}, h('th', {}, 'Día'), S.mods.map((m) => h('th', { class: 'h' + m.block }, m.code)))),
    h('tbody', {}, days.map((d) => h('tr', { class: D(d).getDay() % 6 === 0 ? 'we' : '' }, h('td', { class: 'd' }, fmt(d)),
      S.mods.map((m) => { const a = g[d + '|' + m.code]; const c = 'b' + m.block + (!a || !a.doctor ? ' v' : a.senior_ref ? ' s' : '');
        return h('td', { class: c }, h('button', { type: 'button', 'aria-label': `${fmt(d)} ${m.code}: ${a && a.doctor ? nm(a.doctor) : 'vacante'}. Cambiar`, onclick: () => editCell(d, m.code) }, a && a.doctor ? nm(a.doctor) : 'Vacante')); })))));
  const decide = async (id, v) => { must(await sb.from('approvals').update({ decision: v }).eq('id', id)); viewRevision(); };
  const publish = async () => {
    const { error } = await sb.from('runs').update({ status: 'publicado' }).eq('id', run.id);
    if (error) return toast(error.message);
    must(await sb.from('periods').update({ status: 'publicado' }).eq('id', p.id));
    S.periods = must(await sb.from('periods').select('*').order('start_date')); toast('Programación confirmada: cada profesional ya ve sus módulos'); viewRevision();
  };
  const exportXlsx = async () => {
    const name = Object.fromEntries(docs.map((d) => [d.code, d.display_name]));
    // Cabecera con el logo de RGV (filas 1–3) y la tabla debajo
    const head = [['', '', `Programación de módulos · ${p.name}`], ['', '', `${run.scenario === 'cobertura' ? 'Cobertura completa' : 'Sin superar máximos'} · ${run.status === 'publicado' ? 'Confirmada' : 'Propuesta sin confirmar'} · exportado el ${new Date().toLocaleDateString('es-ES')}`], []];
    const aoa = [...head, ['Fecha', 'Día', ...S.mods.map((m) => `${m.code} ${m.label}`)], ...days.map((d) => [d, DOWL[D(d).getDay()], ...S.mods.map((m) => { const a = g[d + '|' + m.code]; return a && a.doctor ? name[a.doctor] || a.doctor : 'VACANTE'; })])];
    const ws1 = XLSX.utils.aoa_to_sheet(aoa);
    ws1['!rows'] = [{ hpx: 26 }, { hpx: 20 }, { hpx: 14 }];
    ws1['!cols'] = [{ wch: 12 }, { wch: 11 }, ...S.mods.map(() => ({ wch: 15 }))];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws1, 'Programación');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(asg.filter((a) => a.doctor).sort((a, b) => (a.day + mod[a.module].sort).localeCompare(b.day + mod[b.module].sort)).map((a) => ({ Fecha: a.day, Módulo: a.module, Profesional: name[a.doctor] || a.doctor, Inicio: mod[a.module].start_hour + ':00', Horas: mod[a.module].hours, Referente: a.senior_ref ? 'Sí' : '' }))), 'Asignaciones');
    let out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    try { out = RGVMatriz.addLogo(new Uint8Array(out), new Uint8Array(await (await fetch('brand/logo-rgv-salud-excel.png')).arrayBuffer()), { sheet: 1, width: 160, height: 56 }); } catch (e) { /* sin logo si falla */ }
    const url = URL.createObjectURL(new Blob([out], { type: XLSX_MIME })), link = h('a', { href: url, download: `Cuadrante ${p.name} - ${run.scenario}.xlsx` });
    document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  const over = Object.entries(hours).filter(([c, hh]) => pf[c] && pf[c].hours_max != null && hh > pf[c].hours_max).sort((a, b) => (b[1] - pf[b[0]].hours_max) - (a[1] - pf[a[0]].hours_max));
  showIf('revision', 
    h('div', { class: 'row', style: 'justify-content:space-between' }, h('div', {}, h('h1', {}, 'Revisión · ' + p.name),
      h('p', { class: 'sub' }, `${run.scenario === 'cobertura' ? 'Cobertura completa' : 'Sin superar máximos'} · ${asg.filter((a) => a.doctor).length} de ${asg.length} módulos · estado: ${run.status}`)), pick),
    h('div', { class: 'row', style: 'margin-bottom:16px' },
      h('select', { 'aria-label': 'Propuesta', onchange: (e) => { S.runId = +e.target.value; viewRevision(); } }, runs.map((r) => h('option', { value: r.id, selected: r.id === run.id }, `${r.scenario === 'cobertura' ? 'Cobertura completa' : 'Sin superar máximos'} (#${r.id}, ${r.status})`))),
      h('button', { class: 'btn sec', type: 'button', onclick: exportXlsx }, 'Exportar a Excel'),
      h('button', { class: 'btn sec', type: 'button', onclick: () => exportMatriz(p, run, asg) }, 'Exportar matriz RGV'),
      h('button', { class: 'link dark', type: 'button', onclick: () => exportMatriz(p, run, asg, true) }, 'Cambiar plantilla de la matriz'),
      h('button', { class: 'btn', type: 'button', disabled: pend > 0 || run.status === 'publicado' || runs.some((r) => r.status === 'publicado'), onclick: publish }, run.status === 'publicado' ? 'Confirmada' : runs.some((r) => r.status === 'publicado') ? 'Ya hay otra confirmada' : pend ? `Confirmar programación (${pend} por revisar)` : 'Aprobar y publicar')),
    h('nav', { class: 'subtabs', 'aria-label': 'Vistas de la programación' }, [['cuadrante', 'Cuadrante'], ['evaluacion', 'Evaluación']].map(([k, t]) =>
      h('button', { type: 'button', 'aria-current': (S.revView || 'cuadrante') === k ? 'page' : null, onclick: () => { S.revView = k; viewRevision(); } }, t))),
    S.revView === 'evaluacion' ? await evalView(p, run, asg, docs, prefs) : [
    h('div', { class: 'grid2' },
      h('div', { class: 'card' }, h('h2', {}, 'Por revisar (seguridad del servicio)'), appr.length ? appr.map((a) => h('div', { class: 'toggle' }, h('div', {}, h('b', {}, `${nm(a.doctor)} · ${a.kind}`), h('div', { class: 'note' }, a.detail)),
        a.decision === 'pendiente' ? h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => decide(a.id, 'aprobado') }, 'Validar'), h('button', { class: 'btn sec', type: 'button', onclick: () => decide(a.id, 'cambiar') }, 'Cambiar'))
          : h('span', { class: 'badge ' + (a.decision === 'aprobado' ? 'ok' : 'warn') }, a.decision === 'aprobado' ? 'Validado' : 'Proponer a otro en la tabla'))) : h('p', { class: 'note' }, 'Nada pendiente.')),
      h('div', { class: 'card' }, h('h2', {}, 'Peticiones incompatibles'), conf.length ? conf.map((c) => h('p', { class: 'note' }, c.detail)) : h('p', { class: 'note' }, 'Ninguna.')),
      h('div', { class: 'card' }, h('h2', {}, 'Por encima de su máximo (' + MES[D(p.start_date).getMonth()] + ')'), over.length ? h('table', {}, h('tbody', {}, over.map(([c, hh]) => h('tr', {}, h('td', {}, h('b', {}, nm(c))), h('td', {}, `${hh} h de ${pf[c].hours_max} h`), h('td', {}, '+' + (hh - pf[c].hours_max) + ' h'))))) : h('p', { class: 'note' }, 'Nadie supera su máximo.'))),
    run.status === 'publicado' ? (() => {
      const cancel = rchg.filter((c) => c.kind === 'cancelacion' && !(g[c.day + '|' + c.module] || {}).doctor);
      return [cancel.length ? h('div', { class: 'card' }, h('span', { class: 'badge err' }, `${cancel.length} módulo${cancel.length > 1 ? 's' : ''} sin cubrir por cancelación`),
          ' ', h('span', { class: 'note' }, cancel.map((c) => `${fmt(c.day)} ${c.module} (antes ${nm(c.old_doctor)})`).join(' · '), '. Pulsa la casilla en rojo para proponerlo a otro profesional.')) : null,
        rswp.length ? h('div', { class: 'card' }, h('h2', {}, 'Cambios entre profesionales pendientes de aceptar'),
          rswp.map((r) => h('p', { class: 'note' }, `${fmt(r.day)} ${r.module}: ${nm(r.from_doctor)} lo pide a ${nm(r.to_doctor)}`, r.reason ? ' · «' + r.reason + '»' : ''))) : null,
        historyBox(rchg, true)];
    })() : null,
    run.status === 'publicado' ? (() => { const who = [...new Set(asg.filter((a) => a.doctor).map((a) => a.doctor))].sort(), am = Object.fromEntries(accs.map((a) => [a.doctor, a]));
      const nOk = who.filter((c) => am[c] && am[c].status === 'aceptado').length, nInc = who.filter((c) => am[c] && am[c].status === 'incidencia').length;
      return h('div', { class: 'card' }, h('h2', {}, `Aceptación de los profesionales · ${nOk} de ${who.length} aceptados${nInc ? ' · ' + nInc + ' con incidencia' : ''}`),
        h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, who.map((c) => { const a = am[c];
          return h('tr', {}, h('td', {}, h('b', {}, nm(c))), h('td', {}, h('span', { class: 'badge ' + (!a ? '' : a.status === 'aceptado' ? 'ok' : 'err') }, !a ? 'Sin respuesta' : a.status === 'aceptado' ? 'Aceptado' : 'Incidencia')),
            h('td', { class: 'note' }, a ? [a.comment, new Date(a.updated_at).toLocaleString('es-ES')].filter(Boolean).join(' · ') : '')); })))));
    })() : null,
    h('div', { class: 'card' }, h('h2', {}, 'Programación de módulos'), h('p', { class: 'note' }, 'Subrayado: sénior de referencia del bloque. Rojo: módulo sin cubrir. Pulsa una casilla para proponerlo a otro profesional.'), h('div', { class: 'scroll' }, grid))]);
}

// ---------- Matriz de programación de RGV (formato de salida de RGV) ----------
// La plantilla de RGV se sube una vez a un almacén privado (solo RGV) y se rellena en el navegador.
async function pickTemplate(again) {
  return new Promise((resolve) => {
    const dlg = document.querySelector('dialog') || document.body.appendChild(document.createElement('dialog'));
    const inp = h('input', { type: 'file', id: 'tplfile', accept: '.xlsx' }), msg = h('p', { class: 'note', role: 'alert' });
    const go = async () => {
      const f = inp.files[0]; if (!f) return (msg.textContent = 'Elige el archivo de la matriz.');
      try {
        const clean = RGVMatriz.cleanTemplate(new Uint8Array(await f.arrayBuffer()));
        const { error } = await sb.storage.from('plantillas').upload('matriz.xlsx', new Blob([clean], { type: XLSX_MIME }), { upsert: true, contentType: XLSX_MIME });
        if (error) throw error;
        dlg.close(); toast('Plantilla guardada'); resolve(clean);
      } catch (e) { msg.textContent = e.message || 'No se pudo guardar la plantilla.'; }
    };
    dlg.replaceChildren(h('h2', {}, again ? 'Cambiar la plantilla de la matriz' : 'Sube la plantilla de la matriz de RGV'),
      h('p', { class: 'note' }, 'Solo hace falta una vez. Se guarda en un almacén privado al que solo accede la coordinación de RGV. Las columnas de inicio, fin y área se quedan con sus valores, sin depender del libro de turnos.'),
      h('div', { class: 'field' }, h('label', { for: 'tplfile' }, 'Archivo de la matriz (.xlsx)'), inp), msg,
      h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: go }, 'Guardar plantilla'),
        h('button', { class: 'btn sec', type: 'button', onclick: () => { dlg.close(); resolve(null); } }, 'Cancelar')));
    dlg.showModal();
  });
}
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
async function exportMatriz(p, run, asg, again) {
  let tpl = null;
  if (!again) { const { data } = await sb.storage.from('plantillas').download('matriz.xlsx'); if (data) tpl = new Uint8Array(await data.arrayBuffer()); }
  if (!tpl) tpl = await pickTemplate(again); if (!tpl) return;
  const assignments = asg.map((a) => ({ day: a.day, module: a.module, name: a.doctor ? nm(a.doctor) : null }));
  const months = [...new Set(daysOf(p).map((d) => d.slice(0, 7)))];
  const MESL = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  let issues = 0;
  for (const ym of months) {
    const [y, m] = ym.split('-').map(Number);
    let r; try { r = RGVMatriz.fillMatrix(tpl, { year: y, month: m, assignments }); } catch (e) { return toast('La plantilla guardada no es válida: súbela de nuevo'), exportMatriz(p, run, asg, true); }
    issues += r.problems.length;
    const url = URL.createObjectURL(new Blob([r.xlsx], { type: XLSX_MIME }));
    const a = h('a', { href: url, download: `Programacion ${MESL[m - 1]} ${y} - matriz RGV${run.status === 'publicado' ? '' : ' (borrador)'}.xlsx` });
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  toast(issues ? `Matriz descargada; ${issues} módulo(s) no encajaron en la plantilla` : months.length > 1 ? `Descargadas ${months.length} matrices (una por mes)` : 'Matriz descargada');
}

// ---------- Lo que ha marcado un profesional (solo lectura, RGV) ----------
async function showPrefs(p, d, x) {
  const av = must(await sb.from('availability').select('day,module,available').eq('period_id', p.id).eq('doctor', d.code));
  const A = {}; av.forEach((a) => (A[a.day + '|' + a.module] = a.available));
  const full = !!x.full_availability, can = (day, m) => { const v = A[day + '|' + m]; return v != null ? v : full; };
  const days = daysOf(p), yn = (v) => (v === false ? 'No' : v == null ? '—' : 'Sí');
  const onDays = days.filter((day) => S.mods.some((m) => can(day, m.code))), nMods = days.reduce((t, day) => t + S.mods.filter((m) => can(day, m.code)).length, 0);
  const nNights = days.filter((day) => ['N1', 'N2'].some((m) => can(day, m))).length;
  const facts = [['Cómo quiere que se use', x.mode === 'todos' ? 'Asignarle todos los que marca' : 'Le vale cualquiera de los que marca'],
    ['Disponibilidad completa', full ? 'Sí (solo marca lo que no puede)' : 'No (solo cuenta lo que marca)'],
    ['Horas', `${x.hours_min ?? '—'} – ${x.hours_max ?? '—'} h`], ['Noches como máximo', x.max_nights ?? '—'], ['2 noches seguidas', yn(x.accept_2nights)],
    ['Fines de semana como máximo', x.max_weekends ?? '—'], ['Doblar mañana + tarde', x.prefer_mt ? 'Lo prefiere' : yn(x.accept_mt)], ['Doblar tarde + noche', x.prefer_tn ? 'Lo prefiere' : yn(x.accept_tn)],
    ['Horas seguidas como máximo', x.max_continuous ?? '—'], ['Tarde a las 22 h y mañana a las 08 h', yn(x.accept_tm)]];
  const dlg = document.querySelector('dialog') || document.body.appendChild(document.createElement('dialog'));
  dlg.classList.add('wide');
  dlg.replaceChildren(...[
    h('div', { class: 'row between' }, h('div', {}, h('h2', { style: 'margin:0' }, `${nm(d.code)} · ${p.name}`),
      h('p', { class: 'sub', style: 'margin:2px 0 0' }, x.submitted_at ? 'Recibida el ' + new Date(x.submitted_at).toLocaleString('es-ES', { dateStyle: 'long', timeStyle: 'short' }) : 'Aún no la ha enviado (borrador)')),
      h('button', { class: 'btn sec', type: 'button', onclick: () => { dlg.close(); dlg.classList.remove('wide'); } }, 'Cerrar')),
    h('div', { class: 'pfacts' }, facts.map(([k, v]) => h('div', {}, h('span', {}, k), h('b', {}, String(v))))),
    x.notes ? h('p', { class: 'note' }, 'Observaciones: «' + x.notes + '»') : null,
    h('p', { class: 'note' }, `${onDays.length} días con disponibilidad · ${nMods} módulos marcados · ${nNights} días con noche`),
    h('div', { class: 'scroll pgrid-wrap' }, h('table', { class: 'pgrid' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Día'), S.mods.map((m) => h('th', { scope: 'col', class: 'h' + m.block }, m.code)))),
      h('tbody', {}, days.map((day) => h('tr', { class: D(day).getDay() % 6 === 0 ? 'we' : '' }, h('th', { scope: 'row' }, fmt(day)),
        S.mods.map((m) => { const on = can(day, m.code); return h('td', { class: on ? 'on ' + m.block : '', 'aria-label': `${fmt(day)} ${m.code}: ${on ? 'disponible' : 'no disponible'}` }, on ? '✓' : ''); })))))),
    h('div', { class: 'elegend', style: 'margin-top:8px' }, h('span', {}, h('i', { class: 'm' }), 'Mañana'), h('span', {}, h('i', { class: 't' }), 'Tarde'), h('span', {}, h('i', { class: 'n' }), 'Noche'), h('span', {}, 'Color y ✓: disponible · vacío: no disponible'))].filter(Boolean));
  dlg.onclose = () => dlg.classList.remove('wide');
  dlg.showModal();
}

// ---------- Evaluación de una propuesta (solo RGV) ----------
async function evalView(p, run, asg, docs, prefs) {
  const avail = must(await sb.from('availability').select('doctor,day,module,available').eq('period_id', p.id));
  const PRIO = new Set(must(await sb.from('period_priority').select('doctor').eq('period_id', p.id)).map((x) => x.doctor));
  const A = {}; avail.forEach((a) => (A[a.doctor + '|' + a.day + '|' + a.module] = a.available));
  const pf = Object.fromEntries(prefs.map((x) => [x.doctor, x])), dk = Object.fromEntries(docs.map((d) => [d.code, d]));
  const days = daysOf(p), mod = Object.fromEntries(S.mods.map((m) => [m.code, m])), month = p.start_date.slice(0, 7);
  const can = (c, d, m) => { const v = A[c + '|' + d + '|' + m]; return v != null ? v : !!pf[c].full_availability; };
  const isWe = (d) => D(d).getDay() % 6 === 0, weKey = (d) => addDays(d, D(d).getDay() === 0 ? -1 : 0);
  const codes = prefs.map((x) => x.doctor).filter((c) => dk[c]).sort();
  // Lo más que puede hacer cada uno con lo que ofreció (un bloque al día, o un doblaje si lo acepta)
  const cap = (c) => { const x = pf[c], lim = x.max_continuous || 17; let t = 0;
    days.forEach((d) => { const b = { M: 0, T: 0, N: 0 }; S.mods.forEach((m) => { if (can(c, d, m.code)) b[m.block] = Math.max(b[m.block], m.hours); });
      let best = Math.max(b.M, b.T, b.N);
      if (x.accept_mt !== false && b.M && b.T && 14 <= lim) best = Math.max(best, b.M + b.T);
      if (x.accept_tn !== false && b.T && b.N && 16 <= lim) best = Math.max(best, b.T + b.N);
      t += best; });
    return t; };
  const by = {}; asg.forEach((a) => { if (a.doctor) (by[a.doctor] = by[a.doctor] || []).push(a); });
  const rows = codes.map((c) => { const L = by[c] || [], x = pf[c];
    const hh = L.filter((a) => a.day.slice(0, 7) === month).reduce((t, a) => t + mod[a.module].hours, 0);
    return { c, h: hh, mn: x.hours_min, mx: x.hours_max, n: L.filter((a) => mod[a.module].block === 'N').length, nmax: x.max_nights,
      we: new Set(L.filter((a) => isWe(a.day)).map((a) => weKey(a.day))).size, wemax: x.max_weekends, todos: x.mode === 'todos', cap: cap(c),
      dbl: (() => { const byDay = {}; L.forEach((a) => (byDay[a.day] = (byDay[a.day] || '') + mod[a.module].block));
        const v = Object.values(byDay); return { mt: v.filter((b) => b.includes('M') && b.includes('T')).length, tn: v.filter((b) => b.includes('T') && b.includes('N')).length }; })(),
      pmt: !!x.prefer_mt, ptn: !!x.prefer_tn }; });
  const vac = asg.filter((a) => !a.doctor).sort((a, b) => (a.day + mod[a.module].sort).localeCompare(b.day + mod[b.module].sort));
  const vacH = vac.reduce((t, a) => t + mod[a.module].hours, 0);
  const R = Object.fromEntries(rows.map((r) => [r.c, r]));
  const over = rows.filter((r) => r.mx != null && r.h > r.mx).length, reach = rows.filter((r) => r.mn != null && r.h >= r.mn).length;
  const sen = {}; asg.forEach((a) => { if (a.doctor && dk[a.doctor] && dk[a.doctor].is_senior) sen[a.day + mod[a.module].block] = 1; });
  const miss = (d, b) => !sen[d + b], noSenN = days.filter((d) => miss(d, 'N')).length;
  const need = days.reduce((t) => t + S.mods.reduce((u, m) => u + m.hours, 0), 0);
  const sMin = rows.reduce((t, r) => t + (r.mn || 0), 0), sMax = rows.reduce((t, r) => t + (r.mx || 0), 0), top = Math.max(need, sMin, sMax) || 1;
  const fmtH = (n) => n.toLocaleString('es-ES', { useGrouping: 'always' }) + ' h';
  const bar = (label, v, color) => [h('span', {}, label), h('div', { class: 'ebar' }, h('i', { style: `width:${v / top * 100}%;background:${color}` })), h('b', {}, fmtH(v))];
  // Preferencias que conviene revisar
  const sig = (c) => { const x = pf[c]; return JSON.stringify([x.full_availability, x.mode, x.hours_min, x.hours_max, x.max_nights, x.max_weekends, x.accept_2nights, x.accept_mt, x.accept_tn, x.max_continuous, x.accept_tm,
    avail.filter((a) => a.doctor === c).map((a) => a.day + a.module + a.available).sort()]); };
  const seen = {}, checks = [];
  codes.forEach((c) => { const k = sig(c); if (seen[k]) checks.push(`Las preferencias de ${nm(c)} son idénticas a las de ${nm(seen[k])}. Confirmar que son las suyas.`); else seen[k] = c; });
  const short = rows.filter((r) => r.mn && r.cap < r.mn);
  if (short.length) checks.push(`${short.map((r) => nm(r.c)).join(', ')}: con los días que ofrecieron no llegan a su mínimo. Avisarles por si quieren ofrecer más.`);
  codes.forEach((c) => { const x = pf[c]; if (x.full_availability || x.max_weekends == null) return;
    const w = new Set(avail.filter((a) => a.doctor === c && a.available && isWe(a.day)).map((a) => weKey(a.day))).size;
    if (w > x.max_weekends) checks.push(`${nm(c)} marcó días en ${w} fines de semana con un máximo de ${x.max_weekends}.`); });
  // Criterio cuando no hay horas para todos
  const prio = p.priority || 'equidad';
  const recalc = async (val) => {
    must(await sb.from('periods').update({ priority: val }).eq('id', p.id));
    await requestProposals(p.id);
    S.periods = must(await sb.from('periods').select('*').order('start_date'));
    viewRevision(); };
  let choice = prio;
  const radio = (val, title, txt) => h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'prio', value: val, checked: prio === val, onchange: () => { choice = val; go.disabled = choice === prio; go.textContent = choice === prio ? 'Es el criterio actual' : 'Recalcular las dos propuestas'; } }),
    h('span', {}, h('b', {}, title), ' · ' + txt));
  const go = h('button', { class: 'btn', type: 'button', disabled: true, onclick: () => recalc(choice) }, 'Es el criterio actual');
  const pctCls = (r) => r.mn == null ? '' : r.h >= r.mn ? 'ok' : r.cap < r.mn ? 'own' : '';
  const note = (r) => PRIO.has(r.c) ? (r.mx != null && r.h >= r.mx ? 'Preferente: llega a su máximo' : r.cap < (r.mx ?? r.mn ?? 0) ? `Preferente: su oferta no llega (≈${r.cap} h)` : 'Preferente: no llega a su máximo') : r.mn == null ? 'Sin mínimo' : r.h >= r.mn ? 'Llega a su mínimo' : r.cap < r.mn ? `Su oferta no llega (≈${r.cap} h)` : 'Recorte repartido';
  const SC = Math.max(200, ...rows.map((r) => Math.max(r.h, r.mx || 0)));
  return [
    h('div', { class: 'kpis' },
      h('div', { class: 'kpi' }, h('span', {}, 'Módulos cubiertos'), h('b', {}, `${asg.length - vac.length} / ${asg.length}`)),
      h('div', { class: 'kpi' + (vac.length ? ' red' : '') }, h('span', {}, 'Horas sin cubrir'), h('b', {}, `${vacH} h · ${vac.length}`)),
      h('div', { class: 'kpi' + (over ? ' red' : '') }, h('span', {}, 'Por encima de su máximo'), h('b', {}, String(over))),
      h('div', { class: 'kpi' }, h('span', {}, 'Llegan a su mínimo'), h('b', {}, `${reach} / ${rows.length}`)),
      h('div', { class: 'kpi' + (noSenN ? ' org' : '') }, h('span', {}, 'Noches sin sénior'), h('b', {}, `${noSenN} / ${days.length}`))),
    h('div', { class: 'card ecap' },
      h('div', {}, h('h2', {}, sMin > need ? 'Las horas mínimas que piden superan las horas del periodo' : 'Horas del periodo frente a lo que piden'),
        h('p', { class: 'note' }, sMin > need ? `Aunque se cubra todo, faltan al menos ${fmtH(sMin - need)} para que todos lleguen a su mínimo. ${prio === 'equidad' ? 'El motor reparte ese recorte entre todos.' : 'El motor da prioridad a «Quiero todos los que marco».'} Quien ofreció pocos días queda por debajo por su propia oferta.` : 'Hay horas suficientes para que todos lleguen a su mínimo.')),
      h('div', { class: 'ebars' }, bar('Horas a cubrir', need, 'var(--navy)'), bar('Suma de mínimos', sMin, '#B35C00'), bar('Suma de máximos', sMax, '#8FA3B0'))),
    h('div', { class: 'evgrid' },
      h('div', { class: 'card flush' },
        h('div', { class: 'row between ehead' }, h('h2', {}, 'Horas por profesional'),
          h('div', { class: 'elegend' }, h('span', {}, h('i', { class: 'band' }), 'Entre su mínimo y su máximo'), h('span', {}, h('i', { class: 'tick' }), 'Su mínimo'), h('span', {}, h('i', { class: 'fill' }), 'Horas propuestas'))),
        h('div', { class: 'scroll' }, h('table', { class: 'evt' },
          h('thead', {}, h('tr', {}, ['Profesional', 'Horas', `Sobre 0–${SC} h`, 'Del mínimo', 'Noches', 'Fines sem.', 'Observación'].map((t, i) => h('th', { scope: 'col', class: [1, 3, 4, 5].includes(i) ? 'num' : '' }, t)))),
          h('tbody', {}, rows.map((r) => h('tr', {},
            h('th', { scope: 'row' }, h('div', {}, nm(r.c)), h('div', { class: 'note' }, (PRIO.has(r.c) ? 'preferente · ' : '') + (dk[r.c].is_senior ? 'sénior · ' : '') + (r.todos ? 'quiere todos' : 'le vale cualquiera')),
              r.pmt || r.ptn ? h('div', { class: 'note' }, 'prefiere doblar: ' + [r.pmt ? `M+T ${r.dbl.mt} días` : null, r.ptn ? `T+N ${r.dbl.tn} días` : null].filter(Boolean).join(' · ')) : null),
            h('td', { class: 'num' }, h('b', {}, r.h + ' h'), h('div', { class: 'note' }, `${r.mn ?? '—'}–${r.mx ?? '—'} h`)),
            h('td', {}, h('div', { class: 'hbar' },
              r.mn != null ? h('i', { class: 'band', style: `left:${r.mn / SC * 100}%;width:${(Math.min(r.mx ?? SC, SC) - r.mn) / SC * 100}%` }) : null,
              h('i', { class: 'fill', style: `width:${Math.min(r.h, SC) / SC * 100}%` }),
              r.mn != null ? h('i', { class: 'tick', style: `left:calc(${r.mn / SC * 100}% - 1px)` }) : null)),
            h('td', { class: 'num pct ' + pctCls(r) }, r.mn ? Math.round(100 * r.h / r.mn) + ' %' : '—'),
            h('td', { class: 'num' }, r.nmax === 0 ? '—' : `${r.n} / ${r.nmax ?? '—'}`),
            h('td', { class: 'num' }, `${r.we} / ${r.wemax ?? '—'}`),
            h('td', { class: 'pct ' + pctCls(r) }, note(r)))))))),
      h('div', {},
        h('div', { class: 'card' }, h('h2', {}, `Módulos sin cubrir · ${vac.length}`),
          vac.length ? vac.map((a) => { const who = codes.filter((c) => can(c, a.day, a.module)), full = who.filter((c) => R[c].wemax != null && R[c].we >= R[c].wemax);
            return h('div', { class: 'gap' }, h('span', { class: 'gmod' }, a.module),
              h('div', {}, h('b', {}, `${DOWL[D(a.day).getDay()]} ${D(a.day).getDate()} de ${MES[D(a.day).getMonth()]}`), h('div', { class: 'note' }, !who.length ? 'Nadie lo ofrece.'
                : isWe(a.day) && full.length === who.length ? `${who.length} lo ofrecen; todos han usado ya sus fines de semana.`
                : `${who.length} lo ofrecen; ninguno puede sin romper sus límites o los descansos.`))); }) : h('p', { class: 'note' }, 'Todo cubierto.'),
          vac.length && vac.every((a) => isWe(a.day)) ? h('p', { class: 'note' }, 'Todos caen en fin de semana: preguntar quién acepta un fin de semana más es lo que más cobertura añade.') : null),
        h('div', { class: 'card' }, h('h2', {}, 'Sénior en cada bloque'),
          h('div', { class: 'sgrid', style: `--n:${days.length}` }, [['Mañana', 'M'], ['Tarde', 'T'], ['Noche', 'N']].map(([t, b]) => [h('span', { class: 'note' }, t),
            h('div', { class: 'scells' }, days.map((d) => h('i', { class: miss(d, b) ? 'no' : '', title: `${fmt(d)} · ${t}: ${miss(d, b) ? 'sin sénior' : 'con sénior'}` })))]),
            h('span', {}), h('div', { class: 'scells marks' }, days.map((d) => h('span', {}, D(d).getDay() === 1 || d === days[0] ? String(D(d).getDate()) : '')))),
          h('div', { class: 'elegend' }, h('span', {}, h('i', { class: 'sen' }), 'Con sénior'), h('span', {}, h('i', { class: 'nosen' }), 'Sin sénior'))),
        h('div', { class: 'card' }, h('h2', {}, `Preferencias que revisar · ${checks.length}`), checks.length ? h('ul', { class: 'checks' }, checks.map((t) => h('li', {}, t))) : h('p', { class: 'note' }, 'Nada que revisar.')),
        h('div', { class: 'card decide' }, h('h2', {}, 'Cuando no hay horas para todos, ¿qué va primero?'),
          radio('equidad', 'Repartir el recorte', 'nadie queda muy lejos de su mínimo'),
          radio('todos', 'Respetar «Quiero todos los que marco»', 'quien lo pidió recibe lo que marcó; otros bajan más de su mínimo'),
          p.status === 'publicado' ? h('p', { class: 'note' }, 'La programación de este periodo ya está confirmada.') : go)))];
}

const APP_URL = location.origin + location.pathname;
const inviteMail = (to, bcc) => 'mailto:' + (to || '') + '?' + (bcc ? 'bcc=' + encodeURIComponent(bcc) + '&' : '') + 'subject=' + encodeURIComponent('App para comunicar tu disponibilidad a RGV Salud') + '&body=' + encodeURIComponent(
`Hola:

Para facilitar la organización de los módulos de urgencias, hemos preparado una app en la que puedes indicarnos la disponibilidad que quieras ofrecer cada mes. Sustituye al Word y a los correos que usábamos hasta ahora.

Cómo entrar:
1. Abre ${APP_URL}
2. Escribe este mismo correo, en el que recibes este mensaje.
3. Te llegará un enlace de acceso. Ábrelo en el mismo navegador. No necesitas contraseña.

En la app marcas los módulos que te interesan y los máximos de horas, noches y fines de semana que quieres ofrecer. Solo te propondremos módulos entre los que hayas marcado, y podrás aceptarlos o comunicarnos una incidencia. Para preparar la programación con el hospital, nos ayuda recibir tu disponibilidad antes del día 24 de cada mes.

Cualquier duda, responde a este correo.

Un saludo,
RGV Salud`);

const adminMail = (to) => 'mailto:' + to + '?subject=' + encodeURIComponent('Acceso de coordinación a la app de RGV Salud') + '&body=' + encodeURIComponent(
`Hola:

Te hemos dado acceso como coordinación de RGV a la app de módulos de urgencias. Desde ella puedes ver la disponibilidad recibida, preparar y confirmar la programación y gestionar los accesos de los profesionales.

Cómo entrar:
1. Abre ${APP_URL}
2. Escribe este mismo correo.
3. Te llegará un código de acceso. Escríbelo en la app. No necesitas contraseña.

Te recomendamos activar la verificación en dos pasos en este buzón de correo: quien acceda a él podría entrar en la app.

Un saludo,
RGV Salud`);

async function viewMedicos() {
  const docs = must(await sb.from('doctors').select('*').order('code'));
  // Estado de acceso: lo da la función "accesos", que solo responde a la coordinación de RGV
  const fx = async (body) => { const { data, error } = await sb.functions.invoke('accesos', { body }); if (error) { let m = 'No se pudo completar la operación'; try { m = (await error.context.json()).error || m; } catch (e) {} throw new Error(m); } return data; };
  let acc = {}; let accErr = null;
  try { (await fx({ action: 'list' })).forEach((r) => (acc[r.code] = r)); } catch (e) { accErr = e.message; }
  const save = async (d, patch) => { must(await sb.from('doctors').update(patch).eq('code', d.code)); toast('Guardado'); if ('email' in patch && acc[d.code]?.access) toast('Correo cambiado: vuelve a dar acceso con el correo nuevo'); viewMedicos(); };
  const grant = async (d, invite = true) => { try { await fx({ action: 'grant', code: d.code }); toast('Acceso dado a ' + d.code); if (invite) location.href = inviteMail(d.email); viewMedicos(); } catch (e) { toast(e.message); } };
  const revoke = (d) => confirmDlg(`¿Quitar el acceso a ${d.code}?`, 'No podrá entrar en la app hasta que vuelvas a darle acceso. Sus datos se conservan.', 'Quitar acceso', async () => {
    try { await fx({ action: 'revoke', code: d.code }); toast('Acceso quitado a ' + d.code); viewMedicos(); } catch (e) { toast(e.message); } });
  const pendientes = docs.filter((d) => d.email && d.active !== false && acc[d.code] && !acc[d.code].access);
  const addDoc = async () => {
    const n = Math.max(0, ...docs.map((d) => +d.code.slice(1) || 0)) + 1, code = 'P' + String(n).padStart(2, '0');
    must(await sb.from('doctors').insert({ code, display_name: code, is_senior: false, active: true })); toast('Añadido ' + code + ': escribe su correo y dale acceso'); viewMedicos();
  };
  const when = (t) => t ? 'Último acceso: ' + new Date(t).toLocaleDateString('es-ES') : 'Aún no ha entrado';
  showIf('medicos', 
    h('div', { class: 'row between' }, h('div', {}, h('h1', {}, 'Profesionales colaboradores'),
      h('p', { class: 'sub' }, 'Solo pueden entrar en la app los profesionales a los que des acceso.')),
      h('div', { class: 'row' }, h('button', { class: 'btn sec', type: 'button', onclick: addDoc }, 'Añadir profesional'),
        pendientes.length ? h('button', { class: 'btn', type: 'button', onclick: async () => {
          for (const d of pendientes) { try { await fx({ action: 'grant', code: d.code }); } catch (e) { toast(d.code + ': ' + e.message); } }
          location.href = inviteMail('', pendientes.map((d) => d.email).join(',')); viewMedicos(); } }, `Dar acceso e invitar a ${pendientes.length}`) : null)),
    ...(accErr ? [h('div', { class: 'card' }, h('span', { class: 'badge err' }, 'No se pudo consultar el estado de los accesos: ' + accErr))] : []),
    h('div', { class: 'card scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Código', 'Nombre', 'Correo', 'Sénior', 'Activo', 'Acceso a la app', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, docs.map((d) => { const a = acc[d.code];
        return h('tr', {}, h('td', {}, h('b', {}, d.code)),
          h('td', {}, h('input', { value: d.display_name, 'aria-label': 'Nombre de ' + d.code, onchange: (e) => save(d, { display_name: e.target.value }) })),
          h('td', {}, h('input', { type: 'email', value: d.email || '', 'aria-label': 'Correo de ' + d.code, onchange: (e) => save(d, { email: e.target.value.trim().toLowerCase() || null }) })),
          h('td', {}, h('input', { type: 'checkbox', checked: d.is_senior, 'aria-label': 'Sénior ' + d.code, onchange: (e) => save(d, { is_senior: e.target.checked }) })),
          h('td', {}, h('input', { type: 'checkbox', checked: d.active !== false, 'aria-label': 'Activo ' + d.code, onchange: (e) => save(d, { active: e.target.checked }) })),
          h('td', {}, !d.email ? h('span', { class: 'note' }, 'Sin correo') : !a ? h('span', { class: 'note' }, '—')
            : h('div', {}, h('span', { class: 'badge ' + (a.access ? 'ok' : '') }, a.access ? 'Con acceso' : 'Sin acceso'), a.access ? h('div', { class: 'note' }, when(a.last_sign_in)) : null,
                a.mfa ? h('div', { class: 'note' }, 'Verificación en 2 pasos · ', h('button', { class: 'link dark', type: 'button', onclick: () => resetMfa(d.email) }, 'restablecer')) : null)),
          h('td', {}, !d.email || !a ? null : a.access
            ? h('div', { class: 'row' }, h('a', { href: inviteMail(d.email), 'aria-label': 'Reenviar invitación a ' + d.code }, 'Reenviar invitación'), h('button', { class: 'link dark', type: 'button', onclick: () => revoke(d) }, 'Quitar acceso'))
            : h('button', { class: 'btn small', type: 'button', disabled: d.active === false, onclick: () => grant(d) }, 'Dar acceso e invitar'))); })))),
    adminsCard(fx),
    h('p', { class: 'note' }, '"Dar acceso" crea su cuenta y abre la invitación como borrador en tu programa de correo: revisa que se ha enviado, porque la app no la manda sola. Quien no tenga acceso no recibe código aunque escriba su correo en la app.'));
}

// Coordinación RGV: quién es administrador, dar y quitar el permiso
function adminsCard(fx) {
  const box = h('div', { class: 'card' }, h('h2', {}, 'Coordinación RGV (administradores)'), h('p', { class: 'note' }, 'Cargando…'));
  (async () => {
    let list = [];
    try { list = await fx({ action: 'admins' }); } catch (e) { box.replaceChildren(h('h2', {}, 'Coordinación RGV (administradores)'), h('span', { class: 'badge err' }, e.message)); return; }
    const em = h('input', { id: 'newadm', type: 'email', placeholder: 'correo@rgvsalud.es', autocomplete: 'off' });
    const add = async () => {
      const v = em.value.trim().toLowerCase(); if (!v) return em.focus();
      confirmDlg(`¿Dar permiso de administrador a ${v}?`, 'Podrá ver la disponibilidad de todos los profesionales, confirmar la programación y dar o quitar accesos.', 'Dar permiso', async () => {
        try { await fx({ action: 'admin_add', email: v }); toast('Permiso dado a ' + v + '. Envía el borrador de invitación que se abre en tu correo.'); location.href = adminMail(v); viewMedicos(); } catch (e) { toast(e.message); } });
    };
    const rm = (a) => confirmDlg(`¿Quitar el permiso de administrador a ${a.email}?`, 'Dejará de ver los datos de coordinación. Si no es también profesional, ya no podrá entrar en la app.', 'Quitar permiso', async () => {
      try { await fx({ action: 'admin_remove', email: a.email }); toast('Permiso quitado a ' + a.email); viewMedicos(); } catch (e) { toast(e.message); } });
    box.replaceChildren(h('h2', {}, 'Coordinación RGV (administradores)'),
      h('p', { class: 'note' }, 'Ven los datos de todos los profesionales y gestionan la programación y los accesos. Da este permiso solo a quien lo necesite.'),
      h('table', {}, h('tbody', {}, list.map((a) => h('tr', {}, h('td', {}, h('b', {}, a.email), a.me ? h('span', { class: 'note' }, ' (tú)') : null),
        h('td', { class: 'note' }, a.last_sign_in ? 'Último acceso: ' + new Date(a.last_sign_in).toLocaleDateString('es-ES') : 'Aún no ha entrado'),
        h('td', {}, h('span', { class: 'badge ' + (a.mfa ? 'ok' : 'warn') }, a.mfa ? '2 pasos activada' : '2 pasos pendiente'),
          a.mfa && !a.me ? [' · ', h('button', { class: 'link dark', type: 'button', onclick: () => resetMfa(a.email) }, 'restablecer')] : null),
        h('td', {}, a.me ? null : h('div', { class: 'row' }, h('a', { href: adminMail(a.email) }, 'Reenviar invitación'), h('button', { class: 'link dark', type: 'button', onclick: () => rm(a) }, 'Quitar permiso'))))))),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('label', { for: 'newadm', class: 'note' }, 'Añadir administrador'), em,
        h('button', { class: 'btn small', type: 'button', onclick: add }, 'Dar permiso e invitar')));
  })();
  return box;
}

function resetMfa(email) {
  confirmDlg(`¿Restablecer la verificación en dos pasos de ${email}?`, 'Úsalo si ha perdido el móvil. La próxima vez que entre tendrá que configurarla de nuevo (obligatorio si es de la coordinación).', 'Restablecer', async () => {
    try { const { error } = await sb.functions.invoke('accesos', { body: { action: 'mfa_reset', email } }); if (error) throw error; toast('Verificación restablecida'); viewMedicos(); } catch (e) { toast('No se pudo restablecer'); } });
}

function confirmDlg(title, text, okLabel, onOk) {
  const dlg = document.querySelector('dialog') || document.body.appendChild(document.createElement('dialog'));
  dlg.replaceChildren(h('h2', {}, title), h('p', { class: 'note' }, text),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => { dlg.close(); onOk(); } }, okLabel), h('button', { class: 'btn sec', type: 'button', onclick: () => dlg.close() }, 'Cancelar')));
  dlg.showModal();
}

boot();
