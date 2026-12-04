'use strict';
// memoria.js (Claude, 30-nov-2026; 4-dic: las palabras con ZWJ/ZWNJ ya no se parten) - Traductor ES -> GU: memoria de traduccion.
// Busca en los pares (corpus + frases de SQL) los mas parecidos a un texto, por palabras compartidas (BM25).
// lado 'es' para traducir (busca por el espanol), 'gu' para revisar (busca por el gujarati).
(function (raiz) {
  const STOP = new Set(('el la los las un una unos unas de del al a en y o u e que con por para se le les lo me te nos su sus es son fue ser esta estan ' +
    'está están han ha no ya muy más pero como cuando si este esta estos estas ese esa eso esto sobre entre hasta').split(' '));
  const EW = /[a-záéíóúñü]+/g, GW = /[\u0A80-\u0AFF\u200C\u200D]+/g;
  function tokEs(s) {
    return (s.toLowerCase().match(EW) || []).filter(w => w.length > 2 && !STOP.has(w))
      .map(w => (w.length > 4 && w.endsWith('es')) ? w.slice(0, -2) : ((w.length > 3 && w.endsWith('s')) ? w.slice(0, -1) : w));
  }
  function tokGu(s) { return (s.match(GW) || []).map(w => w.replace(/[\u200C\u200D]/g, '')).filter(w => w && !/^[\u0AE6-\u0AEF]+$/.test(w)); }
  function crear(pares) {
    const N = pares.length;
    function indice(tok, campo) {
      const inv = new Map(), len = new Array(N); let tot = 0;
      pares.forEach((p, i) => {
        const ts = tok(p[campo] || ''); len[i] = ts.length; tot += ts.length;
        const tf = new Map(); for (const t of ts) tf.set(t, (tf.get(t) || 0) + 1);
        for (const [t, c] of tf) { let l = inv.get(t); if (!l) { l = []; inv.set(t, l); } l.push([i, c]); }
      });
      return { inv, len, avg: tot / Math.max(1, N), tok };
    }
    const I = { es: indice(tokEs, 'es'), gu: null };
    function buscar(texto, { lado = 'es', k = 5, soloCorpus = false } = {}) {
      if (lado === 'gu' && !I.gu) I.gu = indice(tokGu, 'gu');
      const ix = I[lado], q = [...new Set(ix.tok(texto))], sc = new Map(), k1 = 1.4, b = 0.75;
      for (const t of q) {
        const l = ix.inv.get(t); if (!l) continue;
        const idf = Math.log(1 + (N - l.length + 0.5) / (l.length + 0.5));
        for (const [i, c] of l) {
          if (soloCorpus && pares[i].f === 'sql') continue;
          sc.set(i, (sc.get(i) || 0) + idf * (c * (k1 + 1)) / (c + k1 * (1 - b + b * ix.len[i] / ix.avg)));
        }
      }
      return [...sc.entries()].sort((a, b) => b[1] - a[1]).slice(0, k).map(([i, s]) => ({ es: pares[i].es, gu: pares[i].gu, fuente: pares[i].f, puntaje: Math.round(s * 100) / 100 }));
    }
    return { buscar, tamano: N };
  }
  const api = { crear };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else raiz.MemoriaTraduccion = api;
})(typeof self !== 'undefined' ? self : this);