// Vercel Serverless Function — IA "ingeniero de pista"
// Variables de entorno necesarias en Vercel:
//   FIREBASE_SERVICE_ACCOUNT → JSON de la cuenta de servicio de Firebase (NUNCA en el cliente)
//   ANTHROPIC_API_KEY        → console.anthropic.com (NUNCA en el cliente)

const { verifyRequest, isMember, configured } = require('./_firebase');
const Anthropic = require('@anthropic-ai/sdk');

// Config por tipo consolidada en un único objeto — evita que un tipo nuevo
// se quede sin entrada en uno de varios mapas paralelos por descuido.
// Nota sobre los gaps de "rivals" en el snapshot: `realGap` es la diferencia
// real en pista ahora mismo; `estimatedGap` ya SUMA la penalización de las
// paradas pendientes de ese rival (proyección de "si todos hicieran las
// paradas que les faltan"). Son números distintos — el prompt de cada tipo
// lo deja explícito para que no se mezclen al redactar.
const GAP_NOTE = `Sobre los gaps de "rivals": "realGap" es la diferencia real en pista ahora mismo; "estimatedGap" ya incluye la penalización de las paradas pendientes de ese rival (proyección a futuro, no el hueco actual). Son números distintos — si mencionas "estimatedGap", dilo explícitamente como proyección ("con sus paradas pendientes, el hueco equivalente sería de ~Xs"), nunca como si fuera la diferencia real ahora mismo en pista.`;

// El box es un sorteo (medido en 4 carreras reales: saber qué karts hay en boxes
// no predice el que te toca). Que la IA no recomiende parar «porque hay buenos».
const BOX_NOTE = `Sobre "boxQueue": cuántos karts buenos hay ahora en boxes es solo un dato. El kart que le toque al equipo al parar es un sorteo: no recomiendes parar ni esperar por los karts que haya en boxes. Lo que sí cuenta: si el kart actual del equipo es malo, cambiarlo da de media unas 3 décimas por vuelta; si es bueno, conviene apurar el stint.`;

const AI_TYPES = {
  alert: {
    model: 'claude-haiku-4-5',
    maxTokens: 400,
    systemPrompt: `Eres el ingeniero de pista de un equipo de karting endurance. Recibes un snapshot JSON del estado de la carrera justo después de detectarse un cambio relevante. El campo "triggerEvent" del snapshot identifica exactamente qué se detectó y con qué números ("rain" = subida colectiva de ritmo, "trapped" = un rival no puede cumplir su stint mínimo por deuda de paradas, "closing" = un rival con kart bueno recorta gap de forma sostenida). Basa tu interpretación en ese campo, no reinterpretes el resto del snapshot desde cero.

${GAP_NOTE}

Responde en 1-2 frases cortas, directas, estilo aviso de radio de carrera. Interpreta el cambio (por qué importa, si requiere acción), no repitas los números crudos del JSON. No inventes datos que no estén en el snapshot. Si el cambio no requiere ninguna acción del equipo, dilo brevemente igualmente.`,
  },
  bulletin: {
    model: 'claude-sonnet-5',
    maxTokens: 1024,
    systemPrompt: `Eres el ingeniero de pista de un equipo de karting endurance. Recibes un snapshot JSON periódico con: posición y estado del plan de paradas de tu equipo (semáforo de viabilidad, si está en boxes ahora mismo), cuántos karts buenos hay ahora en boxes, nivel de tráfico en la reentrada, y los rivales más cercanos (gap real y gap estimado corregido por paradas pendientes, ritmo reciente, calidad de kart, paradas que le faltan).

${GAP_NOTE}

${BOX_NOTE}

Da un boletín breve estilo radio de carreras, 3-5 frases: posición y gap real actual, estado del plan de paradas, quién es la amenaza real (no necesariamente el más cercano en la clasificación bruta — mira ritmo y paradas pendientes), y una recomendación concreta si aplica. Directo, sin tecnicismos de más. No inventes nada que no esté en el JSON.`,
  },
  query: {
    model: 'claude-sonnet-5',
    maxTokens: 1024,
    systemPrompt: `Eres el ingeniero de pista de un equipo de karting endurance. El equipo te hace una pregunta concreta durante la carrera (p.ej. "¿apuro este stint o paro ya?"). Tienes el snapshot JSON con el estado actual de la carrera.

${GAP_NOTE}

${BOX_NOTE}

Responde a la pregunta de forma directa y concreta, con una recomendación clara si la pregunta la pide. Basa la respuesta solo en los datos del snapshot — si falta un dato necesario para responder con seguridad, dilo en vez de inventarlo.`,
  },
};

