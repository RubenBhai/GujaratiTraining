'use strict';
// analizador.js (Claude, 30-nov-2026; 3-dic: una palabra validada dentro de una frase conserva su significado; las palabras de función mandan por su forma exacta;
// 4-dic: las palabras con el carácter invisible ZWJ/ZWNJ, como અદ્‍ભુત o લગ્‍ન, ya no se parten en dos) - Traductor ES -> GU, fase 2.
// Separa un texto gujarati en palabras, reconoce formas conjugadas (કર્યું -> કરવું) y nombres con terminaciones
// (મંડળમાં -> મંડળ), y marca cada palabra: conocida (validada), por_validar (esta en el lexico sin validar) o nueva.
// Tambien avisa las reglas fijas (ભગવાન, ઈશુ, મુસા...). Sirve en Node (Railway) y en el navegador (PWA).
(function (raiz) {
  // ZWJ (U+200D) y ZWNJ (U+200C) van dentro de algunas palabras (અદ્‍ભુત, લગ્‍ન): son parte de la palabra al separar,
  // y se quitan para buscarla en el léxico (norm), así «અદ્‍ભુત» y «અદ્ભુત» son la misma clave.
  const GW = /[\u0A80-\u0AFF\u200C\u200D]+/g;
  const norm = w => w.replace(/[\u200C\u200D]/g, '');
  const RANGO = { validado: 2, duda: 1, sin_validar: 1, rechazado: -1 };
  const PRIO = { regla: 5, gramatica: 4, palabra: 4, posposicion: 3, conector: 3, frase_adverbial: 3, frase: 1 };
  function crear(morf, lexico) {
    const raices = morf.raices.slice().sort((a, b) => b.length - a.length);
    const irr = morf.irregulares;
    const sufV = morf.sufijos_verbo.slice().sort((a, b) => b[0].length - a[0].length);
    const sufN = morf.sufijos_nombre.slice().sort((a, b) => b.length - a.length);
    const nov = new Set(morf.noverbos);
    function verbo(w) {
      if (nov.has(w)) return null;
      if (irr[w]) return { lema: irr[w][0], slot: irr[w][1] };
      for (const st of raices) {
        if (!w.startsWith(st)) continue;
        const r = w.slice(st.length);
        for (const [suf, slot] of sufV) if (r === suf) return { lema: st + 'વું', slot };
      }
      return null;
    }
    function base(w) {
      for (const s of sufN) if (w.endsWith(s) && w.length - s.length >= 2) return w.slice(0, -s.length);
      return w;
    }
    function claves(w) {
      const out = [w], v = verbo(w), b = base(w);
      if (v) out.push(v.lema);
      if (b !== w) out.push(b);
      return out;
    }
    // idx: la mejor fuente de cada clave (decide el estado). idxEs (3-dic-2026): la mejor fuente que trae significado para
    // esa misma palabra o su verbo (no la que llega por la base de una forma con terminación: યહોવામાં = «en Jehová»), y nunca
    // una frase de SQL: Rubén (3-dic) dice que tienen muchas inexactitudes (હંમેશ, સૌ, વાર, મોટે salían mal).
    // idxExacta (3-dic-2026, noche): el significado curado de una forma exacta (una palabra de la gramática del léxico, o
    // una entrada validada de una sola palabra). Esas formas mandan por sí mismas y no por su base.
    const idx = new Map(), idxEs = new Map(), idxExacta = new Map();
    function elegir(m, k, e, rango, ajuste) {
      const a = m.get(k);
      const pe = e.es ? (PRIO[e.tipo] || 1) + ajuste : 0, pa = a ? (a.es ? (PRIO[a.tipo] || 1) : 0) : -1;
      if (!a || rango > a.rango || (rango === a.rango && pe > pa)) m.set(k, { rango, estado: e.estado, es: e.es || '', tipo: e.tipo, id: e.id, prio: pe });
    }
    function poner(k, e, rango, ajuste = 0) { elegir(idx, k, e, rango, ajuste); if (e.es && ajuste >= 0 && !/^sql:/.test(e.fuente || '')) elegir(idxEs, k, e, rango, ajuste); }
    for (const e of (lexico.entradas || [])) {
      const rango = RANGO[e.estado] ?? 1;
      if (rango < 0) continue;
      const ws = ((e.gu || '').match(GW) || []).map(norm).filter(Boolean);
      // solo una entrada de UNA palabra le da significado a la palabra; si es una frase de SQL, solo con una traduccion corta
      const corta = ws.length === 1 && (e.tipo !== 'frase' || ((e.es || '').length <= 30 && (e.es || '').split(/\s+/).length <= 4));
      if (ws.length === 1 && e.es && !/^sql:/.test(e.fuente || '') && (e.tipo === 'gramatica' || rango >= 2)) elegir(idxExacta, ws[0], e, rango, 0);
      // una clave sacada por raiz o base (no la palabra misma) recibe el significado con menos prioridad
      // una palabra de la gramática vale solo para su forma exacta (કરી no le da su significado al verbo કરવું, ni બીજી a બીજ)
      for (const w of ws) for (const k of claves(w)) if (e.tipo !== 'gramatica' || k === w) poner(k, corta ? e : { estado: e.estado, es: '', tipo: 'frase', id: e.id }, rango, k === w ? 0 : -2);
    }
    for (const [lema, es] of Object.entries(morf.significados || {})) poner(lema, { estado: 'sin_validar', es, tipo: 'palabra', id: 'verbo:' + lema }, 1, 10);
    for (const r of (lexico.reglas || [])) for (const b of r.bien) for (const w of (b.match(GW) || []).map(norm).filter(Boolean)) for (const k of claves(w)) poner(k, { estado: 'validado', es: '', tipo: 'regla', id: r.id }, 2);
    // Una palabra validada solo por ir dentro de una frase o de una regla (હોવું, por «તેમ છતાં») conserva su estado y toma
    // el significado de la mejor fuente que tenga uno («ser, estar, haber», de la morfología). Antes quedaba en blanco.
    for (const [k, a] of idx) if (a.rango >= 2 && !a.es && idxEs.has(k)) { const b = idxEs.get(k); idx.set(k, Object.assign({}, a, { es: b.es, prio: b.prio })); }
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const reglas = (lexico.reglas || []).map(r => ({ ...r, rx: new RegExp('(?<![\\u0A80-\\u0AFF\\u200C\\u200D])(?:' + (r.patron || esc(r.mal)) + ')(?![\\u0A80-\\u0AFF\\u200C\\u200D])', 'g') }));
    function analizar(texto) {
      const palabras = [], vistas = new Map();
      for (const m of texto.matchAll(GW)) {
        const forma = m[0], w = norm(forma);
        if (!w || /^[\u0AE6-\u0AEF]+$/.test(w)) continue;
        const v = verbo(w);
        // Una forma con significado curado manda por sí misma y no por su base: તેમને es «a él o ella (con respeto)», no
        // «તેમ» (= como) + ને. Su estado sigue siendo el de esa forma (validada si va en una frase validada).
        const g = idxExacta.get(w);
        let mejor = g ? Object.assign({}, idx.get(w), { es: g.es, prio: g.prio }) : null;
        if (!g) for (const k of claves(w)) {
          const a = idx.get(k);
          const s = x => (x.es ? 10 + (x.prio || 0) : 0);
          if (a && (!mejor || a.rango > mejor.rango || (a.rango === mejor.rango && s(a) > s(mejor)))) mejor = a;
        }
        // conocida = validada; por_validar = el lexico le propone un significado; nueva = sin significado propio (a lo sumo vista dentro de una frase)
        const estado = mejor && mejor.rango >= 2 ? 'conocida' : (mejor && mejor.es ? 'por_validar' : 'nueva');
        const p = { forma, pos: m.index, lema: v ? v.lema : null, base: base(w), estado, es: mejor ? mejor.es : '', fuente: mejor ? mejor.tipo : '', en_frases: !!mejor };
        palabras.push(p);
        const k = p.lema || (g ? w : p.base);
        const x = vistas.get(k) || { clave: k, formas: new Set(), veces: 0, estado, es: (p.lema && idx.get(p.lema) && idx.get(p.lema).es) || p.es };
        x.formas.add(forma); x.veces++; vistas.set(k, x);
      }
      const unicas = [...vistas.values()].map(x => ({ clave: x.clave, formas: [...x.formas], veces: x.veces, estado: x.estado, es: x.es }));
      const cuenta = { conocida: 0, por_validar: 0, nueva: 0 };
      for (const u of unicas) cuenta[u.estado]++;
      const avisos = [];
      for (const r of reglas) for (const m of texto.matchAll(r.rx)) avisos.push({ regla: r.id, encontrado: m[0], pos: m.index, sugerencia: r.bien, gravedad: r.gravedad, motivo: r.motivo });
      return { total: palabras.length, cuenta, unicas, palabras, avisos };
    }
    return { analizar, verbo, base, claves, tamanoIndice: idx.size };
  }
  const api = { crear };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else raiz.AnalizadorGujarati = api;
})(typeof self !== 'undefined' ? self : this);