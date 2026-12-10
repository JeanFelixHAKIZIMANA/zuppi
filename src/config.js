// Central settings. The product name lives here only, so it is easy to change.
export const BRAND = process.env.BRAND_NAME || 'Zuppi';

export const PORT = Number(process.env.PORT || 3000);
export const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;
export const DB_PATH = process.env.DB_PATH || './zuppi.db';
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
  model: process.env.AI_MODEL || 'claude-opus-5-5',
  effort: process.env.AI_EFFORT || 'low',
};

export const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
export const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
export const MAIL_FROM = process.env.MAIL_FROM || `${BRAND} <login@example.com>`;
