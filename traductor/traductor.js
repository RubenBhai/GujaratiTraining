'use strict';
// traductor.js (Claude, 30-nov-2026) - Traductor ES -> GU con Gemini, guiado por el lexico, la memoria y el estilo aprendido.
// Devuelve la traduccion, las notas de Gemini (por que eligio cada cosa), los terminos usados, los ejemplos y la revision.
const norm = s => String(s || '').toLowerCase().replace(/[¿?¡!.,;:«»"“”()]/g, ' ').replace(/\s+/g, ' ').trim();
const PRIO = { regla: 6, gramatica: 2, palabra: 4, posposicion: 3, conector: 3, frase_adverbial: 3 };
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
function armarPrompt(texto, lexico, terms, ejemplos) {
  const val = terms.filter(t => t.estado === 'validado'), sug = terms.filter(t => t.estado !== 'validado');
  const reglas = (lexico.reglas || []).filter(r => r.gravedad !== 'nota').map(r => `- Nunca escribas ${r.mal}: usa ${r.bien.join(' o ')}. ${r.motivo}`).join('\n');
  const libros = (lexico.libros_biblicos || []).filter(l => !/\.$/.test(l.es)).slice(0, 40).map(l => `${l.es} → ${l.gu.find(g => !/\.$/.test(g)) || l.gu[0]}`).join(' · ');
  return [
    'Eres traductor del español al gujarati para una congregación de testigos de Jehová. Traduce como lo hacen las publicaciones en gujarati (La Atalaya y jw.org): gujarati natural, claro y respetuoso.',
    '', 'REGLAS OBLIGATORIAS:', reglas,
    '- Citas bíblicas: el nombre del libro como en la Biblia en gujarati, números con cifras gujaratis y la cita después del punto. Libros: ' + libros,
    '- Solo escritura gujarati: nada de letras latinas.',
    '- Para Jehová y Jesús usa el pronombre de respeto (તેમણે, તેમને, તેમના).',
    val.length ? '- Usa exactamente estos términos validados: ' + val.map(t => `${t.es} → ${t.gu}`).join(' · ') : '',
    '', 'ESTILO (aprendido de 15 estudios de La Atalaya y 5 libros en los dos idiomas):',
    '- Parte las oraciones largas en dos o tres: el gujarati tiene 16 % más oraciones que el español.',
    '- Una pregunta retórica del español puede decirse como afirmación.',
    '- Muchas veces el gujarati omite conectores como «además» o «de hecho»; ponlos solo si hacen falta.',
    '- Cuando el español presenta una cita bíblica, el gujarati suele nombrar la fuente: «બાઇબલમાં જણાવ્યું છે કે…».',
    sug.length ? '\nTÉRMINOS SUGERIDOS (del corpus, sin validar; úsalos si encajan): ' + sug.map(t => `${t.es} → ${t.gu}`).join(' · ') : '',
    ejemplos.length ? '\nEJEMPLOS REALES (español → gujarati de las publicaciones):\n' + ejemplos.map((e, i) => `${i + 1}. ES: ${e.es}\n   GU: ${e.gu}`).join('\n') : '',
    '', 'TEXTO A TRADUCIR:', texto, '',
    'Devuelve SOLO un objeto JSON: {"traduccion": "el texto en gujarati", "notas": [{"es": "parte del español", "gu": "cómo la tradujiste", "por_que": "explicación breve en español"}]}',
    'Las notas explican de 2 a 5 decisiones importantes: términos, cambios de estructura o de estilo.'
  ].filter(x => x !== '').join('\n');
}
async function traducir({ texto, D, generarConModelos, modelo, modelos }) {
  texto = String(texto || '').trim().slice(0, 4000);
  if (!D.idxEs) D.idxEs = indiceEs(D.lexico);
  const terms = terminos(texto, D.idxEs);
  const ejemplos = D.mem.buscar(texto, { lado: 'es', k: 6, soloCorpus: true });
  const prompt = armarPrompt(texto, D.lexico, terms, ejemplos);
  // modelos (3-dic-2026): la lista propia del traductor; modelo: uno solo, para la prueba de modelos
  const r = await generarConModelos({ contents: [{ role: 'user', parts: [{ text: prompt }] }], config: { responseMimeType: 'application/json' } }, modelo ? [modelo] : modelos);
  let t = String(r.text || '').replace(/```json/gi, '').replace(/```/g, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a !== -1 && b > a) t = t.slice(a, b + 1);
  const j = JSON.parse(t);
  const revision = D.rev.revisar(j.traduccion || '');
  return { traduccion: j.traduccion || '', notas: Array.isArray(j.notas) ? j.notas : [], terminos: terms, ejemplos, revision, modelo: r.modeloUsado || '' };
}
module.exports = { traducir, indiceEs, terminos, armarPrompt };