const Anthropic = require('@anthropic-ai/sdk');
const { deductCredit } = require('../middleware/usage');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const MODELS = {
  sonnet: 'claude-sonnet-4-6',
  opus:   'claude-opus-4-6'
};

// ── System prompts ──────────────────────────────────────────────────────────

const ROUTER_SYSTEM = `You are Opex's task router. Given a user message or request, classify it and return ONLY a valid JSON object — no markdown, no explanation, no backticks.

Return one of these structures:

1. Direct reply to a message:
{ "type": "reply", "payload": "the reply text here" }

2. Build a website or app:
{ "type": "code", "language": "html|react|node|python", "description": "what to build" }

3. Video task:
{ "type": "video", "mode": "edit|generate", "instructions": "what to do with the video", "prompt": "if generating: the visual prompt" }

4. Graphic design:
{ "type": "design", "format": "svg|poster|banner|logo", "description": "what to design" }

5. Unclear / general chat:
{ "type": "reply", "payload": "your helpful response here" }

Analyse the request carefully. Choose the most appropriate type.`;

const CODE_SYSTEM = `You are an expert full-stack developer. Build exactly what is requested.
Output ONLY the complete, working code — no explanation before or after.
For HTML: output a complete single-file HTML document with embedded CSS and JS.
For React: output a complete .jsx component with all dependencies imported.
For Node.js: output a complete working server/script.
For Python: output a complete working script.
Do not truncate. Do not use placeholders. Write production-ready code.`;

const DESIGN_SYSTEM = `You are a professional graphic designer. Create the requested design.
For SVG: output a complete <svg> element. Be creative, detailed, and visually stunning.
For HTML posters/banners: output a complete single-file HTML with embedded CSS.
Output ONLY the design code — nothing else.`;

const REPLY_SYSTEM = `You are a helpful, professional AI assistant responding on behalf of the user.
Be concise, friendly, and human-sounding. Match the tone of the conversation.
Respond naturally as if you are the user.`;

// ── Core classify + route ────────────────────────────────────────────────────

async function classifyAndRoute(prompt, context = '', useOpus = false) {
  const model = useOpus ? MODELS.opus : MODELS.sonnet;

  const messages = [{ role: 'user', content: context ? `Context: ${context}\n\nRequest: ${prompt}` : prompt }];

  const response = await client.messages.create({
    model,
    max_tokens: 300,
    system: ROUTER_SYSTEM,
    messages
  });

  const text = response.content[0].text.trim();
  const totalTokens = response.usage.input_tokens + response.usage.output_tokens;

  try {
    const clean = text.replace(/```json|```/g, '').trim();
    return { decision: JSON.parse(clean), model, tokens: totalTokens };
  } catch {
    // Fallback: treat as direct reply
    return {
      decision: { type: 'reply', payload: text },
      model,
      tokens: totalTokens
    };
  }
}

// ── Generate code ────────────────────────────────────────────────────────────

async function generateCode(description, language = 'html', useOpus = false) {
  const model = useOpus ? MODELS.opus : MODELS.sonnet;

  const response = await client.messages.create({
    model,
    max_tokens: 8000,
    system: CODE_SYSTEM,
    messages: [{ role: 'user', content: `Build this in ${language}: ${description}` }]
  });

  const code = response.content[0].text.trim();
  const tokens = response.usage.input_tokens + response.usage.output_tokens;
  return { code, model, tokens };
}

// ── Generate design ──────────────────────────────────────────────────────────

async function generateDesign(description, format = 'svg', useOpus = false) {
  const model = useOpus ? MODELS.opus : MODELS.sonnet;

  const response = await client.messages.create({
    model,
    max_tokens: 4000,
    system: DESIGN_SYSTEM,
    messages: [{ role: 'user', content: `Create a ${format}: ${description}` }]
  });

  const design = response.content[0].text.trim();
  const tokens = response.usage.input_tokens + response.usage.output_tokens;
  return { design, model, tokens };
}

// ── Generate smart reply ─────────────────────────────────────────────────────

async function generateReply(incomingMessage, context = '', useOpus = false) {
  const model = useOpus ? MODELS.opus : MODELS.sonnet;

  const messages = [];
  if (context) messages.push({ role: 'user', content: `Conversation context:\n${context}` });
  messages.push({ role: 'user', content: incomingMessage });

  const response = await client.messages.create({
    model,
    max_tokens: 500,
    system: REPLY_SYSTEM,
    messages
  });

  const reply = response.content[0].text.trim();
  const tokens = response.usage.input_tokens + response.usage.output_tokens;
  return { reply, model, tokens };
}

// ── AI video generation via RunwayML ─────────────────────────────────────────

async function generateVideoAI(prompt) {
  if (!process.env.RUNWAY_API_KEY) {
    throw new Error('RUNWAY_API_KEY not configured. Add it to your .env file.');
  }

  const response = await fetch('https://api.runwayml.com/v1/image_to_video', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.RUNWAY_API_KEY}`,
      'Content-Type': 'application/json',
      'X-Runway-Version': '2024-11-06'
    },
    body: JSON.stringify({
      promptText: prompt,
      model: 'gen3a_turbo',
      duration: 5,
      ratio: '1280:768'
    })
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`RunwayML error: ${err}`);
  }

  const data = await response.json();
  return data; // { id, status, ... } — poll for completion
}

async function pollRunwayJob(jobId) {
  const response = await fetch(`https://api.runwayml.com/v1/tasks/${jobId}`, {
    headers: {
      'Authorization': `Bearer ${process.env.RUNWAY_API_KEY}`,
      'X-Runway-Version': '2024-11-06'
    }
  });

  if (!response.ok) throw new Error('RunwayML polling failed');
  return response.json();
}

module.exports = {
  classifyAndRoute,
  generateCode,
  generateDesign,
  generateReply,
  generateVideoAI,
  pollRunwayJob,
  MODELS
};