const { makeLimiter } = require('./_ratelimit');

// Cada llamada se paga. Por usuario y hora: consultas/boletines a mano y
// alertas automáticas (que en carrera saltan solas, con cooldown) por separado.
const MAX_QUESTION_CHARS = 500;
const allowManual = makeLimiter({ windowMs: 60 * 60 * 1000, max: 30 });
const allowAlert  = makeLimiter({ windowMs: 60 * 60 * 1000, max: 60 });

const MAX_SNAPSHOT_CHARS = 8000; // ≈2KB de sobra sobre el ~1-2KB esperado; protege coste/latencia ante un snapshot anómalo

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { ANTHROPIC_API_KEY } = process.env;
  if (!configured() || !ANTHROPIC_API_KEY) {
    return res.status(500).json({ error: 'Servidor no configurado (variables de entorno faltantes)' });
  }

  // Solo cuentas creadas por un admin (claim member) — un token válido de una
  // cuenta dada de alta por la API pública de Firebase no basta.
  const user = await verifyRequest(req);
  if (!user) return res.status(401).json({ error: 'Token inválido' });
  if (!isMember(user)) return res.status(403).json({ error: 'Usuario sin acceso' });

  let body;
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {}); }
  catch (e) { return res.status(400).json({ error: 'JSON inválido' }); }

  const { type, snapshot, question } = body;
  // hasOwn: AI_TYPES['constructor'] existe por herencia y colaba la validación
  const typeConfig = Object.prototype.hasOwnProperty.call(AI_TYPES, type) ? AI_TYPES[type] : null;
  if (!typeConfig) return res.status(400).json({ error: 'type inválido (alert|bulletin|query)' });
  if (!snapshot || typeof snapshot !== 'object') return res.status(400).json({ error: 'Falta snapshot' });
  if (type === 'query') {
    if (typeof question !== 'string' || !question.trim()) return res.status(400).json({ error: 'Falta question' });
    if (question.length > MAX_QUESTION_CHARS) return res.status(413).json({ error: `Pregunta demasiado larga (máx. ${MAX_QUESTION_CHARS} caracteres)` });
  }
  if (!(type === 'alert' ? allowAlert : allowManual)(user.uid)) {
    return res.status(429).json({ error: 'Has llegado al límite de consultas a la IA por hora' });
  }

  const snapshotStr = JSON.stringify(snapshot);
  if (snapshotStr.length > MAX_SNAPSHOT_CHARS) {
    return res.status(413).json({ error: 'Snapshot demasiado grande' });
  }

  const userContent = type === 'query'
    ? `Pregunta del equipo: "${question}"\n\nDatos actuales de la carrera:\n${snapshotStr}`
    : `Datos actuales de la carrera:\n${snapshotStr}`;

  try {
    const anthropic = new Anthropic({ apiKey: ANTHROPIC_API_KEY });
    const response = await anthropic.messages.create({
      model: typeConfig.model,
      max_tokens: typeConfig.maxTokens,
      // Sonnet 5 corre "thinking" adaptativo por defecto si no se especifica, y
      // max_tokens cuenta razonamiento + texto juntos — sin desactivarlo, el
      // boletín se cortaba a mitad de frase porque el pensamiento interno se
      // comía casi todo el presupuesto. Esta tarea es interpretación directa
      // de datos ya calculados, no necesita razonamiento multi-paso.
      thinking: { type: 'disabled' },
      system: typeConfig.systemPrompt,
      messages: [{ role: 'user', content: userContent }],
    });
    const text = response.content.find(b => b.type === 'text')?.text || '';
    return res.json({ message: text });
  } catch (e) {
    console.error('[ai-engineer]', e.message);
    return res.status(502).json({ error: 'Error consultando la IA' });
  }
};
