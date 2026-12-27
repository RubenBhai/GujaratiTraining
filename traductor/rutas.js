'use strict';
// rutas.js (Claude, 30-nov-2026) - Rutas privadas del traductor ES -> GU.
// Se registran desde server.js con: require('./traductor/rutas')(app, { generarConModelos, verificarAcceso });
// Los datos (morfologia.json, lexico.json, memoria.json) viven en DATA_DIR (volumen de Railway), NUNCA en el repo.
// Acceso por papeles: administrador (usuarios en TRADUCTOR_ADMINS) y estudiante (el resto de USUARIOS_JSON).
// El estudiante no ve oraciones del corpus (regla R8), no cambia el léxico común, no sube datos y tiene un límite
// diario de traducciones (TRADUCTOR_LIMITE_DIA, 20 si no se pone). Cada usuario tiene su lista de palabras que ya sabe.
// Modo abierto (3-dic-2026, decisión de Rubén: «por ahora abierto»): quien entra sin cuenta usa el traductor como
// «público», con las mismas restricciones del estudiante (R8) y sin lista personal. Sin límite diario salvo que se
// ponga TRADUCTOR_LIMITE_PUBLICO (por persona, según la IP). TRADUCTOR_ABIERTO=0 vuelve a pedir cuenta.
// Si no se pone TRADUCTOR_ADMINS, toda cuenta de USUARIOS_JSON entra como administrador (igual que antes del 30-nov).
const fs = require('fs'), path = require('path'), crypto = require('crypto'), express = require('express');
const Analizador = require('./analizador'), Memoria = require('./memoria'), Revisor = require('./revisor'), Traductor = require('./traductor'), Estudio = require('./estudio'), V3 = require('./v3');
const ARCHIVOS = ['morfologia.json', 'lexico.json', 'memoria.json'];
// estudios.json (6-dic-2026): el estudio de cada semana, por párrafos. Es opcional: sin él, el traductor trabaja igual y la opción no aparece.
const OPCIONALES = ['estudios.json'];
const GW = /[઀-૿]+/g;
module.exports = function (app, { generarConModelos }) {
  const DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'datos_privados');
  let D = null, error = null;
  function cargar() {
    try {
      const leer = n => JSON.parse(fs.readFileSync(path.join(DIR, n), 'utf8'));
      const morf = leer('morfologia.json'), lexico = leer('lexico.json'), memoria = leer('memoria.json');
      const an = Analizador.crear(morf, lexico), mem = Memoria.crear(memoria);
      // corpus (6-dic-2026): los pares de las publicaciones, sin las frases de SQL; el traductor cuenta en ellos cómo se dice cada palabra
      D = { morf, lexico, an, mem, rev: Revisor.crear({ lexico, analizador: an, memoria: mem, libros: V3.LIBROS }), corpus: memoria.filter(p => p.f !== 'sql') };
      error = null;
      console.log(`Traductor: datos cargados (${lexico.entradas.length} entradas, ${memoria.length} pares).`);
    } catch (e) { D = null; error = e.code === 'ENOENT' ? 'Faltan los archivos de datos en ' + DIR : e.message; console.log('Traductor sin datos: ' + error); }
  }
  cargar();
  const listo = (req, res, next) => D ? next() : res.status(503).json({ error: 'El traductor todavía no tiene sus datos.', detalle: esAdmin(req) ? error : undefined });
  const guardarLexico = () => { const tmp = path.join(DIR, 'lexico.json.tmp'); fs.writeFileSync(tmp, JSON.stringify(D.lexico)); fs.renameSync(tmp, path.join(DIR, 'lexico.json')); };

  // ---------- Acceso por papeles ----------
  const USUARIOS = (() => { try { return JSON.parse(process.env.USUARIOS_JSON || '{}'); } catch (e) { return {}; } })();
  const ADMINS = new Set(String(process.env.TRADUCTOR_ADMINS || '').split(',').map(s => s.toLowerCase().trim()).filter(Boolean));
  const SECRETO = process.env.TRADUCTOR_SECRETO || process.env.ACCESS_TOKEN || '';
  const LIMITE_DIA = Math.max(1, Math.floor(Number(process.env.TRADUCTOR_LIMITE_DIA)) || 20);
  const ABIERTO = process.env.TRADUCTOR_ABIERTO !== '0';
  const LIMITE_PUBLICO = Math.max(0, Math.floor(Number(process.env.TRADUCTOR_LIMITE_PUBLICO)) || 0);
  console.log(`Traductor: ${ABIERTO ? 'abierto (sin cuenta' + (LIMITE_PUBLICO ? ', ' + LIMITE_PUBLICO + ' traducciones al día' : ', sin límite') + ')' : 'solo con cuenta'}; administradores: ${ADMINS.size ? ADMINS.size : 'todas las cuentas'}.`);
  const HORAS = 12;
  const firmar = s => crypto.createHmac('sha256', 'traductor|' + SECRETO).update(s).digest('base64url');
  const emitir = (u, rol) => { const c = Buffer.from(JSON.stringify({ u, rol, x: Date.now() + HORAS * 3600e3 })).toString('base64url'); return c + '.' + firmar(c); };
  function leerLlave(t) {
    const [c, f] = String(t || '').split('.');
    if (!SECRETO || !c || !f) return null;
    const a = Buffer.from(f), b = Buffer.from(firmar(c));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try { const p = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')); return p.x > Date.now() && USUARIOS[p.u] ? p : null; } catch (e) { return null; }
  }
  const ipDe = req => String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
  const publico = req => ({ u: 'pub:' + crypto.createHash('sha256').update('traductor|' + ipDe(req)).digest('hex').slice(0, 16), rol: 'publico' });
  const acceso = (soloAdmin = false) => (req, res, next) => {
    const t = req.headers['x-access-token'], p = leerLlave(t);
    if (!p && ABIERTO && !soloAdmin && !t) { req.usuario = publico(req); return next(); }
    if (!p) return res.status(401).json({ error: 'No autorizado.' });
    if (soloAdmin && p.rol !== 'admin') return res.status(403).json({ error: 'Esto solo lo puede hacer el administrador.' });
    req.usuario = p; next();
  };
  const esAdmin = req => !!(req.usuario && req.usuario.rol === 'admin');
  const esPublico = req => !!(req.usuario && req.usuario.rol === 'publico');
  const fallos = new Map();
  app.post('/api/traductor/login', (req, res) => {
    const { username, password } = req.body || {};
    const u = String(username || '').toLowerCase().trim(), clave = String(password || '').trim();
    if (!u || !clave) return res.status(400).json({ acceso: false, mensaje: 'Faltan datos de ingreso.' });
    if (!SECRETO) return res.status(503).json({ acceso: false, mensaje: 'El servidor no tiene configurado el acceso.' });
    const f = fallos.get(u), ahora = Date.now();
    if (f && f.n >= 5 && f.hasta > ahora) return res.status(429).json({ acceso: false, mensaje: 'Demasiados intentos. Espera 15 minutos.' });
    if (!(USUARIOS[u] && USUARIOS[u] === clave)) {
      const g = f && f.hasta > ahora ? f : { n: 0 };
      g.n++; g.hasta = ahora + 15 * 60e3; fallos.set(u, g);
      return res.status(401).json({ acceso: false, mensaje: 'Usuario o contraseña incorrectos.' });
    }
    fallos.delete(u);
    const rol = (!ADMINS.size || ADMINS.has(u)) ? 'admin' : 'estudiante';
    res.json({ acceso: true, rol, token: emitir(u, rol) });
  });

  // ---------- Límite diario (día de Panamá, UTC-5) ----------
  const hoy = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
  const usos = new Map();
  const usados = u => { const x = usos.get(u); return x && x.dia === hoy() ? x.n : 0; };
  const sumar = (u, d) => {
    if (usos.size > 5000) for (const [k, x] of usos) if (x.dia !== hoy()) usos.delete(k);
    usos.set(u, { dia: hoy(), n: Math.max(0, usados(u) + d) });
  };
  const limiteDe = req => esAdmin(req) ? null : (esPublico(req) ? (LIMITE_PUBLICO || null) : LIMITE_DIA);
  const restantes = req => { const l = limiteDe(req); return l === null ? null : Math.max(0, l - usados(req.usuario.u)); };

  // ---------- Lo que ve el estudiante (regla R8: nada de oraciones del corpus) ----------
  const palabrasGu = s => (String(s || '').match(GW) || []).length;
  const sinEjemplos = r => (r && Array.isArray(r.observaciones)) ? Object.assign({}, r, { observaciones: r.observaciones.map(o => { const c = Object.assign({}, o); delete c.ejemplo; return c; }) }) : r;
  const entradaCorta = e => ({ id: e.id, gu: e.gu, es: e.es, tipo: e.tipo, estado: e.estado });

  // ---------- Lista personal: palabras que cada usuario ya sabe ----------
  const DIR_U = path.join(DIR, 'usuarios');
  const archivoDe = u => path.join(DIR_U, crypto.createHash('sha256').update('traductor|' + u).digest('hex').slice(0, 24) + '.json');
  const mias = new Map();
  function misPalabras(u) {
    if (mias.has(u)) return mias.get(u);
    let m = {};
    try { m = JSON.parse(fs.readFileSync(archivoDe(u), 'utf8')).conocidas || {}; } catch (e) { m = {}; }
    mias.set(u, m); return m;
  }
  function guardarMias(u, m) {
    fs.mkdirSync(DIR_U, { recursive: true });
    const f = archivoDe(u), tmp = f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ conocidas: m })); fs.renameSync(tmp, f); mias.set(u, m);
  }
  function conMias(req, r) {
    if (esPublico(req)) return { unicas: r.unicas, cuenta: r.cuenta };
    const m = misPalabras(req.usuario.u);
    if (!Object.keys(m).length) return { unicas: r.unicas, cuenta: r.cuenta };
    const cuenta = { nueva: 0, por_validar: 0, conocida: 0 };
    const unicas = r.unicas.map(x => (m[x.clave] && x.estado !== 'conocida') ? Object.assign({}, x, { estado: 'conocida', mia: true }) : (m[x.clave] ? Object.assign({}, x, { mia: true }) : x));
    for (const x of unicas) cuenta[x.estado]++;
    return { unicas, cuenta };
  }

  app.get('/traductor', (req, res) => res.sendFile(path.join(__dirname, 'traductor.html')));
  app.get('/traductor/:archivo(analizador|memoria|revisor).js', (req, res) => res.type('application/javascript').sendFile(path.join(__dirname, req.params.archivo + '.js')));
  app.get('/api/traductor/estado', acceso(), (req, res) => res.json({
    listo: !!D, error: esAdmin(req) ? error : undefined, rol: req.usuario.rol,
    entradas: D ? D.lexico.entradas.length : 0, pares: D ? D.mem.tamano : 0, estudios: EST.length,
    restantes: restantes(req), limite: limiteDe(req), mias: esPublico(req) ? 0 : Object.keys(misPalabras(req.usuario.u)).length, abierto: ABIERTO
  }));

  // Quién habla y para qué es (26-dic-2026): los dos botones de la página. Lo que no esté en la lista vale como «sin decir».
  const QUIENES = ['hermano', 'hermana'], PARAQUE = ['reunion', 'predicacion', 'mensaje'], elegido = (v, l) => l.includes(String(v || '')) ? String(v) : '';
  app.post('/api/analizar', acceso(), listo, (req, res) => {
    const texto = String((req.body || {}).texto || '').slice(0, 50000);
    if (!texto.trim()) return res.status(400).json({ error: 'Falta el texto.' });
    const r = D.an.analizar(texto), m = conMias(req, r);
    res.json({ total: r.total, cuenta: m.cuenta, unicas: m.unicas, avisos: r.avisos });
  });
  app.post('/api/revisar', acceso(), listo, (req, res) => {
    const texto = String((req.body || {}).texto || '').slice(0, 20000);
    if (!texto.trim()) return res.status(400).json({ error: 'Falta el texto.' });
    const r = D.rev.revisar(texto);
    // 26-dic-2026: además, el repaso del traductor (palabras que nuestras publicaciones no usan, ortografía, concordancia)
    r.observaciones = V3.revisar(texto, D, Traductor.nuevo, { quien: elegido((req.body || {}).quien, QUIENES) }).filter(o => !r.observaciones.some(x => x.encontrado === o.encontrado)).concat(r.observaciones);
    if (esAdmin(req)) return res.json(r);
    const m = esPublico(req) ? {} : misPalabras(req.usuario.u);
    res.json(Object.assign(sinEjemplos(r), { nuevas: r.nuevas.filter(k => !m[k]) }));
  });
  app.post('/api/memoria', acceso(true), listo, (req, res) => {
    const { texto, lado } = req.body || {};
    if (!texto) return res.status(400).json({ error: 'Falta el texto.' });
    res.json(D.mem.buscar(String(texto), { lado: lado === 'gu' ? 'gu' : 'es', k: Math.min(10, Number((req.body || {}).k) || 5) }));
  });
  // ---------- El estudio de la semana (6-dic-2026) ----------
  // Rubén: en la página de traducción, la opción «Usar palabras del estudio de esta semana»; «tener en alguna parte todas las palabras
  // y frases y expresiones claves» del estudio; y el comentario lo escribe siempre el hermano («deben pensar por ellos mismos»).
  // estudios.json trae cada estudio por párrafos, con su pregunta, en los dos idiomas: eso solo lo ve Gemini, como contexto. La página
  // recibe la semana, los números de párrafo y la lista de palabras y expresiones (hasta 4 palabras), nunca el texto (regla R8).
  // La lista la calcula estudio.js; lo que Rubén quita o pone se guarda en estudios_cambios.json y manda sobre la cuenta automática.
  const ARCH_EST = path.join(DIR, 'estudios.json'), ARCH_EST_C = path.join(DIR, 'estudios_cambios.json');
  let EST = [], EST_C = {};
  function cargarEstudios() {
    try { const j = JSON.parse(fs.readFileSync(ARCH_EST, 'utf8')); EST = Array.isArray(j.estudios) ? j.estudios.filter(e => e && e.f && Array.isArray(e.parrafos)) : []; }
    catch (e) { EST = []; }
    console.log(`Traductor: ${EST.length} estudios cargados.`);
  }
  cargarEstudios();
  try { EST_C = JSON.parse(fs.readFileSync(ARCH_EST_C, 'utf8')) || {}; } catch (e) { EST_C = {}; }
  const estudioDeHoy = () => Estudio.deLaSemana(EST, Estudio.hoy());
  const cortas = x => palabrasGu(x.gu) >= 1 && palabrasGu(x.gu) <= 4 && String(x.es).trim().split(/\s+/).length <= 4;
  app.get('/api/estudio', acceso(), listo, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const admin = esAdmin(req), hoyE = estudioDeHoy(), pedido = admin && req.query.f ? EST.find(e => e.f === String(req.query.f)) : null, e = pedido || hoyE;
    if (!e) return res.json({ hay: false, estudios: admin ? EST.length : undefined });
    const i = EST.indexOf(e), c = Estudio.cambiosDe(e, EST_C), corto = x => x ? { f: x.f, semana: x.semana } : null;
    res.json(Object.assign({
      hay: true, f: e.f, semana: e.semana || '', actual: e === hoyE, parrafos: e.parrafos.map(p => p.n),
      terminos: Estudio.lista(e, D, EST_C).filter(cortas).map(x => ({ es: x.es, gu: x.gu, origen: x.origen, n: x.n, nota: x.nota || undefined }))
    }, admin ? { quitados: c.quitar || [], anterior: corto(EST[i - 1]), siguiente: corto(EST[i + 1]) } : {}));
  });
  app.post('/api/estudio', acceso(true), listo, (req, res) => {
    const b = req.body || {}, e = b.f ? EST.find(x => x.f === String(b.f)) : estudioDeHoy();
    if (!e) return res.status(404).json({ error: 'No hay un estudio para esa semana.' });
    const limpiar = x => String(x == null ? '' : x).replace(/\s+/g, ' ').trim(), es = limpiar(b.es), gu = limpiar(b.gu), k = Traductor.nuevo.llave(es);
    if (!k || es.length > 60 || es.split(' ').length > 4) return res.status(400).json({ error: 'Escribe la palabra o expresión en español (hasta 4 palabras).' });
    // se parte de lo que ya hay en la página o, la primera vez, de los cambios que vinieron en estudios.json
    const antes = JSON.stringify(EST_C[e.f] || null), c = JSON.parse(JSON.stringify(Estudio.cambiosDe(e, EST_C))), igual = x => Traductor.nuevo.llave(x) === k;
    // «nota»: el tip de Rubén sobre esa palabra (vacío lo borra). No cambia la lista: solo acompaña a la palabra.
    const nota = limpiar(b.nota).slice(0, 200), ponerNota = () => { c.notas = c.notas || {}; if (nota) c.notas[k] = nota; else delete c.notas[k]; if (!Object.keys(c.notas).length) delete c.notas; };
    if (b.accion === 'nota') ponerNota();
    else { c.quitar = (c.quitar || []).filter(x => !igual(x)); c.poner = c.poner || []; }
    const puesto = (c.poner || []).some(x => igual(x.es));
    if (b.accion === 'nota') { /* ya está */ }
    else if (b.accion === 'poner') {
      if (b.nota !== undefined) ponerNota();
      if (!gu || gu.length > 60 || !soloGu(gu) || palabrasGu(gu) > 4) return res.status(400).json({ error: 'Escribe cómo se dice en gujarati (hasta 4 palabras).' });
      c.poner = c.poner.filter(x => !igual(x.es)); c.poner.unshift({ es, gu, fecha: new Date().toISOString().slice(0, 10) });
      if (c.poner.length > 200) return res.status(400).json({ error: 'La lista de este estudio ya está llena.' });
    } else if (b.accion === 'quitar') { if (puesto) c.poner = c.poner.filter(x => !igual(x.es)); else c.quitar.push(es); }
    else if (b.accion !== 'devolver') return res.status(400).json({ error: 'No entendí qué hacer con esa palabra.' });
    // aunque quede vacío se guarda: «sin cambios» hecho en la página manda sobre los cambios que vinieron en el archivo
    EST_C[e.f] = c;
    try { fs.mkdirSync(DIR, { recursive: true }); const tmp = ARCH_EST_C + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(EST_C)); fs.renameSync(tmp, ARCH_EST_C); }
    catch (err) { const a = JSON.parse(antes); if (a) EST_C[e.f] = a; else delete EST_C[e.f]; return res.status(500).json({ error: 'No se pudo guardar.' }); }
    res.json({ ok: true });
  });
  // Prueba de modelos (3-dic-2026): el cuerpo puede pedir uno de estos (todos Flash, de costo parecido); otro se ignora.
  // La respuesta dice qué modelo contestó y cuántos milisegundos tardó.
  const MODELOS_PRUEBA = new Set(['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash']);
  // Modelos del traductor (3-dic-2026, elección de Rubén tras la prueba: 3.5 Flash-Lite, ~1 s por traducción en vez de ~16 s;
  // si falla, gemini-2.5-flash). TRADUCTOR_MODELOS los cambia sin tocar el código. El evaluador de lectura sigue con GEMINI_MODELS.
  const MODELOS_TRADUCTOR = (process.env.TRADUCTOR_MODELOS || 'gemini-3.5-flash-lite,gemini-2.5-flash').split(',').map(m => m.trim()).filter(Boolean);
  // Modo del traductor (6-dic-2026, Rubén: «el traductor no está usando nuestro léxico»). «nuevo»: el vocabulario validado entra
  // según lo confirme el corpus, Gemini entrega la traducción por oraciones y el programa la compara con el léxico (ver traductor.js).
  // Elección de Rubén tras la prueba en línea del 6-dic (9 textos, tres maneras): el modo nuevo con 3.6 Flash para todos. «Mejor que
  // demore un poquito a tener un dolor de cabeza que nos complique la programación» (8,6 s de promedio contra 1,1 s). El anterior sigue
  // disponible con «modo: anterior» en el cuerpo o TRADUCTOR_MODO=anterior, por si hay que volver; se quita en el próximo cambio.
  // El modo nuevo usa su propia lista de modelos y hace la corrección de vocabulario con el más rápido.
  // «v3» (26-dic-2026, revisión de Fable; medido contra «nuevo»: 93 de 93 puntos de control contra 59, y ninguna oración dañada por su repaso).
  // Para volver atrás: TRADUCTOR_MODO=nuevo en Railway, o cambiar aquí el modo de todos.
  const MODOS = ['v3', 'nuevo', 'anterior'], MODO_DE_TODOS = 'v3';
  const MODO_TRADUCTOR = MODOS.includes(process.env.TRADUCTOR_MODO) ? process.env.TRADUCTOR_MODO : MODO_DE_TODOS;
  const lista = (v, d) => (v || d).split(',').map(m => m.trim()).filter(Boolean);
  const MODELOS_NUEVO = lista(process.env.TRADUCTOR_MODELOS_NUEVO, 'gemini-3.6-flash,gemini-3.5-flash-lite,gemini-2.5-flash');
  const MODELOS_CORRECCION = lista(process.env.TRADUCTOR_MODELOS_CORRECCION, 'gemini-3.5-flash-lite,gemini-3.6-flash');
  app.post('/api/traducir', acceso(), listo, async (req, res) => {
    const texto = String((req.body || {}).texto || '');
    const pedido = String((req.body || {}).modelo || ''), modelo = MODELOS_PRUEBA.has(pedido) ? pedido : undefined, t0 = Date.now();
    // «borrador» (6-dic-2026, idea de Rubén): el gujarati que el hermano ya tiene (de Gemini en su celular u otro traductor). Con él, en vez
    // de traducir desde cero se mejora esa traducción y se explica cada cambio. Solo existe en el modo nuevo.
    const borrador = String((req.body || {}).borrador || '').trim();
    const pm = String((req.body || {}).modo || ''), m0 = MODOS.includes(pm) ? pm : MODO_TRADUCTOR, modo = borrador && m0 === 'anterior' ? 'nuevo' : m0;
    const pc = String((req.body || {}).correccion || ''), modelosCorreccion = MODELOS_PRUEBA.has(pc) ? [pc] : MODELOS_CORRECCION;
    if (!texto.trim()) return res.status(400).json({ error: 'Falta el texto.' });
    const admin = esAdmin(req), u = req.usuario.u, lim = limiteDe(req);
    if (!admin && texto.length > 3000) return res.status(400).json({ error: 'El texto es muy largo: hasta 3000 caracteres por traducción.' });
    if ((req.body || {}).borrador !== undefined && palabrasGu(borrador) < 2) return res.status(400).json({ error: 'Pega el gujarati de la traducción que quieres mejorar.' });
    if (borrador.length > 3000) return res.status(400).json({ error: 'La traducción es muy larga: hasta 3000 caracteres.' });
    if (lim !== null && usados(u) >= lim) return res.status(429).json({ error: `Llegaste al límite de ${lim} traducciones de hoy. Mañana puedes seguir.`, restantes: 0 });
    if (lim !== null) sumar(u, 1);
    try {
      // «estudio: true» (y, si el hermano lo sabe, «parrafo: N»): el traductor recibe el párrafo, su pregunta y las palabras del estudio.
      // Solo el administrador puede pedir el estudio de otra semana («estudio_f»), para probar el que viene.
      const cuerpo = req.body || {}, eSem = (cuerpo.estudio && modo !== 'anterior') ? ((admin && cuerpo.estudio_f && EST.find(x => x.f === String(cuerpo.estudio_f))) || estudioDeHoy()) : null;
      const estudio = eSem ? Estudio.contexto(eSem, D, EST_C, texto, cuerpo.parrafo) : null;
      // «v3» (26-dic-2026) recibe quién habla y para qué es; los otros modos no lo usan.
      const opciones = { quien: elegido(cuerpo.quien, QUIENES), para: elegido(cuerpo.para, PARAQUE), ejemplos: cuerpo.ejemplos === true, reparar: cuerpo.reparar !== false, pensar: String(cuerpo.pensar || '') };
      const r = await Traductor.traducir({ texto, D, generarConModelos, modelo, modelos: modo === 'anterior' ? MODELOS_TRADUCTOR : MODELOS_NUEVO, modo, modelosCorreccion, estudio, borrador, opciones });
      const ms = Date.now() - t0;
      if (admin) return res.json(Object.assign(r, { ms }));
      res.json({
        traduccion: r.traduccion, notas: r.notas,
        terminos: r.terminos.filter(t => palabrasGu(t.gu) <= 4).map(t => ({ es: t.es, gu: t.gu, estado: t.estado, tipo: t.tipo, clase: t.clase })),
        // modo nuevo: la traducción por oraciones (el texto del propio usuario) y la comparación con el léxico (palabras sueltas)
        oraciones: r.oraciones, lexico: r.lexico, modo: r.modo, modelo_correccion: r.modelo_correccion, estudio: r.estudio || null, mejora: r.mejora || null,
        revision: sinEjemplos(r.revision), restantes: restantes(req), modelo: r.modelo, ms, v3: r.v3 || undefined
      });
    } catch (e) {
      if (lim !== null) sumar(u, -1);
      const status = e.status || (e.response && e.response.status);
      if (status === 503 || status === 429) return res.status(503).json({ error: 'Gemini está muy ocupado. Prueba de nuevo en unos segundos.', reintentar: true });
      if (status === 402) { console.error('Traductor: la cuenta de Gemini se quedó sin saldo (402).'); return res.status(503).json({ error: 'El traductor está en pausa: se acabó el saldo de Gemini. Avísale a Rubén.', sin_saldo: true }); }
      console.error('Traductor:', e); res.status(500).json(Object.assign({ error: 'No se pudo traducir.' }, modelo ? { modelo, detalle: status || 'error' } : {}));
    }
  });
  // «¿Qué dice exactamente?» (26-dic-2026; aprobado por Rubén en «Revisión del traductor», d5): el gujarati de vuelta al español, literal,
  // sin que Gemini vea el original. Cuenta como una traducción para quien tenga límite.
  app.post('/api/vuelta', acceso(), listo, async (req, res) => {
    const l = (Array.isArray((req.body || {}).oraciones) ? req.body.oraciones : [(req.body || {}).texto]).map(x => String(x || '').replace(/\s+/g, ' ').trim()).filter(x => palabrasGu(x));
    if (!l.length) return res.status(400).json({ error: 'Falta el texto en gujarati.' });
    if (l.length > 60 || l.join(' ').length > 6000) return res.status(400).json({ error: 'El texto es muy largo.' });
    const u = req.usuario.u, lim = limiteDe(req), t0 = Date.now();
    if (lim !== null && usados(u) >= lim) return res.status(429).json({ error: `Llegaste al límite de ${lim} traducciones de hoy. Mañana puedes seguir.`, restantes: 0 });
    if (lim !== null) sumar(u, 1);
    try { const r = await V3.vuelta({ oraciones: l, generarConModelos, modelos: MODELOS_NUEVO, N: Traductor.nuevo }); res.json(Object.assign(r, { restantes: restantes(req), ms: Date.now() - t0 })); }
    catch (e) {
      if (lim !== null) sumar(u, -1);
      const status = e.status || (e.response && e.response.status);
      if (status === 503 || status === 429) return res.status(503).json({ error: 'Gemini está muy ocupado. Prueba de nuevo en unos segundos.', reintentar: true });
      if (status === 402) { console.error('Traductor: la cuenta de Gemini se quedó sin saldo (402).'); return res.status(503).json({ error: 'El traductor está en pausa: se acabó el saldo de Gemini. Avísale a Rubén.', sin_saldo: true }); }
      console.error('Traductor, de vuelta:', e); res.status(500).json({ error: 'No se pudo traducir de vuelta.' });
    }
  });
  app.get('/api/lexico', acceso(), listo, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase(), estado = String(req.query.estado || '');
    if (!q && !estado) return res.status(400).json({ error: 'Falta lo que buscas.' });
    const admin = esAdmin(req);
    const r = D.lexico.entradas.filter(e => (admin || palabrasGu(e.gu) <= 4) && (!estado || e.estado === estado) && (!q || String(e.gu).includes(q) || String(e.es).toLowerCase().includes(q)));
    // 4-dic-2026: primero la palabra exacta, luego las validadas y las más cortas (antes la palabra buscada podía quedar fuera de las 100)
    if (q) { const pe = e => (e.gu === q || String(e.es).toLowerCase() === q ? 0 : 2) + (e.estado === 'validado' ? 0 : 1); r.sort((a, b) => pe(a) - pe(b) || String(a.gu).length - String(b.gu).length); }
    res.json({ total: r.length, entradas: admin ? r.slice(0, 100) : r.slice(0, 100).map(entradaCorta) });
  });
  app.post('/api/lexico', acceso(true), listo, (req, res) => {
    const { id, estado, gu, es, tipo, nota } = req.body || {};
    const ok = ['validado', 'rechazado', 'duda', 'sin_validar'];
    if (estado && !ok.includes(estado)) return res.status(400).json({ error: 'Estado no válido.' });
    let e = id ? D.lexico.entradas.find(x => x.id === id) : null;
    if (id && !e) return res.status(404).json({ error: 'No existe esa entrada.' });
    if (!e) {
      if (!gu || !es) return res.status(400).json({ error: 'Para una entrada nueva hacen falta el gujarati y el español.' });
      e = { id: 'u-' + Date.now().toString(36), tipo: tipo || 'palabra', gu: String(gu).trim(), es: String(es).trim(), estado: 'validado', fuente: 'rubén' };
      D.lexico.entradas.push(e);
    } else {
      if (estado) e.estado = estado;
      if (es) e.es = String(es).trim();
      if (gu) e.gu = String(gu).trim();
    }
    if (nota !== undefined) e.nota = String(nota);
    e.fecha = new Date().toISOString().slice(0, 10);
    try { guardarLexico(); } catch (err) { return res.status(500).json({ error: 'No se pudo guardar el léxico.' }); }
    D.an = Analizador.crear(D.morf, D.lexico); D.rev = Revisor.crear({ lexico: D.lexico, analizador: D.an, memoria: D.mem, libros: V3.LIBROS }); D.idxEs = null; D.idx2 = null;
    res.json({ ok: true, entrada: e });
  });
  // Reglas en línea (3-dic-2026): Rubén registra «no usar X → usar Y» desde la pestaña Léxico. Se guardan en lexico.json
  // del volumen (permanentes), con id «u-r-…»; lexico.py las recoge de /api/lexico/en-linea antes de generar un léxico nuevo.
  const SUFIJOS = '(?:થી|માં|ને|નો|ની|નું|ના|એ|ો|ા|ી|ું|ોને|ોનો|ોની|ોનું|ોના|ોમાં|ોથી)?';
  const escRx = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const soloGu = s => /^[઀-૿‌‍ ]+$/.test(s);
  const reconstruir = () => { D.an = Analizador.crear(D.morf, D.lexico); D.rev = Revisor.crear({ lexico: D.lexico, analizador: D.an, memoria: D.mem, libros: V3.LIBROS }); D.idxEs = null; D.idx2 = null; };
  app.get('/api/reglas', acceso(), listo, (req, res) => res.json({ reglas: (D.lexico.reglas || []).map(r => ({ id: r.id, mal: r.mal, bien: r.bien, gravedad: r.gravedad, motivo: r.motivo, fecha: r.fecha || '', en_linea: String(r.id).startsWith('u-r-') })),
    // y las que salieron de contar nuestras publicaciones (26-dic-2026), con sus cuentas
    publicaciones: V3.noUsamos() }));
  app.post('/api/reglas', acceso(true), listo, (req, res) => {
    const b = req.body || {}, limpiar = x => String(x || '').trim().replace(/\s+/g, ' ');
    const mal = limpiar(b.mal), bien = limpiar(b.bien), es = limpiar(b.es).slice(0, 120), motivo = limpiar(b.motivo).slice(0, 300);
    if (!mal || !bien) return res.status(400).json({ error: 'Faltan la palabra que no se usa y la que sí se usa.' });
    if (!soloGu(mal) || !soloGu(bien)) return res.status(400).json({ error: 'Escribe las dos en gujarati.' });
    if (mal === bien) return res.status(400).json({ error: 'Las dos palabras son iguales.' });
    D.lexico.reglas = D.lexico.reglas || [];
    if (D.lexico.reglas.some(r => r.mal === mal)) return res.status(409).json({ error: `Ya hay una regla para ${mal}.` });
    const hoy = new Date().toISOString().slice(0, 10), sello = Date.now().toString(36);
    const regla = { id: 'u-r-' + sello, mal, patron: escRx(mal) + SUFIJOS, bien: [bien], gravedad: b.gravedad === 'prohibido' ? 'prohibido' : 'preferido',
      motivo: motivo || `En la congregación se dice ${bien}${es ? ' («' + es + '»)' : ''}.`, fuente: 'rubén (en línea)', fecha: hoy };
    const entrada = es ? { id: 'u-' + sello, tipo: bien.includes(' ') ? 'frase_adverbial' : 'palabra', gu: bien, es, estado: 'validado', fuente: 'rubén', fecha: hoy, nota: `En vez de ${mal}.` } : null;
    D.lexico.reglas.push(regla); if (entrada) D.lexico.entradas.push(entrada);
    try { guardarLexico(); } catch (err) {
      D.lexico.reglas.pop(); if (entrada) D.lexico.entradas.pop();
      return res.status(500).json({ error: 'No se pudo guardar la regla.' });
    }
    reconstruir();
    res.json({ ok: true, regla, entrada });
  });
  app.post('/api/reglas/quitar', acceso(true), listo, (req, res) => {
    const id = String((req.body || {}).id || '');
    if (!id.startsWith('u-r-')) return res.status(400).json({ error: 'Solo se pueden quitar las reglas agregadas en línea.' });
    const i = (D.lexico.reglas || []).findIndex(r => r.id === id);
    if (i < 0) return res.status(404).json({ error: 'No existe esa regla.' });
    const [quitada] = D.lexico.reglas.splice(i, 1);
    try { guardarLexico(); } catch (err) { D.lexico.reglas.splice(i, 0, quitada); return res.status(500).json({ error: 'No se pudo guardar.' }); }
    reconstruir();
    res.json({ ok: true });
  });
  // Lo agregado o cambiado en línea (reglas y entradas, nunca oraciones del corpus), para que lexico.py lo junte con el
  // léxico de la PC antes de generar uno nuevo: así subir un lexico.json no borra lo hecho en la página.
  app.get('/api/lexico/en-linea', listo, (req, res) => res.json({
    generado: new Date().toISOString(),
    reglas: (D.lexico.reglas || []).filter(r => String(r.id).startsWith('u-r-')),
    // de las frases largas (más de 4 palabras, que el público no ve en el léxico) solo va el estado, no el texto
    entradas: D.lexico.entradas.filter(e => e.fecha || String(e.id).startsWith('u-')).map(e => (String(e.id).startsWith('u-') || palabrasGu(e.gu) <= 4)
      ? { id: e.id, tipo: e.tipo, gu: e.gu, es: e.es, estado: e.estado, nota: e.nota, fuente: e.fuente, fecha: e.fecha } : { id: e.id, estado: e.estado, fecha: e.fecha })
  }));
  const conCuenta = (req, res, next) => esPublico(req) ? res.status(403).json({ error: 'La lista personal necesita una cuenta.' }) : next();
  app.get('/api/mis-palabras', acceso(), conCuenta, (req, res) => { const m = misPalabras(req.usuario.u); res.json({ total: Object.keys(m).length, palabras: Object.keys(m) }); });
  app.post('/api/mis-palabras', acceso(), conCuenta, (req, res) => {
    const { clave, quitar } = req.body || {};
    const k = String(clave || '').trim();
    if (!k || k.length > 60 || !/^[઀-૿]+$/.test(k)) return res.status(400).json({ error: 'Palabra no válida.' });
    const m = Object.assign({}, misPalabras(req.usuario.u));
    if (quitar) delete m[k]; else m[k] = hoy();
    if (Object.keys(m).length > 20000) return res.status(400).json({ error: 'Tu lista ya está llena.' });
    try { guardarMias(req.usuario.u, m); } catch (e) { return res.status(500).json({ error: 'No se pudo guardar tu lista.' }); }
    res.json({ ok: true, total: Object.keys(m).length });
  });
  // ---------- «Para curiosos» (4-dic-2026): Rubén corrige él mismo las listas del curso ----------
  // El curso (piensaengujarati.com/curiosos.html) trae sus cuatro listas en data/curiosos.json. Aquí se guardan solo los
  // cambios que Rubén hace en la pestaña «Para curiosos» de esta página (significado y ejemplo), en DATA_DIR/curiosos_cambios.json.
  // Lectura libre (el curso los junta al abrir la sección); escritura solo del administrador. No lleva oraciones del corpus.
  const ARCH_CUR = path.join(DIR, 'curiosos_cambios.json'), LISTAS_CUR = new Set(['palabras', 'verbos', 'frases', 'conectores']);
  let CUR = {};
  try { CUR = JSON.parse(fs.readFileSync(ARCH_CUR, 'utf8')) || {}; } catch (e) { CUR = {}; }
  app.get('/api/curiosos', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ cambios: CUR }); });
  app.post('/api/curiosos', acceso(true), (req, res) => {
    const b = req.body || {}, lista = String(b.lista || ''), gu = String(b.gu || '').trim();
    if (!LISTAS_CUR.has(lista) || !gu || gu.length > 80) return res.status(400).json({ error: 'Falta la lista o la palabra.' });
    const clave = lista + '|' + gu, limpiar = (x, n) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, n);
    const antes = CUR[clave];
    if (b.quitar) delete CUR[clave];
    else {
      const c = { es: limpiar(b.es, 200), ej: limpiar(b.ej, 300), et: limpiar(b.et, 300), ek: limpiar(b.ek, 80), fecha: new Date().toISOString().slice(0, 10) };
      if (!c.es && !c.ej && !c.et) return res.status(400).json({ error: 'No hay nada que guardar.' });
      if (c.ek && !c.ej.includes(c.ek)) return res.status(400).json({ error: 'Lo resaltado tiene que estar dentro del ejemplo.' });
      CUR[clave] = c;
    }
    try { fs.mkdirSync(DIR, { recursive: true }); const tmp = ARCH_CUR + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(CUR)); fs.renameSync(tmp, ARCH_CUR); }
    catch (e) { if (antes) CUR[clave] = antes; else delete CUR[clave]; return res.status(500).json({ error: 'No se pudo guardar.' }); }
    res.json({ ok: true, cambio: CUR[clave] || null });
  });
  app.get('/api/lexico/descargar', acceso(true), listo, (req, res) => res.json(D.lexico));
  app.post('/api/datos/:nombre', acceso(true), express.raw({ type: '*/*', limit: '40mb' }), (req, res) => {
    const n = req.params.nombre;
    if (!ARCHIVOS.includes(n) && !OPCIONALES.includes(n)) return res.status(400).json({ error: 'Solo se aceptan: ' + ARCHIVOS.concat(OPCIONALES).join(', ') });
    try {
      const txt = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
      const j = JSON.parse(txt);
      if (n === 'estudios.json' && !Array.isArray(j.estudios)) throw new Error('sin estudios');
      fs.mkdirSync(DIR, { recursive: true });
      const tmp = path.join(DIR, n + '.tmp'); fs.writeFileSync(tmp, txt); fs.renameSync(tmp, path.join(DIR, n));
    } catch (e) { return res.status(400).json({ error: 'El archivo no es un JSON válido o no se pudo guardar.' }); }
    if (n === 'estudios.json') cargarEstudios(); else cargar();
    res.json({ ok: true, listo: !!D, detalle: error, estudios: EST.length });
  });
};
