'use strict';
// traductor.js (Claude, 30-nov-2026) - Traductor ES -> GU con Gemini, guiado por el lexico, la memoria y el estilo aprendido.
// Devuelve la traduccion, las notas de Gemini (por que eligio cada cosa), los terminos usados, los ejemplos y la revision.
//
// 6-dic-2026 (Rubén: «el traductor no está usando nuestro léxico»). Modo «nuevo»:
//  1. El léxico tiene dos usos. Para LEER dice qué significa una palabra gujarati; para TRADUCIR hace falta saber qué palabra
//     usamos nosotros para una palabra española. Las palabras validadas del estudio (forzar: false) ya no se quedan fuera:
//     entran como «vocabulario de la congregación» cuando las publicaciones del corpus las confirman para esa palabra española
//     (reunión → સભા), y se descartan cuando el corpus dice otra cosa (Dios → દેવ).
//  2. El español se reconoce con sus formas: plurales, femeninos de adjetivos y verbos conjugados («predicamos» → predicar).
//  3. Gemini entrega la traducción en estructura (oración por oración, con la palabra gujarati que usó para cada término) y
//     el programa la compara con el léxico; si usó otra palabra, le pide corregir solo eso y avisa lo que quedó distinto.
// El modo «anterior» (el de antes del 6-dic) sigue aquí para comparar los dos en línea; se quita después de la prueba.
const norm = s => String(s || '').toLowerCase().replace(/[¿?¡!.,;:«»"“”()]/g, ' ').replace(/\s+/g, ' ').trim();
const PRIO = { regla: 6, gramatica: 2, palabra: 4, posposicion: 3, conector: 3, frase_adverbial: 3 };

// ====================== Modo anterior (hasta el 6-dic-2026) ======================
function indiceEs(lexico) {
  const m = new Map();
  for (const e of lexico.entradas || []) {
    // las posposiciones y la gramatica basica no se fuerzan: Gemini ya las sabe, y «como», «de», «para» darian ruido
    if (e.estado === 'rechazado' || e.tipo === 'frase' || e.tipo === 'posposicion' || e.tipo === 'gramatica' || !e.es || !e.gu) continue;
    if (e.tipo === 'palabra' && e.estado !== 'validado' && e.conf !== 'alta') continue;
    // forzar: false (4-dic-2026): palabras del estudio de los libros y del habla; el analizador las muestra, el traductor no las impone
    if (e.forzar === false) continue;
    for (const v of String(e.es).split(/[,;/]| o /)) { const k = norm(v); if (k.length >= 3) { if (!m.has(k)) m.set(k, []); m.get(k).push(e); } }
  }
  return m;
}
function terminos(texto, idx) {
  const t = ' ' + norm(texto) + ' ', vistos = new Set(), out = [];
  for (const [k, es] of idx) {
    const hit = t.includes(' ' + k + ' ') || (!k.includes(' ') && (t.includes(' ' + k + 's ') || t.includes(' ' + k + 'es ')));
    if (!hit) continue;
    for (const e of es) if (!vistos.has(e.id)) { vistos.add(e.id); out.push({ es: k, gu: e.gu, tipo: e.tipo, estado: e.estado }); }
  }
  return out.sort((a, b) => (b.estado === 'validado') - (a.estado === 'validado') || (PRIO[b.tipo] || 0) - (PRIO[a.tipo] || 0)).slice(0, 40);
}
function cabecera(lexico) {
  const reglas = (lexico.reglas || []).filter(r => r.gravedad !== 'nota').map(r => `- Nunca escribas ${r.mal}: usa ${r.bien.join(' o ')}. ${r.motivo}`).join('\n');
  const libros = (lexico.libros_biblicos || []).filter(l => !/\.$/.test(l.es)).slice(0, 40).map(l => `${l.es} → ${l.gu.find(g => !/\.$/.test(g)) || l.gu[0]}`).join(' · ');
  return [
    'Eres traductor del español al gujarati para una congregación de testigos de Jehová. Traduce como lo hacen las publicaciones en gujarati (La Atalaya y jw.org): gujarati natural, claro y respetuoso.',
    '', 'REGLAS OBLIGATORIAS:', reglas,
    '- Citas bíblicas: el nombre del libro como en la Biblia en gujarati, números con cifras gujaratis y la cita después del punto. Libros: ' + libros,
    '- Solo escritura gujarati: nada de letras latinas.',
    '- Para Jehová y Jesús usa el pronombre de respeto (તેમણે, તેમને, તેમના).'
  ];
}
const ESTILO = [
  '', 'ESTILO (aprendido de 15 estudios de La Atalaya y 5 libros en los dos idiomas):',
  '- Parte las oraciones largas en dos o tres: el gujarati tiene 16 % más oraciones que el español.',
  '- Una pregunta retórica del español puede decirse como afirmación.',
  '- Muchas veces el gujarati omite conectores como «además» o «de hecho»; ponlos solo si hacen falta.',
  '- Cuando el español presenta una cita bíblica, el gujarati suele nombrar la fuente: «બાઇબલમાં જણાવ્યું છે કે…».'
];
const textoEjemplos = ejemplos => ejemplos.length ? '\nEJEMPLOS REALES (español → gujarati de las publicaciones):\n' + ejemplos.map((e, i) => `${i + 1}. ES: ${e.es}\n   GU: ${e.gu}`).join('\n') : '';
function armarPrompt(texto, lexico, terms, ejemplos) {
  const val = terms.filter(t => t.estado === 'validado'), sug = terms.filter(t => t.estado !== 'validado');
  return cabecera(lexico).concat([
    val.length ? '- Usa exactamente estos términos validados: ' + val.map(t => `${t.es} → ${t.gu}`).join(' · ') : ''
  ], ESTILO, [
    sug.length ? '\nTÉRMINOS SUGERIDOS (del corpus, sin validar; úsalos si encajan): ' + sug.map(t => `${t.es} → ${t.gu}`).join(' · ') : '',
    textoEjemplos(ejemplos),
    '', 'TEXTO A TRADUCIR:', texto, '',
    'Devuelve SOLO un objeto JSON: {"traduccion": "el texto en gujarati", "notas": [{"es": "parte del español", "gu": "cómo la tradujiste", "por_que": "explicación breve en español"}]}',
    'Las notas explican de 2 a 5 decisiones importantes: términos, cambios de estructura o de estilo.'
  ]).filter(x => x !== '').join('\n');
}

// ====================== Modo nuevo (6-dic-2026) ======================
// ---------- El español, con sus formas ----------
const sinTilde = s => s.normalize('NFD').replace(/[\u0301\u0308]/g, '').normalize('NFC');
const llave = s => sinTilde(String(s || '').toLowerCase()).replace(/[^a-zñ0-9]+/g, ' ').trim();
// Palabras que no se buscan como verbo conjugado («para» no es «parar», «como» no es «comer»).
const NO_VERBO = new Set(('como para sobre entre nada cada una uno unos unas esta este esto estos estas esa ese eso esos esas pero porque cuando donde mientras ' +
  'tambien aunque desde hasta hacia contra segun sino era eran fue fueron sea sean hay han hemos mas muy mucho mucha muchos muchas poco poca pocos pocas todo toda todos todas ' +
  'otro otra otros otras mismo misma tanto tanta tan vez veces cosa cosas casa casas vino vida vidas modo solo sola cuenta parte partes ante bajo tras durante mediante algo alguien ' +
  'nadie ningun ninguna cual cuales quien quienes ellos ellas nosotros ustedes usted ella').split(' '));
const SUF_VERBO = ('ariamos eriamos iriamos ieramos iesemos abamos aremos eremos iremos asemos aramos ieron arian erian irian aria eria iria aran eran iran aban aron amos emos imos ando iendo yendo ' +
  'ados adas idos idas iera iese aste iste ara era ira are ere ire aba ada ado ida ido ian ias ase ar er ir an en as es ia io a e o').split(' ');
// Tallo de un verbo español (sin tildes): quita la terminación y empareja los cambios más comunes de la raíz (ie → e, ue → o, qu → c, gu → g).
function talloVerbo(w) {
  w = w.replace(/(ar|er|ir|ando|iendo)(se|me|te|nos|le|les|lo|la|los|las)$/, '$1');
  for (const s of SUF_VERBO) if (w.length - s.length >= 3 && w.endsWith(s)) { w = w.slice(0, -s.length); break; }
  return w.replace(/ie/g, 'e').replace(/ue/g, 'o').replace(/qu$/, 'c').replace(/gu$/, 'g');
}
const INF_GU = 'વું';
// Índice del léxico para traducir: por la palabra española exacta, por sus formas (plural, femenino) y por el tallo del verbo.
function indice(lexico) {
  const exacto = new Map(), forma = new Map(), verbo = new Map(), ver = new Map(), sueltas = new Set();
  const poner = (m, k, v) => { let l = m.get(k); if (!l) m.set(k, l = []); if (!l.includes(v)) l.push(v); };
  for (const e of lexico.entradas || []) {
    if (e.estado !== 'rechazado' && e.gu && !/\s/.test(String(e.gu).trim())) sueltas.add(limpia(String(e.gu).trim()));
    if (e.estado === 'rechazado' || e.tipo === 'frase' || e.tipo === 'posposicion' || e.tipo === 'gramatica' || !e.es || !e.gu) continue;
    if (e.tipo === 'palabra' && e.estado !== 'validado' && e.conf !== 'alta') continue;
    for (const v of String(e.es).replace(/\([^)]*\)/g, ' ').split(/[,;/]| o /)) {
      if (/[=\u0A80-\u0AFF]/.test(v)) continue;                    // «પગલે ચાલવું = seguir los pasos»: eso es una nota, no una palabra española
      const k = llave(v);
      if (k.length < 3) continue;
      poner(exacto, k, e); if (!ver.has(k)) ver.set(k, v.trim().toLowerCase());
      if (k.includes(' ')) continue;
      for (const f of [k + 's', k + 'es'].concat(k.endsWith('z') ? [k.slice(0, -1) + 'ces'] : [])) poner(forma, f, k);
      // adjetivo variable (en el léxico va en neutro, -ું): bueno → buena, buenos, buenas
      if (k.endsWith('o') && String(e.gu).endsWith('ું') && !String(e.gu).endsWith(INF_GU)) for (const f of ['a', 'os', 'as']) poner(forma, k.slice(0, -1) + f, k);
      // verbo: predicar → predicamos, predicó, predicando…
      const m = k.match(/^(.{2,})(ar|er|ir)(se)?$/);
      if (m && String(e.gu).endsWith(INF_GU)) {
        const t = talloVerbo(m[1] + m[2]);
        if (t.length >= 3) { poner(verbo, t, k); const i = t.lastIndexOf('e'); if (m[2] === 'ir' && i >= 0) poner(verbo, t.slice(0, i) + 'i' + t.slice(i + 1), k); }
      }
    }
  }
  return { exacto, forma, verbo, ver, sueltas, est: null, cor: null };
}
// Qué palabras del léxico aparecen en un texto español. Cada hallazgo: la clave, cómo se encontró y sus entradas.
function hallar(texto, I) {
  const ws = llave(texto).split(' ').filter(Boolean), usado = new Array(ws.length).fill(false), out = new Map();
  const dar = (k, via, i, n) => { const h = out.get(k) || { k, es: I.ver.get(k) || k, via, entradas: I.exacto.get(k) || [], pos: [] }; for (let j = i; j < i + n; j++) h.pos.push(j); out.set(k, h); };
  for (let n = 4; n >= 2; n--) for (let i = 0; i + n <= ws.length; i++) {
    if (usado.slice(i, i + n).some(Boolean)) continue;
    const k = ws.slice(i, i + n).join(' ');
    if (I.exacto.has(k)) { dar(k, 'exacto', i, n); for (let j = i; j < i + n; j++) usado[j] = true; }
  }
  ws.forEach((w, i) => {
    if (usado[i]) return;
    if (I.exacto.has(w)) return dar(w, 'exacto', i, 1);
    if (I.forma.has(w)) return I.forma.get(w).forEach(k => dar(k, 'forma', i, 1));
    if (w.length >= 4 && !NO_VERBO.has(w)) { const ks = I.verbo.get(talloVerbo(w)); if (ks) ks.forEach(k => dar(k, ks.length > 1 ? 'verbo?' : 'verbo', i, 1)); }
  });
  return [...out.values()];
}
// ---------- El gujarati, por familias (ખોટું, ખોટા y ખોટાં son la misma palabra; કર્યું es de કરવું) ----------
const GW = /[\u0A80-\u0AFF\u200C\u200D]+/g, limpia = w => w.replace(/[\u200C\u200D]/g, '');
const palabrasGu = s => (String(s || '').match(GW) || []).map(limpia).filter(Boolean);
function familia(w, an) {
  const v = an && an.verbo(w);
  if (v) return 'V' + v.lema.slice(0, -INF_GU.length);
  if (w.endsWith(INF_GU) && w.length > INF_GU.length + 1) return 'V' + w.slice(0, -INF_GU.length);
  const b = an ? an.base(w) : w, m = b.match(/(ાં|ું|ો|ી|ા|ે)$/);
  return 'N' + (m && b.length - m[0].length >= 2 ? b.slice(0, -m[0].length) : b);
}
// ¿Un texto gujarati usa la palabra de esta entrada (en cualquiera de sus formas)?
function mirar(gu, an) { const ws = palabrasGu(gu); return { gu: String(gu || ''), ws, fams: new Set(ws.map(w => familia(w, an))) }; }
function usa(entradaGu, T, an) {
  const ws = palabrasGu(entradaGu);
  if (!ws.length) return false;
  if (ws.length > 1) return T.gu.includes(String(entradaGu).trim()) || ws.every(w => T.fams.has(familia(w, an)));
  const f = familia(ws[0], an);
  if (T.fams.has(f)) return true;
  const raiz = f.slice(1);
  return f[0] === 'V' && raiz.length >= 3 && T.ws.some(w => w.startsWith(raiz));
}
// ---------- Lo que dicen las publicaciones: en cuántas oraciones del corpus con esa palabra española aparece esa palabra gujarati ----------
function estadisticas(I, corpus, an) {
  const nEs = new Map(), nOk = new Map();
  for (const p of corpus || []) {
    const hs = hallar(p.es, I);
    if (!hs.length) continue;
    const T = mirar(p.gu, an);
    for (const h of hs) {
      nEs.set(h.k, (nEs.get(h.k) || 0) + 1);
      for (const e of h.entradas) if (usa(e.gu, T, an)) { const c = h.k + '|' + e.id; nOk.set(c, (nOk.get(c) || 0) + 1); }
    }
  }
  return { nEs, nOk };
}
// ---------- Lo que no está en el léxico: cómo lo dicen las publicaciones ----------
// Para una palabra española frecuente en el corpus, la palabra gujarati que casi siempre la acompaña y casi nunca aparece sin ella
// (reunión → સભા, tierra → પૃથ્વી, perdonar → માફ). Es una pista para Gemini, nunca una obligación: sale de una cuenta, no de Rubén.
const VACIAS = new Set(('el la los las un una unos unas de del al a en y o u e que con por para se le les lo me te nos su sus es son fue ser esta estan han ha no ya muy mas pero como cuando si este estos estas ' +
  'ese esa eso esto sobre entre hasta nuestro nuestra nuestros nuestras mi mis tu tus el ella ellos ellas yo usted ustedes nosotros hay sin tambien porque aunque donde quien cual asi cada todo toda todos todas ' +
  'otro otra otros otras mucho mucha muchos muchas tan tanto algo era eran sea sean fueron estaba estaban estamos estoy estar haber he has hemos habia tiene tienen tener hace hacer puede pueden poder dice decir ' +
  'ni desde hacia').split(' '));
function indiceCorpus(corpus, an) {
  const vocab = new Set(), P = [], df = new Map(), porForma = new Map(), porTallo = new Map();
  for (const p of corpus || []) {
    const ws = [...new Set(llave(p.es).split(' ').filter(w => w.length > 2 && !VACIAS.has(w)))], fams = new Map();
    for (const w of palabrasGu(p.gu)) { if (/^[\u0AE6-\u0AEF]+$/.test(w)) continue; const f = familia(w, an); if (!fams.has(f)) fams.set(f, w); }
    for (const f of fams.keys()) df.set(f, (df.get(f) || 0) + 1);
    for (const w of ws) vocab.add(w);
    P.push({ ws, fams });
  }
  const singular = w => (w.endsWith('es') && vocab.has(w.slice(0, -2))) ? w.slice(0, -2) : ((w.endsWith('s') && vocab.has(w.slice(0, -1))) ? w.slice(0, -1) : w);
  const meter = (m, k, i) => { let s = m.get(k); if (!s) m.set(k, s = new Set()); s.add(i); };
  P.forEach((p, i) => { for (const w of p.ws) { meter(porForma, singular(w), i); meter(porTallo, talloVerbo(w), i); } });
  return { P, df, porForma, porTallo, singular, vocab };
}
const EQ_PARES = 5, EQ_COB = 0.45, EQ_FUERZA = 10, EQ_COB_BAJA = 0.35, EQ_FUERZA_ALTA = 20;
function equivalente(w, C, I, an) {
  if (!C || w.length < 4 || VACIAS.has(w)) return null;
  const propias = C.porForma.get(C.singular(w));
  let S = propias, via = 'forma';
  if (!S || S.size < EQ_PARES) {
    // forma conjugada: vale si el infinitivo existe en el corpus (anima → animar); «nueve» no es de «nuevar»
    const crudo = (() => { let x = w.replace(/(ar|er|ir|ando|iendo)(se|me|te|nos|le|les|lo|la|los|las)$/, '$1'); for (const s of SUF_VERBO) if (x.length - s.length >= 3 && x.endsWith(s)) return x.slice(0, -s.length); return x; })();
    const hayInf = [crudo, crudo.replace(/ie/g, 'e').replace(/ue/g, 'o'), crudo.replace(/i([^aeiou]*)$/, 'e$1')].some(t => ['ar', 'er', 'ir'].some(f => C.vocab.has(t + f) || C.vocab.has(t + f + 'se')));
    const S2 = hayInf ? C.porTallo.get(talloVerbo(w)) : null;
    if (S2 && S2.size >= EQ_PARES) { S = S2; via = 'tallo'; } else return null;
  }
  const c = new Map(), formas = new Map();
  for (const i of S) for (const [f, forma] of C.P[i].fams) { c.set(f, (c.get(f) || 0) + 1); const k = f + '|' + forma; formas.set(k, (formas.get(k) || 0) + 1); }
  const n = S.size; let mejor = null;
  for (const [f, k] of c) {
    const cob = k / n, fuerza = cob / (C.df.get(f) / C.P.length);
    if (k < (via === 'tallo' ? 4 : 3) || !((cob >= EQ_COB && fuerza >= EQ_FUERZA) || (cob >= EQ_COB_BAJA && fuerza >= EQ_FUERZA_ALTA && k >= 5))) continue;
    // si la palabra tal cual aparece en el corpus, sus propias oraciones tienen que usar esa palabra gujarati (sábado no es «saber»)
    if (via === 'tallo' && propias && propias.size >= 2 && ![...propias].some(i => C.P[i].fams.has(f))) continue;
    const punt = cob * Math.log(fuerza);
    if (!mejor || punt > mejor.punt) mejor = { f, k, n, punt };
  }
  if (!mejor) return null;
  let forma = '', veces = 0;
  for (const [k, v] of formas) if (k.startsWith(mejor.f + '|') && v > veces) { veces = v; forma = k.slice(mejor.f.length + 1); }
  const b = an ? an.base(forma) : forma;
  return { gu: mejor.f[0] === 'V' ? mejor.f.slice(1) + INF_GU : ((b !== forma && I.sueltas.has(b)) ? b : forma), familia: mejor.f, ok: mejor.k, n: mejor.n };
}
// Clase de cada término para una traducción:
//  obligatorio: validado para traducir (los de siempre: «usa exactamente»).
//  preferido:   validado del estudio (forzar: false) y confirmado por el corpus para esa palabra española.
//  sugerido:    del corpus sin validar, o validado del estudio que el corpus usa a veces para esa palabra española.
//  (descartado: validado del estudio que el corpus no confirma: usa otra palabra casi siempre (Dios → દેવ), es del habla, o esa palabra
//   española no sale en el corpus. En la prueba en línea del 6-dic, «sábado → સાબ્બાથ» (validado para leer, sin evidencia para traducir)
//   hizo que los dos modelos anunciaran la reunión «el sabbat»: lo que solo se sabe en una dirección no se usa en la otra.)
const MIN_PARES = 3, PREFERIDO = 0.34, DESCARTE = 0.10, FUERTE = 0.5, FUERTE_PARES = 5;
function elegir(texto, I, an) {
  const out = [], ws = llave(texto).split(' ').filter(Boolean), cubierta = new Array(ws.length).fill(false), famsDadas = new Set();
  const escritas = String(texto || '').toLowerCase().split(/[^a-z0-9ñáéíóúü]+/).filter(Boolean), raizDe = f => f.split(' ').map(x => x.slice(1)).join(' ');
  for (const h of hallar(texto, I)) {
    const n = I.est ? (I.est.nEs.get(h.k) || 0) : 0, fams = new Map();
    for (const e of h.entradas) {
      const ok = I.est ? (I.est.nOk.get(h.k + '|' + e.id) || 0) : 0, r = n ? ok / n : 0;
      let clase;
      if (e.estado === 'validado' && e.forzar !== false) clase = 'obligatorio';
      else if (e.estado === 'validado') clase = (n >= MIN_PARES && r >= PREFERIDO) ? 'preferido' : ((n >= MIN_PARES && r >= DESCARTE && !/^estudio habla/.test(e.fuente || '')) ? 'sugerido' : 'descartado');
      else clase = 'sugerido';
      if (h.via === 'verbo?' && clase === 'preferido') clase = 'sugerido';     // dos verbos con el mismo tallo (creer, crear): no se impone ninguno
      const f = palabrasGu(e.gu).map(w => familia(w, an)).join(' ');
      const b = (clase !== 'obligatorio' && e.tipo === 'palabra' && palabrasGu(e.gu).length === 1 && an) ? an.base(limpia(String(e.gu).trim())) : '';
      const t = { es: h.es, k: h.k, gu: (b && b !== limpia(String(e.gu).trim()) && I.sueltas.has(b)) ? b : e.gu, tipo: e.tipo, estado: e.estado, clase, n, ok, fuerte: e.tipo === 'palabra' && (clase === 'obligatorio' || (clase === 'preferido' && n >= FUERTE_PARES && r >= FUERTE)) };
      const a = fams.get(f);
      // de una misma familia (ખોટું, ખોટા, ખોટાં) queda una sola: la de mejor clase y, si empatan, la forma de diccionario (-ું)
      const peso = x => ({ obligatorio: 3, preferido: 2, sugerido: 1, descartado: 0 })[x.clase] * 10 + (String(x.gu).endsWith('ું') ? 1 : 0);
      if (!a || peso(t) > peso(a)) fams.set(f, Object.assign(t, { ok: Math.max(ok, a ? a.ok : 0) }));
    }
    for (const t of fams.values()) { out.push(t); if (t.clase !== 'descartado') famsDadas.add(raizDe(palabrasGu(t.gu).map(w => familia(w, an)).join(' '))); if (t.clase === 'obligatorio' || t.clase === 'preferido') h.pos.forEach(j => { cubierta[j] = true; }); }
  }
  const vistas = new Set();
  ws.forEach((w, j) => {
    if (cubierta[j] || vistas.has(w)) return; vistas.add(w);
    const q = equivalente(w, I.cor, I, an);
    if (q && !famsDadas.has(raizDe(q.familia))) { famsDadas.add(raizDe(q.familia)); out.push({ es: (escritas.length === ws.length && escritas[j]) || w, k: 'corpus:' + w, gu: q.gu, tipo: 'palabra', estado: 'corpus', clase: 'sugerido', n: q.n, ok: q.ok, fuerte: false, corpus: true }); }
  });
  const orden = { obligatorio: 0, preferido: 1, sugerido: 2, descartado: 3 };
  out.sort((a, b) => orden[a.clase] - orden[b.clase] || (b.n ? b.ok / b.n : 0) - (a.n ? a.ok / a.n : 0) || (PRIO[b.tipo] || 0) - (PRIO[a.tipo] || 0));
  const tope = { obligatorio: 40, preferido: 40, sugerido: 40, descartado: 0 }, cuenta = {};
  return out.filter(t => (cuenta[t.clase] = (cuenta[t.clase] || 0) + 1) <= tope[t.clase]);
}
const lista = ts => ts.map(t => `${t.es} → ${t.gu}`).join(' · ');
const FORMATO = [
  'Devuelve SOLO un objeto JSON con esta forma:',
  '{"oraciones": [{"p": 1, "es": "la parte del español que traduce esta oración", "gu": "la oración en gujarati", "terminos": [{"es": "palabra o expresión del español", "gu": "la palabra gujarati que usaste, tal como quedó escrita"}]}], "notas": [{"es": "parte del español", "gu": "cómo la tradujiste", "por_que": "explicación breve en español"}]}',
  '- "oraciones": una entrada por cada oración del gujarati, en orden. "p" es el número de párrafo del texto original (1, 2, 3…).',
  '- "terminos": los sustantivos, verbos, adjetivos y expresiones importantes de esa oración (no artículos ni preposiciones sueltas).',
  '- "notas": de 2 a 5 decisiones importantes de toda la traducción: términos, cambios de estructura o de estilo.'
];
function armarPromptNuevo(texto, lexico, terms, ejemplos) {
  const de = c => terms.filter(t => t.clase === c);
  const obl = de('obligatorio'), pre = de('preferido'), sug = de('sugerido');
  return cabecera(lexico).concat([
    obl.length ? '- Usa exactamente estos términos validados: ' + lista(obl) : ''
  ], [
    pre.length ? '\nVOCABULARIO DE LA CONGREGACIÓN (validado y confirmado en las publicaciones). Para estas palabras usa este vocabulario, con la terminación que pida la gramática. Cámbialo solo si en esa oración la palabra española tiene claramente otro sentido:\n' + lista(pre) : ''
  ], ESTILO, [
    sug.length ? '\nTÉRMINOS SUGERIDOS (así suelen decirlo las publicaciones o nuestro léxico; úsalos si encajan con el sentido): ' + lista(sug) : '',
    textoEjemplos(ejemplos),
    '', 'TEXTO A TRADUCIR:', texto, ''
  ], FORMATO).filter(x => x !== '').join('\n');
}
function leerJson(texto) {
  let t = String(texto || '').replace(/```json/gi, '').replace(/```/g, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a !== -1 && b > a) t = t.slice(a, b + 1);
  return JSON.parse(t);
}
const limpiarOraciones = l => (Array.isArray(l) ? l : []).filter(o => o && typeof o.gu === 'string' && o.gu.trim()).map((o, i) => ({
  p: Number(o.p) > 0 ? Math.floor(Number(o.p)) : 1, es: String(o.es || ''), gu: o.gu.trim(),
  terminos: (Array.isArray(o.terminos) ? o.terminos : []).filter(x => x && x.es && x.gu).map(x => ({ es: String(x.es), gu: String(x.gu) })).slice(0, 20), i
}));
function unir(oraciones) {
  const ps = [];
  for (const o of oraciones) { const u = ps[ps.length - 1]; if (u && u.p === o.p) u.t.push(o.gu); else ps.push({ p: o.p, t: [o.gu] }); }
  return ps.map(x => x.t.join(' ')).join('\n\n');
}
// Compara la traducción con el léxico: para cada término obligatorio o preferido, ¿la traducción usa esa palabra?
// Varias entradas para la misma palabra española valen como alternativas (basta una). Devuelve una fila por palabra española.
// Los conectores y las frases adverbiales («aunque», «ya no») solo se anotan cuando están: el gujarati muchas veces los omite o
// los dice de otra forma, y eso no es un error. Solo las palabras (sustantivos, verbos, adjetivos) pueden quedar «distinto».
function comparar(terms, oraciones, I, an) {
  const T = mirar(oraciones.map(o => o.gu).join(' '), an), porK = new Map();
  for (const t of terms) if (t.clase === 'obligatorio' || t.clase === 'preferido') { if (!porK.has(t.k)) porK.set(t.k, []); porK.get(t.k).push(t); }
  const filas = [];
  for (const [k, ts] of porK) {
    const bien = ts.find(t => usa(t.gu, T, an));
    let usado = '', donde = -1;
    if (!bien) for (const o of oraciones) { const x = o.terminos.find(x => hallar(x.es, I).some(h => h.k === k)); if (x) { usado = x.gu; donde = o.i; break; } }
    if (!bien && !ts.some(t => t.tipo === 'palabra')) continue;
    filas.push({ es: ts[0].es, k, esperado: ts.map(t => t.gu), clase: ts.some(t => t.clase === 'obligatorio') ? 'obligatorio' : 'preferido', fuerte: ts.some(t => t.fuerte),
      estado: bien ? 'bien' : 'distinto', usado, oracion: donde });
  }
  return filas;
}
function armarCorreccion(oraciones, cambios) {
  return [
    'Esta es una traducción del español al gujarati para una congregación de testigos de Jehová. Nuestro léxico pide estos cambios de vocabulario:',
    cambios.map(c => `- «${c.es}»: usa ${c.esperado.join(' o ')}${c.usado ? ` (usaste ${c.usado})` : ''}.`).join('\n'),
    '', 'Reescribe SOLO las oraciones afectadas: cambia esa palabra, con la terminación correcta, y ajusta la concordancia de la oración. No cambies nada más ni toques las otras oraciones.',
    'Si en una oración la palabra española tiene claramente otro sentido y el cambio sería un error, deja la oración igual y explícalo en "no_cambiado".',
    '', 'TRADUCCIÓN ACTUAL (JSON):', JSON.stringify({ oraciones: oraciones.map(o => ({ p: o.p, es: o.es, gu: o.gu, terminos: o.terminos })) }),
    '', 'Devuelve SOLO un objeto JSON con la misma forma y TODAS las oraciones en el mismo orden: {"oraciones": [...], "no_cambiado": [{"es": "palabra", "por_que": "explicación breve en español"}]}'
  ].join('\n');
}
async function traducirNuevo({ texto, D, generarConModelos, modelo, modelos, modelosCorreccion }) {
  if (!D.idx2) D.idx2 = indice(D.lexico);
  if (!D.idx2.est) { D.idx2.est = estadisticas(D.idx2, D.corpus, D.an); D.idx2.cor = indiceCorpus(D.corpus, D.an); }
  const I = D.idx2, terms = elegir(texto, I, D.an);
  const ejemplos = D.mem.buscar(texto, { lado: 'es', k: 6, soloCorpus: true });
  const pedir = (prompt, lista) => generarConModelos({ contents: [{ role: 'user', parts: [{ text: prompt }] }], config: { responseMimeType: 'application/json' } }, lista);
  const r = await pedir(armarPromptNuevo(texto, D.lexico, terms, ejemplos), modelo ? [modelo] : modelos);
  const j = leerJson(r.text);
  let oraciones = limpiarOraciones(j.oraciones);
  if (!oraciones.length && j.traduccion) oraciones = [{ p: 1, es: texto, gu: String(j.traduccion), terminos: [], i: 0 }];
  if (!oraciones.length) throw new Error('Gemini no devolvió la traducción en la forma pedida.');
  let lexico = comparar(terms, oraciones, I, D.an), modeloCorreccion = '';
  // Corrección: solo por palabras obligatorias, o preferidas con evidencia fuerte cuando Gemini mismo dice que usó otra. Un fallo aquí no tumba la traducción.
  const cambios = lexico.filter(f => f.estado === 'distinto' && f.fuerte && (f.usado || f.clase === 'obligatorio'));
  if (cambios.length) {
    try {
      const rc = await pedir(armarCorreccion(oraciones, cambios), (modelosCorreccion && modelosCorreccion.length) ? modelosCorreccion : (modelo ? [modelo] : modelos));
      const jc = leerJson(rc.text), nuevas = limpiarOraciones(jc.oraciones);
      modeloCorreccion = rc.modeloUsado || '';
      if (nuevas.length === oraciones.length) {
        const antes = new Map(lexico.map(f => [f.k, f])), razones = new Map((Array.isArray(jc.no_cambiado) ? jc.no_cambiado : []).filter(x => x && x.es).map(x => [llave(x.es), String(x.por_que || '')]));
        oraciones = nuevas;
        lexico = comparar(terms, oraciones, I, D.an).map(f => {
          const a = antes.get(f.k);
          if (a && a.estado === 'distinto' && f.estado === 'bien') return Object.assign(f, { estado: 'corregido', usado: a.usado });
          if (f.estado === 'distinto') return Object.assign(f, { usado: f.usado || (a && a.usado) || '', por_que: razones.get(f.k) || [...razones].filter(([k]) => hallar(k, I).some(h => h.k === f.k)).map(([, v]) => v)[0] || '' });
          return f;
        });
      }
    } catch (e) { console.log('Traductor: la corrección por léxico falló (' + (e.message || e) + '); queda la primera traducción.'); }
  }
  const traduccion = unir(oraciones);
  return { traduccion, notas: Array.isArray(j.notas) ? j.notas : [], terminos: terms.map(t => ({ es: t.es, gu: t.gu, tipo: t.tipo, estado: t.estado, clase: t.clase, n: t.n, ok: t.ok })),
    oraciones: oraciones.map(o => ({ p: o.p, es: o.es, gu: o.gu })), lexico: lexico.map(f => ({ es: f.es, esperado: f.esperado, clase: f.clase, estado: f.estado, usado: f.usado, por_que: f.por_que || '' })),
    ejemplos, revision: D.rev.revisar(traduccion), modelo: r.modeloUsado || '', modelo_correccion: modeloCorreccion, modo: 'nuevo' };
}
async function traducir({ texto, D, generarConModelos, modelo, modelos, modo, modelosCorreccion }) {
  texto = String(texto || '').trim().slice(0, 4000);
  if (modo === 'nuevo') return traducirNuevo({ texto, D, generarConModelos, modelo, modelos, modelosCorreccion });
  if (!D.idxEs) D.idxEs = indiceEs(D.lexico);
  const terms = terminos(texto, D.idxEs);
  const ejemplos = D.mem.buscar(texto, { lado: 'es', k: 6, soloCorpus: true });
  const prompt = armarPrompt(texto, D.lexico, terms, ejemplos);
  // modelos (3-dic-2026): la lista propia del traductor; modelo: uno solo, para la prueba de modelos
  const r = await generarConModelos({ contents: [{ role: 'user', parts: [{ text: prompt }] }], config: { responseMimeType: 'application/json' } }, modelo ? [modelo] : modelos);
  const j = leerJson(r.text);
  const revision = D.rev.revisar(j.traduccion || '');
  return { traduccion: j.traduccion || '', notas: Array.isArray(j.notas) ? j.notas : [], terminos: terms, ejemplos, revision, modelo: r.modeloUsado || '', modo: 'anterior' };
}
module.exports = { traducir, indiceEs, terminos, armarPrompt, nuevo: { indice, hallar, elegir, estadisticas, indiceCorpus, equivalente, armarPrompt: armarPromptNuevo, comparar, armarCorreccion, familia, usa, mirar, talloVerbo, llave, limpiarOraciones, unir } };
