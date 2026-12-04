const express = require('express');
const cors = require('cors');
const { GoogleGenAI } = require('@google/genai');

const app = express();
const PORT = process.env.PORT || 3000;

// =====================================================================
// CONFIGURACIÓN DE SEGURIDAD
// =====================================================================
app.use(cors({
    origin: [
        "https://rubenbhai.github.io",
        "https://piensaengujarati.com",
        "https://www.piensaengujarati.com",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
        "null"
    ]
}));

app.use(express.json({ limit: '10mb' }));

// =====================================================================
// GEMINI API
// =====================================================================
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// =====================================================================
// LISTA DE ACCESO
// =====================================================================
const USUARIOS_AUTORIZADOS = JSON.parse(process.env.USUARIOS_JSON || "{}");
console.log(`Usuarios cargados: ${Object.keys(USUARIOS_AUTORIZADOS).length}`);

// =====================================================================
// MIDDLEWARE DE AUTENTICACIÓN (comentado - acceso libre)
// =====================================================================
function verificarAcceso(req, res, next) {
    const token = req.headers['x-access-token'];
    if (!token || token !== process.env.ACCESS_TOKEN) {
        return res.status(401).json({ error: "No autorizado." });
    }
    next();
}

// =====================================================================
// HELPER: Reintentos con espera progresiva para errores 503 de Gemini
// =====================================================================
function esperar(ms) {
    return new Promise(function(resolve) { setTimeout(resolve, ms); });
}

// Modelos en orden de preferencia; si uno no existe o no acepta la petición (400/403/404), se prueba el siguiente.
const MODELOS = (process.env.GEMINI_MODELS || 'gemini-3.8-flash,gemini-2.5-flash').split(',').map(function(m){ return m.trim(); }).filter(Boolean);

// 3-dic-2026: `modelos` (opcional) cambia la lista solo para esa llamada (prueba de modelos del traductor) y la respuesta
// dice en `modeloUsado` qué modelo contestó.
async function generarConModelos(peticion, modelos) {
    let ultimoError;
    for (const modelo of (Array.isArray(modelos) && modelos.length ? modelos : MODELOS)) {
        try {
            const respuesta = await generarConReintentos(Object.assign({}, peticion, { model: modelo }));
            try { respuesta.modeloUsado = modelo; } catch (e) {}
            return respuesta;
        } catch (error) {
            ultimoError = error;
            const status = error.status || (error.response && error.response.status);
            if (status === 400 || status === 403 || status === 404) {
                console.log(`Modelo ${modelo} no disponible (${status}); pruebo el siguiente.`);
                continue;
            }
            throw error;
        }
    }
    throw ultimoError;
}

async function generarConReintentos(peticion, maxIntentos = 4) {
    let ultimoError;
    for (let intento = 1; intento <= maxIntentos; intento++) {
        try {
            return await ai.models.generateContent(peticion);
        } catch (error) {
            ultimoError = error;
            const status = error.status || (error.response && error.response.status);
            const esTemporal = status === 503 || status === 429 || status === 500;
            if (!esTemporal || intento === maxIntentos) {
                throw error;
            }
            const espera = 500 * Math.pow(2, intento - 1);
            console.log(`Gemini ${status} (intento ${intento}/${maxIntentos}). Reintentando en ${espera}ms...`);
            await esperar(espera);
        }
    }
    throw ultimoError;
}

// =====================================================================
// RUTAS
// =====================================================================
app.get('/', (req, res) => {
    res.send('🎭 El Servidor del Teatro de Gujarati está activo y listo, Bhai.');
});

app.post('/api/login', (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
        return res.status(400).json({ acceso: false, mensaje: "Faltan datos de ingreso." });
    }
    const usuarioClave = username.toLowerCase().trim();
    const passwordLimpia = password.trim();

    if (USUARIOS_AUTORIZADOS[usuarioClave] && USUARIOS_AUTORIZADOS[usuarioClave] === passwordLimpia) {
        return res.json({ acceso: true, mensaje: "¡Acceso concedido!", token: process.env.ACCESS_TOKEN });
    } else {
        return res.status(401).json({ acceso: false, mensaje: "Usuario o contraseña incorrectos." });
    }
});

app.post('/api/evaluar-audio', async (req, res) => {
    const { audioBase64, mimeType, fraseObjetivo } = req.body;

    if (!audioBase64 || !fraseObjetivo) {
        return res.status(400).json({ error: "Datos multimedia incompletos o corruptos." });
    }

    const promptPedagogico = `
        Eres un tutor nativo de Gujarati y experto en fonética. Escucha el audio adjunto.
        El alumno está intentando pronunciar exactamente esta frase: "${fraseObjetivo}".
        Compara su voz con el estándar nativo y devuélveme ESTRICTAMENTE un objeto JSON con esta estructura:
        {
          "nota": (un número entero del 1 al 10 según su precisión),
          "transcripcion": (lo que lograste entender de su pronunciación, SIEMPRE escrito en escritura gujarati (ગુજરાતી લિપિ). NUNCA uses letras latinas, romanización ni transliteración. Si no logras entender palabras gujarati claras, escribe en gujarati lo más cercano a los sonidos que escuchaste),
          "consejo": (un tip corto, empático y práctico en español para mejorar su acento)
        }
        REGLA ABSOLUTA: el campo "transcripcion" debe estar 100% en escritura gujarati (nunca romanizado). El campo "consejo" va en español.
    `;

    try {
        const response = await generarConModelos({
            contents: [
                {
                    role: "user",
                    parts: [
                        { text: promptPedagogico },
                        { inlineData: { mimeType: mimeType || "audio/webm", data: audioBase64 } }
                    ]
                }
            ],
            config: { responseMimeType: "application/json" }
        });

        let iaTexto = response.text;
        iaTexto = iaTexto.replace(/```json/gi, "").replace(/```/g, "").trim();
        const inicio = iaTexto.indexOf('{');
        const fin = iaTexto.lastIndexOf('}');
        if (inicio !== -1 && fin !== -1 && fin > inicio) {
            iaTexto = iaTexto.substring(inicio, fin + 1);
        }

        res.json(JSON.parse(iaTexto));

    } catch (error) {
        console.error("Error en el motor de IA:", error);
        const status = error.status || (error.response && error.response.status);
        if (status === 503 || status === 429) {
            return res.status(503).json({
                error: "El evaluador está muy ocupado en este momento. Espera unos segundos e intenta de nuevo.",
                reintentar: true
            });
        }
        res.status(500).json({ error: "Error interno procesando la voz en el servidor." });
    }
});

// =====================================================================
// TRADUCTOR ES -> GU (rutas privadas, con token; datos en DATA_DIR)
// =====================================================================
require('./traductor/rutas')(app, { generarConModelos, verificarAcceso });

app.listen(PORT, () => {
    console.log(`Servidor corriendo con éxito en el puerto ${PORT}`);
});
