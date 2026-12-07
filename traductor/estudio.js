'use strict';
// estudio.js (Claude, 6-dic-2026) - «Usar palabras del estudio de esta semana».
// Rubén: la opción va en la página de traducción; hay que «tener en alguna parte todas las palabras y frases y expresiones claves» del
// estudio; y el comentario lo escribe siempre el hermano en español («deben pensar por ellos mismos»): Gemini solo lo pasa a gujarati.
// Para eso Gemini recibe el párrafo y su pregunta en los dos idiomas, y las palabras clave del estudio.
//
// Datos: DATA_DIR/estudios.json (lo arma scripts\estudios.py desde el corpus alineado; texto de las publicaciones: solo en el volumen).
//   { estudios: [{ f, semana, desde, hasta, parrafos: [{ n, q: {es, gu}, es, gu }], cambios? }] }
//   «cambios» ({ quitar, poner }) es lo que Rubén ya corrigió antes de subir el archivo; vale mientras no haya cambios hechos en la página.
// DATA_DIR/estudios_cambios.json: lo que Rubén corrige en la lista de palabras de un estudio ({ "<f>": { quitar: [es], poner: [{es, gu}], notas: { "<español sin tildes>": "tip" } } }).
// Las notas (7-dic-2026) son los tips de Rubén sobre una palabra («También en algunos contextos significa “deseo”»): se ven junto a la
// palabra en la pestaña Léxico y le llegan a Gemini cuando esa palabra está en el comentario.
// La lista de palabras se calcula aquí, con el léxico de ese momento y las oraciones del estudio que ya están en la memoria (pares con f).
const T = require('./traductor.js').nuevo;

// «Hoy» en Panamá (UTC-5, sin cambio de hora): la semana del estudio va de lunes a domingo.
const hoy = () => process.env.TRADUCTOR_HOY || new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const deLaSemana = (estudios, dia) => (estudios || []).find(e => e.desde && e.hasta && e.desde <= dia && dia <= e.hasta) || null;

// Palabras que no dicen nada del estudio aunque se repitan.
const SOSAS = new Set('lee mira tambien mas ahora siempre tres dia dias dijo ante hoy aqui solo cada vez veces parte forma manera que como cual cuales cuando donde quien tanta tantas tantos algun alguna algunos algunas despues antes'.split(' '));
const ngramas = (ws, n) => { const o = []; for (let i = 0; i + n <= ws.length; i++) o.push([i, ws.slice(i, i + n)]); return o; };
// Palabras gujaratis de función: una expresión no empieza ni termina con una de ellas («કઈ રીતે આભાર», «સોશિયલ મીડિયા પર»).
const FUNCION = new Set(('કઈ કયા કયાં કયું કયો કેમ શું શા કોણ ક્યારે ક્યાં કેવી કેવા કેવું કેવો કેટલા કેટલી રીતે આપણે આપણા આપણી આપણું આપણો આપણને તે તેઓ તેમ તેમના તેમની તેમને તેના તેની એ આ એવા એવાં એવી એવું એવો ' +
  'અને કે પણ તો જો માટે પર પરથી થી ને માં સાથે વિશે જ ન નથી નહિ હોય છે છીએ હતા હતી હતું હતો દ્વારા તરફ સુધી પછી પહેલાં જેમ જે જેને જેઓ કોઈ દરેક બધા બધી બધું ઘણા ઘણી ઘણું વધારે ખૂબ હવે ત્યારે જ્યારે સામે સામ').split(' '));

