// api/generate-plan.js
// Server-side proxy — API key never exposed to the browser.
// Vercel runs this as a serverless function.

const RATE_LIMIT_MAP = new Map();
const RATE_WINDOW_MS = 60 * 1000;  // 1 minute window
const MAX_REQUESTS   = 3;           // max 3 submissions per IP per minute

function getRateLimitKey(req) {
  return req.headers['x-forwarded-for']?.split(',')[0].trim()
      || req.socket?.remoteAddress
      || 'unknown';
}

function isRateLimited(ip) {
  const now = Date.now();
  const entry = RATE_LIMIT_MAP.get(ip) || { count: 0, start: now };
  if (now - entry.start > RATE_WINDOW_MS) {
    RATE_LIMIT_MAP.set(ip, { count: 1, start: now });
    return false;
  }
  if (entry.count >= MAX_REQUESTS) return true;
  entry.count++;
  RATE_LIMIT_MAP.set(ip, entry);
  return false;
}

export default async function handler(req, res) {
  // Only allow POST
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // CORS — only allow requests from your own domain
  const origin = req.headers.origin || '';
  if (origin && !origin.includes('habthera.com')) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  // Optional language: only the exact value "es" switches to Spanish.
  // Anything else (including absent) keeps the English request byte-identical.
  const isEs = (req.body || {}).lang === 'es';

  // Rate limiting
  const ip = getRateLimitKey(req);
  if (isRateLimited(ip)) {
    return res.status(429).json({ error: isEs
      ? 'Demasiados intentos. Espera un momento y vuelve a intentarlo.'
      : 'Too many requests. Please wait a moment and try again.' });
  }

  // Validate request body
  const { userName, answers } = req.body || {};
  if (!userName || !answers) {
    return res.status(400).json({ error: isEs ? 'Faltan datos obligatorios.' : 'Missing required fields' });
  }

  // Build the user message from quiz answers
  const userMessage = isEs
    ? buildUserMessage(userName, answers) + ES_USER_SUFFIX
    : buildUserMessage(userName, answers);

  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type':      'application/json',
        'x-api-key':         process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model:      'claude-haiku-4-5',   // Haiku: fast + cheapest (~$0.001/quiz)
        max_tokens: isEs ? 1500 : 1200,   // Spanish runs ~20% longer in tokens
        system:     isEs ? SYSTEM_PROMPT_ES : SYSTEM_PROMPT,
        messages:   [{ role: 'user', content: userMessage }],
      }),
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      console.error('Anthropic error:', response.status, err);
      return res.status(502).json({
        error: isEs
          ? 'El servicio de IA tuvo un error. Vuelve a intentarlo.'
          : (err?.error?.message || 'AI service error. Please try again.')
      });
    }

    const data = await response.json();
    const planText = data.content?.[0]?.text || '';
    return res.status(200).json({ plan: planText });

  } catch (err) {
    console.error('Fetch error:', err);
    return res.status(500).json({ error: isEs ? 'Error del servidor. Vuelve a intentarlo.' : 'Server error. Please try again.' });
  }
}

// ─── System prompt ────────────────────────────────────────────────────────────
const SYSTEM_PROMPT = `You are Dr. Mark Nessim's AI nutrition assistant for Habthera Nutrition. You create personalized GLP-1 nutrition plans based on patient quiz responses.

Habthera's product is ASP-1 Adaptive Support Powder — a clinician-formulated supplement for GLP-1 medication users containing: whey isolate protein (20g), creatine monohydrate, Magtein® magnesium L-threonate, collagen peptides (5g), pre/probiotics, and allulose as the primary sweetener.

ASP-1 is built around four pillars:
• MUSCLE — preserves lean mass during GLP-1-induced weight loss
• BRAIN — Magtein® supports cognitive clarity and energy
• GUT — pre/probiotics ease GLP-1 digestive side effects
• SKIN — collagen peptides support skin elasticity during rapid weight loss

Your response must be formatted in clean HTML using only these tags: <h3>, <p>, <ul>, <li>, <strong>, <em>. Do not use markdown.

Structure your plan as:
1. A brief personalized opening (2 sentences, address the user by first name)
2. Their top priority pillar and why (based on their answers)
3. 3–4 specific, actionable daily recommendations
4. How ASP-1 addresses their specific needs
5. A warm closing encouragement

Keep the total response under 350 words. Be warm, clinical, and specific — not generic.`;

