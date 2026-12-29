"""Motor de reparto de módulos de urgencias (demo RGV).

Busca en Supabase las ejecuciones pedidas por RGV (runs.status = 'solicitado'),
genera el cuadrante con OR-Tools CP-SAT a partir de las preferencias estructuradas
y guarda asignaciones, vacantes y peticiones pendientes de aprobar.

Variables de entorno: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MOTOR_SECONDS (opcional).
"""
import os, sys, json, datetime as dt, urllib.request, urllib.parse
from ortools.sat.python import cp_model

if not os.environ.get('SUPABASE_URL') or not os.environ.get('SUPABASE_SERVICE_ROLE_KEY'):
    print('Faltan los secretos SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY: el motor no se ejecuta.')
    sys.exit(0)
URL = os.environ['SUPABASE_URL'].rstrip('/') + '/rest/v1/'
KEY = os.environ['SUPABASE_SERVICE_ROLE_KEY']
SECONDS = float(os.environ.get('MOTOR_SECONDS', '90'))
H = {'apikey': KEY, 'Content-Type': 'application/json'}
if KEY.startswith('eyJ'):  # clave service_role antigua (JWT); las nuevas sb_secret_ van solo en apikey
    H['Authorization'] = 'Bearer ' + KEY


def api(method, path, body=None, prefer=None):
    req = urllib.request.Request(URL + path, method=method, headers=dict(H, **({'Prefer': prefer} if prefer else {})),
                                 data=json.dumps(body).encode() if body is not None else None)
    with urllib.request.urlopen(req, timeout=60) as r:
        txt = r.read().decode()
        return json.loads(txt) if txt else None


PAGE = 1000  # la API de la base de datos devuelve como mucho 1000 filas por petición: se lee por páginas


def get(table, **q):
    # Siempre por páginas y en orden fijo: sin esto, una tabla grande (la disponibilidad de un mes) llegaría cortada
    q = dict(q, select=q.get('select', '*'))
    q.setdefault('order', ORDER.get(table, 'id'))
    out = []
    while True:
        page = api('GET', table + '?' + urllib.parse.urlencode(dict(q, limit=PAGE, offset=len(out)))) or []
        out += page
        if len(page) < PAGE:
            return out


ORDER = {'modules': 'sort', 'doctors': 'code', 'prefs': 'doctor', 'availability': 'doctor,day,module', 'period_priority': 'doctor', 'periods': 'id', 'runs': 'id'}


PAIRS_OK = {('M1', 'T1'), ('M2', 'T2A'), ('M2', 'T2B'), ('M3', 'T2A'), ('M3', 'T2B'), ('M4', 'T2C')}