// La lista de un estudio. Es una propuesta que Rubén corrige en la pestaña Léxico; por eso prefiere quedarse corta a traer parejas falsas.
//  - Palabras: en cada oración alineada del estudio se enlaza cada palabra española con su gujarati, primero lo validado del léxico,
//    luego lo no validado y al final lo que solo sugiere el corpus. Una palabra gujarati se enlaza una sola vez por oración: así
//    «conducta» no se queda con ધિક્કારવું en «Jehová odia esa conducta». Lo no validado tiene que repetirse y ser lo habitual en el estudio.
//  - Expresiones: un grupo de 2 a 4 palabras españolas que se repite, con el grupo gujarati que casi siempre lo acompaña y es raro
//    fuera («espíritu del mundo → દુનિયાનું વલણ»). No valen los trozos con verbo conjugado (… છે) ni dos expresiones para el mismo gujarati.
function calcular(estudio, D, I) {
  const an = D.an, S = (D.corpus || []).filter(p => p.f === estudio.f), lista = new Map(), enEstudio = new Map();
  const libros = new Set(), VAC = T.vacias;
  for (const l of D.lexico.libros_biblicos || []) for (const w of T.llave(l.es).split(' ')) if (w && !/^\d+$/.test(w)) libros.add(w);
  // lo que sale de la cuenta se muestra en su forma natural (ver «natural» en traductor.js); lo validado, como está en el léxico
  const deDiccionario = gu => T.natural(gu, I.cor, an), sinCaso = frase => T.sinCaso(frase, I.cor);
  const fea = k => libros.has(k) || /\d/.test(k) || SOSAS.has(k) || VAC.has(k);
  const sumar = (k, es, gu, origen, fam) => {
    const x = lista.get(k) || { es, ops: new Map() }, o = x.ops.get(fam) || { gu, n: 0, origen };
    o.n++; if (String(gu).endsWith('ું')) o.gu = gu; x.ops.set(fam, o); lista.set(k, x);
  };
  for (const p of S) {
    const Tg = T.mirar(p.gu, an), ws = T.llave(p.es).split(' ').filter(Boolean), cands = [], conLexico = new Array(ws.length).fill(false), claves = new Set();
    for (const h of T.hallar(p.es, I)) {
      if (fea(h.k)) continue;
      for (const e of h.entradas) {
        if (e.tipo !== 'palabra' && e.tipo !== 'frase_adverbial') continue;
        if (!T.usa(e.gu, Tg, an)) continue;
        // lo no validado: ni formas conjugadas («odia → ધિક્કારે») ni nombres propios con ભાઈ o બહેન pegado
        if (e.estado !== 'validado' && ((!/(ar|er|ir)(se)?$/.test(h.k) && !h.k.includes(' ') && (T.tieneInfinitivo(h.k, I.cor) || /(remos|ieron|aron|amos|emos|imos|aban|ando|iendo)$/.test(h.k))) || /.(ભાઈ|બહેન)$/.test(String(e.gu).trim()) || FUNCION.has(String(e.gu).trim()))) continue;
        const n = I.est ? (I.est.nEs.get(h.k) || 0) : 0, ok = I.est ? (I.est.nOk.get(h.k + '|' + e.id) || 0) : 0, val = e.estado === 'validado';
        cands.push({ k: h.k, es: h.es, gu: (!val && !/\s/.test(String(e.gu).trim())) ? deDiccionario(String(e.gu).trim()) : e.gu, fams: T.palabrasGu(e.gu).map(w => T.familia(w, an)), pos: h.pos, peso: (val ? 20 : 10) + (n ? ok / n : 0), origen: val ? 'léxico' : 'corpus' });
        h.pos.forEach(j => { conLexico[j] = true; }); claves.add(h.k);
      }
    }
    ws.forEach((w, j) => {
      if (conLexico[j] || w.length < 5 || fea(w)) return;
      if (T.tieneInfinitivo(w, I.cor) || /(remos|ieron|aron|amos|emos|imos|aban|ando|iendo)$/.test(w)) return;                    // los verbos, solo los del léxico: el que arma la cuenta no es de fiar
      const q = T.equivalente(w, I.cor, I, an), k = I.cor.singular(w);
      if (!q || q.familia[0] !== 'N' || q.gu.length < 3 || q.n < 6 || q.ok / q.n < 0.5 || !Tg.fams.has(q.familia)) return;
      if (/.(ભાઈ|બહેન)$/.test(q.gu) || FUNCION.has(q.gu)) return;
      cands.push({ k, es: k, gu: deDiccionario(q.gu), fams: [q.familia], pos: [j], peso: q.ok / q.n, origen: 'corpus' }); claves.add(k);
    });
    for (const k of claves) enEstudio.set(k, (enEstudio.get(k) || 0) + 1);
    const posTomada = new Set(), famTomada = new Set();
    for (const c of cands.sort((a, b) => b.peso - a.peso)) {
      if (c.pos.some(j => posTomada.has(j)) || c.fams.some(f => famTomada.has(f))) continue;
      c.pos.forEach(j => posTomada.add(j)); c.fams.forEach(f => famTomada.add(f));
      sumar(c.k, c.es, c.gu, c.origen, c.fams.join(' '));
    }
  }
  const palabras = [];
  for (const [k, x] of lista) {
    const o = [...x.ops.values()].sort((a, b) => b.n - a.n)[0];
    if (o.origen !== 'léxico' && (o.n < 2 || o.n < (enEstudio.get(k) || 0) * 0.5)) continue;
    palabras.push({ k, es: x.es, gu: o.gu, n: o.n, origen: o.origen });
  }
  // Expresiones: grupos de nombres y adjetivos («redes sociales», «peligros de internet»), sin «que» ni verbos.
  const cuenta = new Map(), UNION = new Set('de del la el los las a en'.split(' '));
  S.forEach((p, i) => {
    const ws = T.llave(p.es).split(' ').filter(Boolean), vistos = new Set();
    for (const n of [2, 3, 4]) for (const [, g] of ngramas(ws, n)) {
      if (fea(g[0]) || fea(g[g.length - 1]) || g.some(w => /\d/.test(w) || libros.has(w) || (!UNION.has(w) && (VAC.has(w) || SOSAS.has(w) || T.tieneInfinitivo(w, I.cor))))) continue;
      const k = g.join(' '); if (vistos.has(k)) continue; vistos.add(k);
      if (!cuenta.has(k)) cuenta.set(k, []); cuenta.get(k).push(i);
    }
  });
  if (!I.dfGrupos) {                                                // en cuántas oraciones de todo el corpus sale cada grupo gujarati
    I.dfGrupos = new Map();
    for (const p of D.corpus || []) {
      const fs = T.palabrasGu(p.gu).map(w => T.familia(w, an)), v = new Set();
      for (const n of [2, 3]) for (const [, g] of ngramas(fs, n)) v.add(g.join(' '));
      for (const k of v) I.dfGrupos.set(k, (I.dfGrupos.get(k) || 0) + 1);
    }
  }
  // los grupos gujaratis de cada oración del estudio (sin verbos: son grupos de nombres) y en cuántas oraciones sale cada uno
  const gruposDe = new Map(), enS = new Map();
  S.forEach((p, i) => {
    const crudas = T.palabrasGu(p.gu), fs = crudas.map(w => T.familia(w, an)), v = new Map();
    for (const n of [2, 3]) for (const [j, g] of ngramas(fs, n)) { if (g.some(f => f[0] === 'V') || FUNCION.has(crudas[j]) || FUNCION.has(crudas[j + n - 1])) continue; const kk = g.join(' '); if (!v.has(kk)) v.set(kk, crudas.slice(j, j + n).join(' ')); }
    gruposDe.set(i, v); for (const kk of v.keys()) enS.set(kk, (enS.get(kk) || 0) + 1);
  });
  const total = (D.corpus || []).length || 1, expresiones = [];
  for (const [k, idxs] of cuenta) {
    if (idxs.length < 3) continue;
    const c = new Map(), formas = new Map();
    for (const i of idxs) for (const [kk, f] of gruposDe.get(i)) { c.set(kk, (c.get(kk) || 0) + 1); const m = formas.get(kk) || new Map(); m.set(f, (m.get(f) || 0) + 1); formas.set(kk, m); }
    const buenos = [], contenido = k.split(' ').filter(w => !UNION.has(w)).length;
    for (const [g, n] of c) {
      const cob = n / idxs.length, fuerza = cob / ((I.dfGrupos.get(g) || 1) / total);
      // casi siempre juntos, en los dos sentidos: el grupo gujarati acompaña a la expresión y casi no sale sin ella en el estudio
      if (n < 3 || cob < 0.7 || fuerza < 30 || n / (enS.get(g) || n) < 0.6) continue;
      buenos.push({ g, n, lejos: Math.abs(g.split(' ').length - contenido) });
    }
    if (!buenos.length) continue;
    // de los que casi empatan, el que tiene tantas palabras como la expresión española («redes sociales» → dos palabras)
    const tope = Math.max(...buenos.map(b => b.n)), mejor = buenos.filter(b => b.n >= Math.max(3, tope * 0.8)).sort((a, b) => a.lejos - b.lejos || b.n - a.n)[0];
    const forma = [...formas.get(mejor.g)].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
    expresiones.push({ es: k, gu: sinCaso(forma), g: mejor.g, n: idxs.length, idxs, origen: 'estudio' });
  }
  // un mismo gujarati para dos expresiones, o una dentro de otra: queda la que más se repite y, si empatan, la más larga
  expresiones.sort((a, b) => b.n - a.n || b.es.length - a.es.length);
  const dados = new Set(), exp = [];
  for (const x of expresiones) { if (dados.has(x.g) || exp.some(y => y.es.includes(x.es) || x.es.includes(y.es))) continue; dados.add(x.g); exp.push(x); }
  // una palabra sin validar que en el estudio casi solo sale dentro de una expresión («redes», de «redes sociales») sobra: va la expresión
  const dentro = k => { let n = 0; for (const x of exp) if ((' ' + x.es + ' ').includes(' ' + k + ' ')) n = Math.max(n, x.n); return n; };
  const sueltas = palabras.filter(x => x.origen === 'léxico' || !(dentro(x.k) >= (enEstudio.get(x.k) || 0) * 0.8));
  // la palabra española como se escribe (con tildes): la llave no las tiene; se busca en todo el corpus la forma más usada
  if (!I.escritas) {
    const m = new Map();
    for (const p of D.corpus || []) for (const w of String(p.es).toLowerCase().split(/[^a-z0-9ñáéíóúü]+/)) if (w) { const k = T.llave(w), c = m.get(k) || new Map(); c.set(w, (c.get(w) || 0) + 1); m.set(k, c); }
    I.escritas = new Map([...m].map(([k, c]) => [k, [...c].sort((a, b) => b[1] - a[1])[0][0]]));
  }
  const bonita = es => String(es).split(' ').map(w => I.escritas.get(T.llave(w)) || w).join(' ');
  return exp.concat(sueltas.sort((a, b) => b.n - a.n)).map(x => ({ es: (x.origen === 'léxico' ? String(x.es) : bonita(x.es)).replace(/[…. ]+$/, ''), gu: x.gu, n: x.n, origen: x.origen })).slice(0, 60);
}
// La lista con lo que Rubén quitó o puso.
const cambiosDe = (estudio, cambios) => (cambios || {})[estudio.f] || estudio.cambios || {};
function lista(estudio, D, cambios) {
  const I = T.preparar(D), c = cambiosDe(estudio, cambios), quitar = new Set((c.quitar || []).map(T.llave)), puestos = new Set((c.poner || []).map(x => T.llave(x.es)));
  if (!estudio._lista || estudio._idx !== I) { estudio._lista = calcular(estudio, D, I); estudio._idx = I; }
  const notas = c.notas || {}, conNota = x => { const n = notas[T.llave(x.es)]; return n ? Object.assign({}, x, { nota: String(n) }) : x; };
  return (c.poner || []).map(x => ({ es: x.es, gu: x.gu, n: 0, origen: 'Rubén' }))
    .concat(estudio._lista.filter(x => !quitar.has(T.llave(x.es)) && !puestos.has(T.llave(x.es)))).map(conNota);
}
// El párrafo que más se parece a un texto (cuando el hermano no dice de cuál es su comentario).
function parecido(estudio, texto) {
  const raices = s => new Set(T.llave(s).split(' ').filter(w => w.length > 3).map(T.talloVerbo));
  const t = raices(texto); let mejor = null;
  for (const p of estudio.parrafos || []) { const r = raices(p.es + ' ' + ((p.q && p.q.es) || '')); let n = 0; for (const w of t) if (r.has(w)) n++; if (!mejor || n > mejor.n) mejor = { p, n }; }
  return mejor && mejor.n >= 4 && mejor.n >= t.size * 0.3 ? mejor.p : null;
}
// Lo que el traductor necesita de un estudio para un texto: el párrafo (el pedido, o el más parecido) y las palabras de la lista.
function contexto(estudio, D, cambios, texto, n) {
  const num = Number(n) > 0 ? Math.floor(Number(n)) : 0;
  let parrafo = num ? (estudio.parrafos || []).find(p => p.n === num) || null : null, elegido = !!parrafo;
  if (!parrafo) parrafo = parecido(estudio, texto);
  return { f: estudio.f, semana: estudio.semana, parrafo, elegido, terminos: lista(estudio, D, cambios) };
}
module.exports = { hoy, deLaSemana, lista, contexto, calcular, cambiosDe };