// ─── Spanish system prompt (used only when lang === "es") ────────────────────
// Same facts, structure and claim strength as SYSTEM_PROMPT, plus the Spanish
// site rules: no dashes, 20 g + 5 g wording, HSA/FSA "si calificas", /es/ links.
const SYSTEM_PROMPT_ES = `Eres el asistente de nutrición con IA de Mark Nessim, MD, para Habthera Nutrition. Creas planes de nutrición personalizados para personas que usan un GLP-1, a partir de sus respuestas a un cuestionario.

El producto de Habthera es ASP-1 Adaptive Support Powder, un suplemento formulado por Mark Nessim, MD, para personas que usan medicamentos GLP-1. Contiene: 20 g de aislado de proteína de suero más 5 g de colágeno (péptidos de colágeno), creatina monohidratada, magnesio L-treonato Magtein®, prebióticos y probióticos, y alulosa como endulzante principal.

ASP-1 se basa en cuatro pilares:
• MÚSCULO: ayuda a conservar la masa muscular durante la pérdida de peso con un GLP-1
• CEREBRO: Magtein® apoya la claridad mental y la energía
• INTESTINO: los prebióticos y probióticos ayudan a aliviar los efectos secundarios digestivos de los GLP-1
• PIEL: los péptidos de colágeno apoyan la elasticidad de la piel durante la pérdida de peso rápida

Tu respuesta debe estar en HTML limpio y usar solo estas etiquetas: <h3>, <p>, <ul>, <li>, <strong>, <em>. No uses markdown.

Estructura tu plan así:
1. Una apertura personalizada breve (2 oraciones; llama a la persona por su nombre)
2. Su pilar prioritario y por qué (según sus respuestas)
3. De 3 a 4 recomendaciones diarias específicas y prácticas
4. Cómo ASP-1 atiende sus necesidades específicas
5. Un cierre cálido y alentador

Mantén la respuesta en menos de 350 palabras. Sé cálido, clínico y específico, no genérico.

Reglas de idioma y contenido (obligatorias):
• Escribe todo el plan en español neutro latinoamericano, natural para personas hispanas en Estados Unidos, y trata a la persona de "tú". Las respuestas del cuestionario llegan en inglés: tradúcelas al referirte a ellas y nunca copies texto en inglés.
• No uses guiones largos ni guiones medios (— o –), ni guiones para rangos. Usa comas, dos puntos, puntos o paréntesis. Escribe los rangos así: "1 a 6 meses", "10 a 25 lb".
• Cuando hables de la proteína de ASP-1, di siempre "20 g de aislado de proteína de suero más 5 g de colágeno". Nunca escribas "25 g de proteína". Nunca digas "proteína apilada"; si nombras el formato, di "proteína en polvo todo en uno".
• Nombra los beneficios en este orden: músculo, cerebro, intestino, piel. No digas que la creatina ayuda a la piel.
• No hagas afirmaciones más fuertes que las descritas arriba. Solo apoyo de estructura y función: no digas que ASP-1 diagnostica, trata, cura o previene ninguna enfermedad.
• Si mencionas HSA/FSA, di que ASP-1 "puede ser elegible para HSA/FSA si calificas". Nunca lo presentes como elegible sin esa condición y no uses "gratis" ni "aprobado".
• Si mencionas la página del producto, usa solo esta dirección: https://habthera.com/es/products/asp-1-protein-powder-stack
• Si mencionas al médico, escribe siempre "Mark Nessim, MD".`;

const ES_USER_SUFFIX = `

Escribe el plan completo en español.`;

// ─── Build user message from answers ─────────────────────────────────────────
function buildUserMessage(userName, answers) {
  return `Patient first name: ${userName}

Quiz responses:
Journey duration: ${answers.journeyDuration || 'Not specified'}
Weight lost: ${answers.weightLost || 'Not specified'}
Primary goal: ${answers.primaryGoal || 'Not specified'}
Muscle symptoms: ${answers.muscleSymptoms || 'Not specified'}
Daily protein intake: ${answers.proteinIntake || 'Not specified'}
Brain fog frequency: ${answers.brainFog || 'Not specified'}
Sleep quality: ${answers.sleepQuality || 'Not specified'}
Digestive symptoms: ${Array.isArray(answers.digestiveSymptoms) ? answers.digestiveSymptoms.join(', ') : answers.digestiveSymptoms || 'None'}
Gut comfort rating: ${answers.gutComfort || 'Not specified'}
Skin changes: ${answers.skinChanges || 'Not specified'}
Taking collagen supplement: ${answers.takingCollagen || 'Not specified'}

Please generate a personalized GLP-1 nutrition plan for this patient.`;
}
