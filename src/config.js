// Central settings. The product name lives here only, so it is easy to change.
export const BRAND = process.env.BRAND_NAME || 'Zuppi';

export const PORT = Number(process.env.PORT || 3000);
// Public URL used in QR codes and sign-in emails. If unset, it is taken from each request's host,
// which is right behind most hosts (Railway, Render, Fly). Railway also exposes RAILWAY_PUBLIC_DOMAIN.
export const BASE_URL = (process.env.BASE_URL
  || (process.env.RAILWAY_PUBLIC_DOMAIN && `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`)
  || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
// Put the database on a persistent disk in production (e.g. DATA_DIR=/data).
export const DATA_DIR = process.env.DATA_DIR || '.';
export const DB_PATH = process.env.DB_PATH || `${DATA_DIR}/zuppi.db`;
export const COOKIE_SECURE = process.env.NODE_ENV === 'production';

export const LIMITS = {
  guest: { players: 50, aiPerDay: 3, gameTtlMs: 72 * 3600 * 1000 },
  member: { players: 200, aiPerDay: 50, gameTtlMs: null },
  guestCreatesPerIpPerHour: 10,
  aiPerIpPerDay: 20,
  questionsPerGame: 100,
};

export const TIMER = { min: 5, max: 120, default: 20 };

export const AI = {
  provider: process.env.AI_PROVIDER || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.8-flash',
  // Tried in order when the main model is busy (503/429) or failing.
  geminiFallbacks: (process.env.GEMINI_FALLBACK_MODELS ?? 'gemini-3.6-flash,gemini-3.5-flash-lite')
    .split(',').map((m) => m.trim()).filter(Boolean),
  model: process.env.AI_MODEL || 'claude-opus-5-5',
  effort: process.env.AI_EFFORT || 'low',
};

export const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
export const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
export const MAIL_FROM = process.env.MAIL_FROM || `${BRAND} <login@example.com>`;
