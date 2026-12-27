'use strict';
// revisor.js (Claude, 30-nov-2026) - Traductor ES -> GU: revisa un texto en gujarati y explica cada observacion.
// Reglas: terminos (lexico.reglas), nombres de libros biblicos y cifras de las citas, cita despues del punto,
// sin romanizacion, oraciones demasiado largas y palabras que no estan en el lexico.
(function (raiz) {
  const GUD = '૦૧૨૩૪૫૬૭૮૯';
  function lev(a, b) {
    const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i].concat(new Array(n).fill(0)));
    for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n];
  }
  // libros (26-dic-2026): además de la tabla del léxico, cómo se escriben hoy en los estudios (ગણ., હબા., પ્રે.કા.)
  function crear({ lexico, analizador, memoria, libros: deHoy }) {
    const libros = new Set();
    for (const g of deHoy || []) { libros.add(g); libros.add(g.replace(/\.$/, '')); }
    for (const l of (lexico.libros_biblicos || [])) for (const g of l.gu) { libros.add(g); libros.add(g.replace(/\.$/, '')); }
    const lista = [...libros];
    const parecido = a => { let mejor = null, d = 99; for (const b of lista) { const x = lev(a, b); if (x < d) { d = x; mejor = b; } } return d <= 2 ? mejor : null; };
    const ejemplo = gu => { if (!memoria) return null; const r = memoria.buscar(gu, { lado: 'gu', k: 1, soloCorpus: true }); return r.length ? { gu: r[0].gu, es: r[0].es, fuente: r[0].fuente } : null; };
    function revisar(texto) {
      texto = String(texto || '');
      const obs = [], an = analizador.analizar(texto);
      for (const a of an.avisos) obs.push({ tipo: 'termino', gravedad: a.gravedad, pos: a.pos, encontrado: a.encontrado, sugerencia: a.sugerencia.join(' o '), explicacion: a.motivo, ejemplo: a.gravedad === 'nota' ? null : ejemplo(a.sugerencia[0]) });
      for (const m of texto.matchAll(/((?:[૧-૩] )?(?:[\u0A80-\u0AFF]+\.)*[\u0A80-\u0AFF]+\.?)\s([૦-૯0-9]+):([૦-૯0-9]+)/g)) {
        const lib = m[1];
        if (!libros.has(lib) && !libros.has(lib.replace(/\.$/, ''))) {
          const p = parecido(lib);
          if (p) obs.push({ tipo: 'libro', gravedad: 'revisar', pos: m.index, encontrado: lib, sugerencia: p, explicacion: 'Así escriben este libro de la Biblia las publicaciones en gujarati.' });
        }
        if (/[0-9]/.test(m[2] + m[3])) obs.push({ tipo: 'numeros', gravedad: 'preferido', pos: m.index, encontrado: m[0], sugerencia: m[0].replace(/[0-9]/g, d => GUD[d]), explicacion: 'Las publicaciones escriben los números de las citas con cifras gujaratis.' });
      }
      for (const m of texto.matchAll(/\s\(([^()]*[૦-૯0-9]+:[૦-૯0-9]+[^()]*)\)\s*\./g)) obs.push({ tipo: 'cita', gravedad: 'preferido', pos: m.index, encontrado: m[0].trim(), sugerencia: '. (' + m[1] + ')', explicacion: 'En gujarati la cita va después del punto: «… છે. (યોહા. ૩:૧૬)».' });
      for (const m of texto.matchAll(/[A-Za-z]{2,}/g)) { if (/^(jw|org|www|com|jworg)$/i.test(m[0])) continue; obs.push({ tipo: 'romanizacion', gravedad: 'revisar', pos: m.index, encontrado: m[0], sugerencia: '', explicacion: 'El texto en gujarati va sin letras latinas.' }); }
      let desde = 0;
      for (const o of texto.split(/(?<=[.?!])\s+/)) {
        const p = texto.indexOf(o, desde); desde = p + o.length;
        if ((o.match(/[\u0A80-\u0AFF]+/g) || []).length > 30) obs.push({ tipo: 'larga', gravedad: 'sugerencia', pos: p, encontrado: o.slice(0, 60) + '…', sugerencia: 'Partirla en dos o tres', explicacion: 'Las publicaciones en gujarati usan oraciones más cortas: tienen 16 % más oraciones que el español.' });
      }
      obs.sort((a, b) => a.pos - b.pos);
      return { observaciones: obs, nuevas: an.unicas.filter(u => u.estado === 'nueva').map(u => u.clave), cuenta: an.cuenta };
    }
    return { revisar };
  }
  const api = { crear };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else raiz.RevisorGujarati = api;
})(typeof self !== 'undefined' ? self : this);