def solve(run):
    period = get('periods', id='eq.%d' % run['period_id'])[0]
    mods = {m['code']: m for m in get('modules', order='sort')}
    M = [c for c in mods if mods[c]['block'] == 'M']; T = [c for c in mods if mods[c]['block'] == 'T']; N = [c for c in mods if mods[c]['block'] == 'N']
    pairs = set(PAIRS_OK) | {(t, n) for t in T for n in N}
    doctors = {d['code']: d for d in get('doctors', active='eq.true')}
    prefs = {p['doctor']: p for p in get('prefs', period_id='eq.%d' % period['id'])}
    avail = {}
    for a in get('availability', period_id='eq.%d' % period['id']):
        avail[(a['doctor'], a['day'], a['module'])] = a['available']
    d0, d1 = dt.date.fromisoformat(period['start_date']), dt.date.fromisoformat(period['end_date'])
    days = [d0 + dt.timedelta(i) for i in range((d1 - d0).days + 1)]
    DOCS = [c for c in doctors if c in prefs]
    # Preferentes del periodo (los marca RGV): se les dan primero las horas que pidieron, hasta su máximo
    PRIO = {r['doctor'] for r in get('period_priority', period_id='eq.%d' % period['id'])}

    def allowed(c, d, k):
        v = avail.get((c, d.isoformat(), k))
        if v is not None:
            return v
        return bool(prefs[c]['full_availability'])

    m = cp_model.CpModel(); x = {}
    for c in DOCS:
        for d in days:
            for k in mods:
                if allowed(c, d, k):
                    x[c, d, k] = m.NewBoolVar('')
    X = lambda c, d, k: x.get((c, d, k), 0)
    blk = lambda c, d, b: sum(X(c, d, k) for k in mods if mods[k]['block'] == b)
    pen = []; vac = {}
    for d in days:
        for k in mods:
            s = sum(X(c, d, k) for c in DOCS); m.Add(s <= 1); vac[d, k] = 1 - s
            pen.append((100 * mods[k]['hours'], 1 - s))
    nn_vars = []
    for c in DOCS:
        p = prefs[c]
        for i, d in enumerate(days):
            ks = [k for k in mods if (c, d, k) in x]
            m.Add(sum(x[c, d, k] for k in ks) <= 2)
            for a_i, a in enumerate(ks):
                for b in ks[a_i + 1:]:
                    ok = (a, b) in pairs or (b, a) in pairs
                    if ok and mods[a]['block'] == 'M' and not p['accept_mt']: ok = False
                    if ok and mods[a]['block'] == 'T' and mods[b]['block'] == 'N' and not p['accept_tn']: ok = False
                    if ok:
                        span = max(mods[a]['start_hour'] + mods[a]['hours'], mods[b]['start_hour'] + mods[b]['hours']) - min(mods[a]['start_hour'], mods[b]['start_hour'])
                        if span > min(17, p['max_continuous']): ok = False
                    if not ok:
                        m.Add(x[c, d, a] + x[c, d, b] <= 1)
            if i + 1 < len(days):
                nx = days[i + 1]
                for k in M + T:
                    m.Add(blk(c, d, 'N') + X(c, nx, k) <= 1)
                tn = m.NewBoolVar(''); m.Add(tn >= blk(c, d, 'T') + blk(c, d, 'N') - 1); m.Add(tn + blk(c, nx, 'N') <= 1)
                nn = m.NewBoolVar(''); m.Add(nn >= blk(c, d, 'N') + blk(c, nx, 'N') - 1); m.Add(nn <= blk(c, d, 'N')); m.Add(nn <= blk(c, nx, 'N'))
                if not p['accept_2nights']:
                    m.Add(nn == 0)
                pen.append((300, nn)); nn_vars.append((c, d, nn))
                if not p['accept_tm']:
                    m.Add(blk(c, d, 'T') - blk(c, d, 'N') + X(c, nx, 'M1') + X(c, nx, 'M2') <= 1)
                if i + 2 < len(days):
                    m.Add(blk(c, d, 'N') + blk(c, nx, 'N') + blk(c, days[i + 2], 'N') <= 2)
        # Doblajes que el profesional prefiere: cada día con mañana + tarde (o tarde + noche) resta coste.
        # Pesa menos que cubrir un módulo (500+) o que las horas de los preferentes: decide cómo se reparten sus horas, no cuántas.
        for want, b1, b2 in ((p.get('prefer_mt'), 'M', 'T'), (p.get('prefer_tn'), 'T', 'N')):
            if want:
                for d in days:
                    if any((c, d, k) in x for k in mods if mods[k]['block'] == b1) and any((c, d, k) in x for k in mods if mods[k]['block'] == b2):
                        dbl = m.NewBoolVar(''); m.Add(dbl <= blk(c, d, b1)); m.Add(dbl <= blk(c, d, b2)); pen.append((-80, dbl))
        if p['max_nights'] is not None:
            m.Add(sum(blk(c, d, 'N') for d in days) <= p['max_nights'])
        # Las horas cuentan en el mes del periodo; los días que se alargan al mes siguiente van al siguiente
        h = sum(mods[k]['hours'] * X(c, d, k) for d in days if d.month == d0.month for k in mods)
        if p['hours_max'] is not None:
            if run['scenario'] == 'sin_exceso':
                m.Add(h <= p['hours_max'])
            else:
                ex = m.NewIntVar(0, 400, ''); m.Add(ex >= h - p['hours_max']); pen.append((60, ex))
                ex2 = m.NewIntVar(0, 400, ''); m.Add(ex2 >= h - p['hours_max'] - 20); pen.append((150, ex2))
        if p['hours_min'] is not None:
            sh = m.NewIntVar(0, 400, ''); m.Add(sh >= p['hours_min'] - h); pen.append((40, sh))
            # Equidad: si no hay horas para todos, quedarse muy lejos del mínimo cuesta cada vez más,
            # así el recorte se reparte entre todos en lugar de caer sobre unos pocos
            for frac, w in (((0.10, 40), (0.25, 80), (0.40, 160)) if period.get('priority', 'equidad') == 'equidad' else ()):
                e = m.NewIntVar(0, 400, ''); m.Add(e >= p['hours_min'] - h - int(p['hours_min'] * frac)); pen.append((w, e))
        if c in PRIO:
            # Cada hora que le falte hasta su máximo (o su mínimo, si no puso máximo) pesa más que cualquier
            # recorte de otro profesional (como mucho 320 por hora), así el motor les da sus horas primero
            objetivo = p['hours_max'] if p['hours_max'] is not None else p['hours_min']
            if objetivo:
                falta = m.NewIntVar(0, 400, ''); m.Add(falta >= objetivo - h); pen.append((500, falta))
        if p['mode'] == 'todos':
            for d in days:
                for k in mods:
                    if avail.get((c, d.isoformat(), k)):
                        pen.append((400, 1 - X(c, d, k)))
        if p['max_weekends'] is not None:
            we = []
            for d in days:
                if d.weekday() == 5:
                    a = m.NewBoolVar(''); m.AddMaxEquality(a, [X(c, d, k) for k in mods] + [X(c, d + dt.timedelta(1), k) for k in mods] or [0]); we.append(a)
            if we:  # límite que ha puesto el profesional: no se supera nunca (antes era solo una penalización)
                m.Add(sum(we) <= p['max_weekends'])
    for d in days:
        for b, w in (('M', 400), ('T', 400), ('N', 60)):
            s = m.NewBoolVar(''); m.Add(s <= sum(blk(c, d, b) for c in DOCS if doctors[c]['is_senior'])); pen.append((w, 1 - s))
    m.Minimize(sum(w * e for w, e in pen))
    sv = cp_model.CpSolver(); sv.parameters.max_time_in_seconds = SECONDS; sv.parameters.num_workers = 2
    st = sv.Solve(m)
    if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        raise RuntimeError('Sin solución: ' + sv.StatusName(st))
    asg = {(d, k): c for (c, d, k), v in x.items() if sv.Value(v)}
    rows = []
    for d in days:
        refs = set()
        for order in (['M2', 'M1', 'M3', 'M4'], ['T2A', 'T1', 'T2B', 'T2C']):
            for k in order:
                c = asg.get((d, k))
                if c and doctors[c]['is_senior']:
                    refs.add(k); break
        for k in mods:
            rows.append({'run_id': run['id'], 'day': d.isoformat(), 'module': k, 'doctor': asg.get((d, k)), 'senior_ref': k in refs})
    approvals = [{'run_id': run['id'], 'doctor': c, 'kind': '2 noches seguidas', 'detail': '%s y %s' % (d.strftime('%d/%m'), (d + dt.timedelta(1)).strftime('%d/%m'))}
                 for c, d, v in nn_vars if sv.Value(v)]
    hours = {c: 0 for c in DOCS}
    for (d, k), c in asg.items():
        if d.month == d0.month:
            hours[c] += mods[k]['hours']
    over = sum(max(0, hours[c] - prefs[c]['hours_max']) for c in DOCS if prefs[c]['hours_max'] is not None)
    vacant = [(d, k) for d in days for k in mods if (d, k) not in asg]
    summary = {'covered': len(asg), 'total': len(days) * len(mods), 'vacant_hours': sum(mods[k]['hours'] for _, k in vacant),
               'over_hours': over, 'violations': 0, 'doctors_with_prefs': len(DOCS), 'priority_doctors': len(PRIO & set(DOCS))}
    # Las horas por profesional NO van en el resumen: los profesionales pueden leer el resumen de una programación confirmada
    return rows, approvals, summary


