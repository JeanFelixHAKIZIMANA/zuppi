import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';
import { AI } from './config.js';
import { cleanQuestion } from './games.js';

// Provider: AI_PROVIDER=anthropic|gemini, otherwise whichever key is set (Anthropic first).
export function aiProvider() {
  if (AI.provider === 'anthropic' || AI.provider === 'gemini') return AI.provider;
  if (process.env.ANTHROPIC_API_KEY) return 'anthropic';
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) return 'gemini';
  return null;
}

let anthropic, gemini;

const QUESTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['type', 'text', 'options', 'correct', 'answers'],
  properties: {
    type: { type: 'string', enum: ['mc', 'tf', 'type', 'poll'] },
    text: { type: 'string' },
    options: { type: 'array', items: { type: 'string' } },
    correct: { type: 'array', items: { type: 'integer' } },
    answers: { type: 'array', items: { type: 'string' } },
  },
};
const DRAFT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'questions'],
  properties: { title: { type: 'string' }, questions: { type: 'array', items: QUESTION_SCHEMA } },
};

const SYSTEM = `You write questions for a live quiz game that a host runs on a big screen while players answer on phones.
Rules:
- Question text under 120 characters; options under 60 characters. Plain language a global audience understands.
- Types: "mc" = multiple choice with exactly 4 options and one correct index in "correct"; "tf" = true/false, options ["True","False"], correct [0] for true or [1] for false; "type" = short typed answer, put 1 to 3 accepted spellings in "answers" (single words or short names only); "poll" = opinion question with 2 to 4 options, no correct answer.
- Use empty arrays for fields a type does not use.
- Mostly "mc", with a few "tf" and at most 2 "type". Only use "poll" if asked for opinions.
- Facts must be correct and unambiguous. Vary which option index is correct.
- If source text is given, every question must come from that text only.
- Write in the same language as the topic or source text.`;

function buildPrompt({ topic, text, count, level }) {
  const parts = [];
  if (text) parts.push(`Write ${count} questions based only on this source text:\n<source>\n${text}\n</source>`);
  else parts.push(`Write ${count} questions about this topic: ${topic}`);
  if (level) parts.push(`Audience / difficulty: ${level}`);
  return parts.join('\n\n');
}

async function callModel(prompt) {
  const provider = aiProvider();
  if (!provider) throw new Error('AI drafts are not set up on this server yet.');
  return provider === 'gemini' ? callGemini(prompt) : callClaude(prompt);
}

// Turn raw Gemini errors (JSON blobs) into a sentence a host can act on.
function friendly(e, busy = false) {
  const code = Number(e?.status ?? e?.code);
  if (busy || [429, 500, 502, 503, 504].includes(code)) return new Error('The AI is very busy right now. Please try again in a minute.');
  if (code === 400 || code === 401 || code === 403) return new Error('The AI key on this server was refused. Check GEMINI_API_KEY.');
  return new Error('The AI could not draft questions right now. Please try again.');
}

async function callGemini(prompt) {
  gemini ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY,
    ...(process.env.GEMINI_BASE_URL ? { httpOptions: { baseUrl: process.env.GEMINI_BASE_URL } } : {}) });
  // Same schema minus additionalProperties, which Gemini's schema subset doesn't need.
  const strip = (o) => (Array.isArray(o) ? o.map(strip) : o && typeof o === 'object'
    ? Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'additionalProperties').map(([k, v]) => [k, strip(v)])) : o);
  const config = { systemInstruction: SYSTEM, responseMimeType: 'application/json', responseJsonSchema: strip(DRAFT_SCHEMA) };
  // Busy models (503 high demand, 429 rate limit, 500) are common: retry once, then move to the next model.
  const models = [...new Set([AI.geminiModel, ...AI.geminiFallbacks])];
  let response, lastErr;
  outer: for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try { response = await gemini.models.generateContent({ model, contents: prompt, config }); break outer; } catch (e) {
        lastErr = e;
        const code = Number(e?.status ?? e?.code);
        const busy = [429, 500, 502, 503, 504].includes(code) || /UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded|high demand/i.test(String(e?.message));
        if (code === 404) break; // model name not available for this key: try the next one
        if (!busy) throw friendly(e);
        if (attempt === 0) await new Promise((r) => setTimeout(r, 800 + Math.random() * 700));
      }
    }
  }
  if (!response) throw friendly(lastErr, true);
  const text = response.text;
  try { return JSON.parse(text); } catch { throw new Error('The AI returned no questions. Try different wording.'); }
}

async function callClaude(prompt) {
  anthropic ??= new Anthropic();
  const response = await anthropic.beta.messages.create({
    model: AI.model,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: AI.effort, format: { type: 'json_schema', schema: DRAFT_SCHEMA } },
    system: SYSTEM,
    messages: [{ role: 'user', content: prompt }],
  });
  if (response.stop_reason === 'refusal') throw new Error('The AI declined this topic. Try different wording.');
  if (response.stop_reason === 'max_tokens') throw new Error('The AI response was cut off. Try shorter text.');
  const textBlock = response.content.find((b) => b.type === 'text');
  if (!textBlock) throw new Error('The AI returned no questions.');
  return JSON.parse(textBlock.text);
}

/** Topic or pasted text -> editable questions. Always lands in the editor for review. */
export async function draftQuestions({ topic = '', text = '', count = 10, level = '' }) {
  topic = String(topic).slice(0, 200);
  text = String(text).slice(0, 12000);
  if (!topic.trim() && !text.trim()) throw new Error('Give a topic or paste some text.');
  const out = await callModel(buildPrompt({ topic, text, count: Math.min(10, Math.max(1, count)), level: String(level).slice(0, 80) }));
  return { title: String(out.title || topic || 'AI draft').slice(0, 100), questions: (out.questions || []).map(cleanQuestion) };
}

/** Regenerate one question, avoiding the ones already in the game. */
export async function regenerateOne({ topic = '', text = '', existing = [] }) {
  const avoid = existing.map((q) => `- ${q.text}`).join('\n').slice(0, 4000);
  const prompt = `${buildPrompt({ topic, text: String(text).slice(0, 12000), count: 1 })}\n\nDo not repeat any of these:\n${avoid}`;
  const out = await callModel(prompt);
  const q = (out.questions || [])[0];
  if (!q) throw new Error('The AI returned no question.');
  return cleanQuestion(q);
}
