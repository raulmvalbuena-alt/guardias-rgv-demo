// Matriz de programación de RGV: limpia la plantilla de RGV y la rellena editando su XML
// (conserva formatos, filtros y fórmulas). Usa fflate (vendor/fflate-0.8.2.js).
(function () {
const { unzipSync, zipSync, strFromU8, strToU8 } = window.fflate;

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const TYPE = { M1: [0, 0], M2: [1, 0], M3: [2, 0], M4: [3, 0], T1: [4, 0], T2A: [5, 0], T2B: [5, 1], T2C: [5, 2], N1: [6, 0], N2: [6, 1] };
const LABEL = ['Mañana 1', 'Mañana 2', 'Mañana 3', 'Mañana 4', 'Tarde 1', 'Tarde 2', 'Noche'];
const COLS = 'GHIJKLM';
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ymd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const serial = (dt) => Math.round((dt.getTime() - Date.UTC(1899, 11, 30)) / 86400000);
const addD = (dt, n) => new Date(dt.getTime() + n * 86400000);
const wd = (dt) => (dt.getUTCDay() + 6) % 7;   // lunes = 0

function fillMatrix(template, { year, month, assignments, festivosEspeciales = [] }) {
  const files = unzipSync(template);
  let sh = strFromU8(files['xl/worksheets/sheet1.xml']);
  const ss = [...strFromU8(files['xl/sharedStrings.xml']).matchAll(/<si>(.*?)<\/si>/gs)].map((m) => m[1].replace(/<[^>]+>/g, ''));
  // Etiqueta de la columna C de cada fila
  const label = {};
  for (const m of sh.matchAll(/<c r="C(\d+)"[^>]*t="s"[^>]*><v>(\d+)<\/v><\/c>/g)) label[+m[1]] = ss[+m[2]];
  const heads = Object.keys(label).map(Number).filter((r) => label[r] === 'MODULOS').sort((a, b) => a - b);
  const cellRe = (ref) => new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>(.*?)</c>)`);
  const attrs = (ref) => { const m = sh.match(cellRe(ref)); if (!m) throw new Error('No existe la celda ' + ref); return m[1].replace(/\s*t="[^"]*"/, ''); };
  const put = (ref, xml) => { sh = sh.replace(cellRe(ref), xml); };
  const putText = (ref, t) => put(ref, `<c r="${ref}"${attrs(ref)} t="inlineStr"><is><t>${esc(t)}</t></is></c>`);
  const putCached = (ref, v) => { const m = sh.match(cellRe(ref)); if (!m) return; const inner = (m[2] || '').replace(/<v>.*?<\/v>/, '') + `<v>${v}</v>`; put(ref, `<c r="${ref}"${m[1].replace(/\s*t="[^"]*"/, '')}>${inner}</c>`); };

  const first = new Date(Date.UTC(year, month - 1, 1)), last = new Date(Date.UTC(year, month, 0)), monday0 = addD(first, -wd(first));
  const esp = new Set(festivosEspeciales), filled = {}, problems = [];
  for (const a of assignments) {
    if (!a.name || !TYPE[a.module]) continue;
    const d = ymd(a.day); if (d < first || d > last) continue;     // otro mes: va en su propia matriz
    const wk = Math.floor((d - monday0) / (7 * 86400000)), h = heads[wk];
    const [t, slot] = TYPE[a.module], v = esp.has(a.day) ? 2 : wd(d) >= 5 ? 1 : 0;
    const row = h + 1 + t * 15 + v * 5 + slot, exp = LABEL[t] + ['', ' - Festivo', ' - Festivo Especial'][v];
    if (label[row] !== exp) { problems.push(`${a.day} ${a.module}: fila ${row} es «${label[row]}»`); continue; }
    const ref = COLS[wd(d)] + row;
    if (filled[ref]) { problems.push(`${a.day} ${a.module}: casilla ocupada`); continue; }
    putText(ref, a.name); filled[ref] = 1;
  }
  // Mes y año de la cabecera, y valores guardados para que se vean bien aunque el programa no recalcule
  putCached('L6', year); putText('M6', MESES[month - 1]);
  putCached('K5', serial(first)); putCached('K6', wd(first));
  const rowHidden = {};
  heads.forEach((h, i) => {
    const mon = addD(monday0, 7 * i), out = mon > last;
    [...COLS].forEach((c, k) => putCached(c + h, serial(addD(mon, k))));
    rowHidden[h] = out; let tot = 0;
    for (let r = h + 1; r <= h + 120 && label[r] !== undefined; r++) {
      const n = [...COLS].filter((c) => filled[c + r]).length; tot += n;
      putCached('B' + r, n); putCached('Q' + r, n);
      rowHidden[r] = out || n === 0;                                   // filtro «FILTRAR VACIAS»
    }
    putCached('Q' + h, tot);
  });
  sh = sh.replace(/<row r="(\d+)"([^>]*)>/g, (m, r, at) => {
    if (!(r in rowHidden)) return m;
    at = at.replace(/\s*hidden="[^"]*"/, '');
    return `<row r="${r}"${at}${rowHidden[r] ? ' hidden="1"' : ''}>`;
  });
  files['xl/worksheets/sheet1.xml'] = strToU8(sh);
  return { xlsx: zipSync(files, { level: 6 }), filled: Object.keys(filled).length, problems };
}

// Plantilla que sube RGV: se quitan las fórmulas que tiran del libro externo de turnos (se queda el valor),
// el vínculo externo y la cadena de cálculo, y se pide a Excel que recalcule al abrir.
function cleanTemplate(bytes) {
  const files = unzipSync(bytes);
  if (!files['xl/worksheets/sheet1.xml'] || !files['xl/sharedStrings.xml']) throw new Error('El archivo no parece la matriz de programación de RGV.');
  let sh = strFromU8(files['xl/worksheets/sheet1.xml']);
  if (!/MODULOS/.test(strFromU8(files['xl/sharedStrings.xml'])) || !/<c r="G12"/.test(sh)) throw new Error('El archivo no parece la matriz de programación de RGV.');
  sh = sh.replace(/<f>[^<]*\[\d+\][^<]*<\/f>/g, '');
  files['xl/worksheets/sheet1.xml'] = strToU8(sh);
  let wb = strFromU8(files['xl/workbook.xml']).replace(/<externalReferences>[\s\S]*?<\/externalReferences>/, '');
  wb = wb.replace(/<calcPr([^>]*?)\/>/, (m, a) => `<calcPr${a.replace(/\s*fullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"/>`);
  files['xl/workbook.xml'] = strToU8(wb);
  files['xl/_rels/workbook.xml.rels'] = strToU8(strFromU8(files['xl/_rels/workbook.xml.rels']).replace(/<Relationship [^>]*(externalLink|calcChain)[^>]*\/>/g, ''));
  files['[Content_Types].xml'] = strToU8(strFromU8(files['[Content_Types].xml']).replace(/<Override [^>]*(externalLink|calcChain)[^>]*\/>/g, ''));
  for (const k of Object.keys(files)) if (k.startsWith('xl/externalLinks/') || k === 'xl/calcChain.xml') delete files[k];
  return zipSync(files, { level: 6 });
}

window.RGVMatriz = { fillMatrix, cleanTemplate };
})();