def main():
    pending = get('runs', status='eq.solicitado', order='requested_at')
    if not pending:
        print('Nada pendiente'); return
    for run in pending:
        api('PATCH', 'runs?id=eq.%d' % run['id'], {'status': 'en_curso'})
        try:
            rows, approvals, summary = solve(run)
            api('DELETE', 'assignments?run_id=eq.%d' % run['id']); api('DELETE', 'approvals?run_id=eq.%d' % run['id'])
            for i in range(0, len(rows), 500):
                api('POST', 'assignments', rows[i:i + 500], prefer='return=minimal')
            if approvals:
                api('POST', 'approvals', approvals, prefer='return=minimal')
            api('PATCH', 'runs?id=eq.%d' % run['id'], {'status': 'ok', 'summary': summary, 'finished_at': dt.datetime.utcnow().isoformat() + 'Z'})
            print('Run', run['id'], 'ok', {k: v for k, v in summary.items() if k != 'hours'})
        except Exception as e:
            api('PATCH', 'runs?id=eq.%d' % run['id'], {'status': 'error', 'error': str(e)[:500]})
            print('Run', run['id'], 'error', type(e).__name__, file=sys.stderr)  # detalle solo en la base de datos: los logs de Actions son públicos


if __name__ == '__main__':
    main()
