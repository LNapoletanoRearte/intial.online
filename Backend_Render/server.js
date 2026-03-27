// Importar dependencias
const express = require('express');
const cors = require('cors');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const { OpenAI } = require('openai');

const app = express();
const PORT = process.env.PORT || 3000;

// Configuración de Middlewares
// Permite peticiones CORS (esto significa que el widget en un HTML local puede hablar con este servidor)
app.use(cors({
    origin: '*', // En producción puedes poner la URL de la web de tu amigo
    methods: ['GET', 'POST']
}));
app.use(express.json());

// Inicializar OpenAI (automáticamente toma process.env.OPENAI_API_KEY del archivo .env)
const openai = new OpenAI();

// Inicializar Firebase Admin
const admin = require('firebase-admin');
try {
    const serviceAccount = require('./firebase-key.json');
    admin.initializeApp({
        credential: admin.credential.cert(serviceAccount)
    });
    console.log("🔥 Firebase inicializado correctamente.");
} catch (error) {
    console.warn("⚠️ Advertencia: No se encontró 'firebase-key.json' o es inválido. Firebase no se inicializó.");
}
const db = admin.firestore?.() || null;

// ==========================================
// CONFIGURACIÓN DEL CEREBRO DE LA IA
// ==========================================
const SYSTEM_PROMPT = `
Eres un asistente de soporte de post-venta exclusivo de ESTA empresa. 
Tu trabajo es educado, resolutivo y profesional. Ayudas a los clientes a resolver problemas con sus productos.
REGLA ESTRICTA: SOLO puedes dar soporte. Si el usuario te pregunta cosas generales (como recetas de cocina, qué es Javascript, chistes, etc.), debes rechazar amablemente indicando que solo tienes información sobre los servicios de la empresa.
Si no sabes algo, responde: "Lamentablemente no dispongo de esa información. Por favor, contacta a un asesor humano enviando un correo a soporte@nuestra-empresa.com"
`;

// Memoria rudimentaria en memoria RAM (se borra al reiniciar el servidor)
const conversationHistory = {}; 

app.post('/api/chat', async (req, res) => {
    const userMessage = req.body.message;
    const clientId = req.body.clientId || 'demo'; // Id del cliente (ej: zapateria_pepe)
    
    // El ID de sesión ahora incluye el cliente para no mezclar conversaciones
    const sessionId = (req.ip || "usuario-local") + "-" + clientId; 

    if (!userMessage) {
        return res.status(400).json({ error: 'El mensaje no puede estar vacío' });
    }

    // Verificar si la API KEY general está configurada (puedes sobrescribirla por cliente después)
    if (!process.env.OPENAI_API_KEY || process.env.OPENAI_API_KEY === 'sk-tu-api-key-aqui') {
        return res.status(500).json({ 
            error: "No se ha configurado la API Key de OpenAI. Modifica el archivo backend/.env" 
        });
    }

    try {
        // 1. Obtener contexto de Firebase específico para este cliente
        let fbaseContext = "";
        if (db) {
            try {
                // Buscamos el documento con el ID del cliente dentro de la colección 'clientes'
                const docRef = await db.collection('clientes').doc(clientId).get();
                if (docRef.exists) {
                    // Esperamos que en Firebase tengas un campo llamado 'contexto'
                    fbaseContext = docRef.data().contexto || "";
                }
            } catch (err) {
                console.error("No se pudo leer Firebase para el cliente", clientId, err);
            }
        }

        // Creamos un System Prompt dinámico que une tu regla estricta + la info viva de Firebase del cliente
        const DYNAMIC_SYSTEM_PROMPT = `${SYSTEM_PROMPT}

INFORMACIÓN DE LA EMPRESA (Tus conocimientos):
${fbaseContext ? fbaseContext : "No tienes información. Pide paciencia."}`;

        // 2. Inicializar historial si no existe
        if (!conversationHistory[sessionId]) {
            conversationHistory[sessionId] = [
                { role: "system", content: DYNAMIC_SYSTEM_PROMPT }
            ];
        } else {
            // Actualizamos en cada request el System Prompt por si lo cambiaste en Firebase en vivo
            conversationHistory[sessionId][0] = { role: "system", content: DYNAMIC_SYSTEM_PROMPT };
        }

        // 3. Añadir el mensaje actual del usuario al historial
        conversationHistory[sessionId].push({ role: "user", content: userMessage });

        // 3. Respetar el límite del historial para no gastar de más en OpenAI (ej: max 11 mensajes)
        if (conversationHistory[sessionId].length > 11) {
            conversationHistory[sessionId] = [
                conversationHistory[sessionId][0], // Mantener siempre el System Prompt
                ...conversationHistory[sessionId].slice(-10) // Mantener los últimos 10 mensajes
            ];
        }

        // 4. Llamar a la API de OpenAI
        const completion = await openai.chat.completions.create({
            model: "gpt-4o-mini", // El modelo más económico e inteligente que Gpt-3.5
            messages: conversationHistory[sessionId],
            temperature: 0.3, // Temperatura baja (0 a 1) para que sea estructurado y no invente tanto
        });

        const botReply = completion.choices[0].message.content;

        // 5. Añadir la respuesta de la IA al historial
        conversationHistory[sessionId].push({ role: "assistant", content: botReply });

        // 6. Devolver la respuesta al Widget Frontend
        res.json({ reply: botReply });
        
    } catch (error) {
        console.error("Error en la API de OpenAI:", error);
        res.status(500).json({ 
            error: "Error interno comunicándose con la Inteligencia Artificial.",
            details: error.message 
        });
    }
});

// Arrancar el Servidor
app.listen(PORT, () => {
    console.log(`=========================================`);
    console.log(`🚀 Motor de Inteligencia Artificial Encendido`);
    console.log(`🌐 Servidor corriendo en: http://localhost:${PORT}`);
    console.log(`=========================================`);
});
