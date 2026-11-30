'use strict';
// rutas.js (Claude, 30-nov-2026) - Rutas privadas del traductor ES -> GU.
// Se registran desde server.js con: require('./traductor/rutas')(app, { generarConModelos, verificarAcceso });
// Los datos (morfologia.json, lexico.json, memoria.json) viven en DATA_DIR (volumen de Railway), NUNCA en el repo.
const fs = require('fs'), path = require('path'), express = require('express');
const Analizador = require('./analizador'), Memoria = require('./memoria'), Revisor = require('./revisor'), Traductor = require('./traductor');
const ARCHIVOS = ['morfologia.json', 'lexico.json', 'memoria.json'];
module.exports = function (app, { generarConModelos, verificarAcceso }) {
  const DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'datos_privados');
  let D = null, error = null;
  function cargar() {
    try {
      const leer = n => JSON.parse(fs.readFileSync(path.join(DIR, n), 'utf8'));
      const morf = leer('morfologia.json'), lexico = leer('lexico.json'), memoria = leer('memoria.json');
      const an = Analizador.crear(morf, lexico), mem = Memoria.crear(memoria);
      D = { morf, lexico, an, mem, rev: Revisor.crear({ lexico, analizador: an, memoria: mem }) };
      error = null;
      console.log(`Traductor: datos cargados (${lexico.entradas.length} entradas, ${memoria.length} pares).`);
    } catch (e) { D = null; error = e.code === 'ENOENT' ? 'Faltan los archivos de datos en ' + DIR : e.message; console.log('Traductor sin datos: ' + error); }
  }
  cargar();
  const listo = (req, res, next) => D ? next() : res.status(503).json({ error: 'El traductor todavía no tiene sus datos.', detalle: error });
  const guardarLexico = () => { const tmp = path.join(DIR, 'lexico.json.tmp'); fs.writeFileSync(tmp, JSON.stringify(D.lexico)); fs.renameSync(tmp, path.join(DIR, 'lexico.json')); };

  app.get('/traductor', (req, res) => res.sendFile(path.join(__dirname, 'traductor.html')));
  app.get('/traductor/:archivo(analizador|memoria|revisor).js', (req, res) => res.type('application/javascript').sendFile(path.join(__dirname, req.params.archivo + '.js')));
  app.get('/api/traductor/estado', verificarAcceso, (req, res) => res.json({ listo: !!D, error, entradas: D ? D.lexico.entradas.length : 0, pares: D ? D.mem.tamano : 0 }));

  app.post('/api/analizar', verificarAcceso, listo, (req, res) => {
    const texto = String((req.body || {}).texto || '').slice(0, 50000);
    if (!texto.trim()) return res.status(400).json({ error: 'Falta el texto.' });
    const r = D.an.analizar(texto);
    res.json({ total: r.total, cuenta: r.cuenta, unicas: r.unicas, avisos: r.avisos });
  });
  app.post('/api/revisar', verificarAcceso, listo, (req, res) => {
    const texto = String((req.body || {}).texto || '').slice(0, 20000);
    if (!texto.trim()) return res.status(400).json({ error: 'Falta el texto.' });
    res.json(D.rev.revisar(texto));
  });
  app.post('/api/memoria', verificarAcceso, listo, (req, res) => {
    const { texto, lado } = req.body || {};
    if (!texto) return res.status(400).json({ error: 'Falta el texto.' });
    res.json(D.mem.buscar(String(texto), { lado: lado === 'gu' ? 'gu' : 'es', k: Math.min(10, Number((req.body || {}).k) || 5) }));
  });
  app.post('/api/traducir', verificarAcceso, listo, async (req, res) => {
    const texto = String((req.body || {}).texto || '');
    if (!texto.trim()) return res.status(400).json({ error: 'Falta el texto.' });
    try { res.json(await Traductor.traducir({ texto, D, generarConModelos })); }
    catch (e) {
      const status = e.status || (e.response && e.response.status);
      if (status === 503 || status === 429) return res.status(503).json({ error: 'Gemini está muy ocupado. Prueba de nuevo en unos segundos.', reintentar: true });
      console.error('Traductor:', e); res.status(500).json({ error: 'No se pudo traducir.' });
    }
  });
  app.get('/api/lexico', verificarAcceso, listo, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase(), estado = String(req.query.estado || '');
    if (!q && !estado) return res.status(400).json({ error: 'Falta lo que buscas.' });
    const r = D.lexico.entradas.filter(e => (!estado || e.estado === estado) && (!q || String(e.gu).includes(q) || String(e.es).toLowerCase().includes(q)));
    res.json({ total: r.length, entradas: r.slice(0, 100) });
  });
  app.post('/api/lexico', verificarAcceso, listo, (req, res) => {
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
    D.an = Analizador.crear(D.morf, D.lexico); D.rev = Revisor.crear({ lexico: D.lexico, analizador: D.an, memoria: D.mem }); D.idxEs = null;
    res.json({ ok: true, entrada: e });
  });
  app.get('/api/lexico/descargar', verificarAcceso, listo, (req, res) => res.json(D.lexico));
  app.post('/api/datos/:nombre', verificarAcceso, express.raw({ type: '*/*', limit: '40mb' }), (req, res) => {
    const n = req.params.nombre;
    if (!ARCHIVOS.includes(n)) return res.status(400).json({ error: 'Solo se aceptan: ' + ARCHIVOS.join(', ') });
    try {
      const txt = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
      JSON.parse(txt);
      fs.mkdirSync(DIR, { recursive: true });
      const tmp = path.join(DIR, n + '.tmp'); fs.writeFileSync(tmp, txt); fs.renameSync(tmp, path.join(DIR, n));
    } catch (e) { return res.status(400).json({ error: 'El archivo no es un JSON válido o no se pudo guardar.' }); }
    cargar();
    res.json({ ok: true, listo: !!D, detalle: error });
  });
};