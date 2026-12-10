import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { Server } from 'socket.io';
import QRCode from 'qrcode';
import { q } from './db.js';
import { id, today } from './util.js';
import { BRAND, PORT, BASE_URL, LIMITS, GOOGLE_CLIENT_ID, DB_PATH } from './config.js';
import { cleanNickname } from './filter.js';
import { cleanGame, problems, TEMPLATES } from './games.js';
import { draftQuestions, regenerateOne, aiProvider } from './ai.js';
import { resultsCsv } from './export.js';
import * as auth from './auth.js';
import { attachLive, createRoom, getRoom, roomsOf } from './live.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(__dirname, '..', 'public');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(compression());
app.use(express.json({ limit: '200kb' }));
app.use(cookieParser());
app.use(auth.attachUser);

const ip = (req) => req.ip || 'unknown';
const baseUrl = (req) => BASE_URL || `${req.protocol}://${req.get('host')}`;
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  if (!e.expose) console.error(e);
  res.status(e.status || 500).json({ error: e.expose ? e.message : 'Something went wrong. Please try again.' });
});
const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });

function aiUsed(userId) { return q('SELECT count FROM ai_usage WHERE user_id = ? AND day = ?').get(userId, today())?.count || 0; }

// ---------- account ----------
app.get('/api/me', (req, res) => {
  const u = req.user;
  const lim = auth.limitsFor(u);
  res.json({ brand: BRAND, user: auth.publicUser(u), limits: { players: lim.players, aiPerDay: lim.aiPerDay, gameTtlHours: lim.gameTtlMs ? lim.gameTtlMs / 3600000 : null },
    aiLeft: u ? Math.max(0, lim.aiPerDay - aiUsed(u.id)) : lim.aiPerDay, googleClientId: GOOGLE_CLIENT_ID || null, aiEnabled: !!aiProvider() });
});

app.post('/api/guest', wrap((req, res) => {
  if (req.user) return res.json({ user: auth.publicUser(req.user) });
  if (!auth.rateLimit(`guest:${ip(req)}`, LIMITS.guestCreatesPerIpPerHour, 3600000)) throw fail(429, 'Too many new guests from this network. Try again later.');
  const nick = cleanNickname(req.body?.nickname);
  if (!nick.ok) throw fail(400, nick.error);
  const user = auth.createGuest(nick.name);
  auth.startSession(res, user.id);
  res.json({ user: auth.publicUser(user) });
}));

app.post('/api/auth/email', wrap(async (req, res) => {
  const email = String(req.body?.email || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw fail(400, 'Enter a valid email address.');
  if (!auth.rateLimit(`mail:${ip(req)}`, 5, 3600000) || !auth.rateLimit(`mail:${email.toLowerCase()}`, 3, 3600000)) throw fail(429, 'Too many sign-in emails. Try again later.');
  const r = await auth.sendMagicLink(email, req.user?.id, baseUrl(req));
  res.json({ ok: true, ...r });
}));

app.get('/auth/verify', (req, res) => {
  const link = auth.consumeMagicLink(String(req.query.token || ''));
  if (!link) return res.status(400).send('This sign-in link has expired or was already used. <a href="/host">Back</a>');
  // Prefer the browser's current guest; fall back to the guest that asked for the link.
  const current = req.user || (link.user_id ? q('SELECT * FROM users WHERE id = ?').get(link.user_id) : null);
  const uid = auth.signInWithEmail(current, link.email);
  auth.startSession(res, uid);
  res.redirect('/host?saved=1');
});

app.post('/api/auth/google', wrap(async (req, res) => {
  let info;
  try { info = await auth.verifyGoogleCredential(String(req.body?.credential || '')); } catch (e) { throw fail(400, e.message); }
  const uid = auth.signInWithEmail(req.user, info.email, { googleSub: info.sub, name: info.name });
  auth.startSession(res, uid);
  res.json({ user: auth.publicUser(q('SELECT * FROM users WHERE id = ?').get(uid)) });
}));

app.post('/api/logout', (req, res) => {
  const t = req.cookies?.[auth.COOKIE];
  if (t) q('DELETE FROM sessions WHERE token = ?').run(t);
  res.clearCookie(auth.COOKIE, { path: '/' });
  res.json({ ok: true });
});

// ---------- games ----------
const ownGame = (req) => {
  const g = q('SELECT * FROM games WHERE id = ? AND owner_id = ?').get(req.params.id, req.user.id);
  if (!g) throw fail(404, 'Game not found.');
  return g;
};
const gameOut = (g) => ({ id: g.id, ...JSON.parse(g.data), title: g.title, createdAt: g.created_at, updatedAt: g.updated_at, expiresAt: g.expires_at });
function insertGame(user, game) {
  const now = Date.now();
  const ttl = auth.limitsFor(user).gameTtlMs;
  const gid = id(10);
  q('INSERT INTO games (id, owner_id, title, data, created_at, updated_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(gid, user.id, game.title, JSON.stringify({ style: game.style, questions: game.questions }), now, now, ttl ? now + ttl : null);
  return q('SELECT * FROM games WHERE id = ?').get(gid);
}

app.get('/api/games', auth.requireUser, (req, res) => {
  const rows = q('SELECT * FROM games WHERE owner_id = ? ORDER BY updated_at DESC').all(req.user.id);
  res.json({ games: rows.map((g) => ({ id: g.id, title: g.title, style: JSON.parse(g.data).style || 'calm', count: JSON.parse(g.data).questions.length, updatedAt: g.updated_at, expiresAt: g.expires_at })), rooms: roomsOf(req.user.id) });
});
app.post('/api/games', auth.requireUser, wrap((req, res) => res.json(gameOut(insertGame(req.user, cleanGame(req.body))))));
app.get('/api/games/:id', auth.requireUser, wrap((req, res) => res.json(gameOut(ownGame(req)))));
app.put('/api/games/:id', auth.requireUser, wrap((req, res) => {
  ownGame(req);
  const game = cleanGame(req.body);
  q('UPDATE games SET title = ?, data = ?, updated_at = ? WHERE id = ?').run(game.title, JSON.stringify({ style: game.style, questions: game.questions }), Date.now(), req.params.id);
  res.json({ ...gameOut(ownGame(req)), problems: problems(game) });
}));
app.delete('/api/games/:id', auth.requireUser, wrap((req, res) => { ownGame(req); q('DELETE FROM games WHERE id = ?').run(req.params.id); res.json({ ok: true }); }));
app.post('/api/games/:id/duplicate', auth.requireUser, wrap((req, res) => {
  const g = gameOut(ownGame(req));
  res.json(gameOut(insertGame(req.user, cleanGame({ title: `${g.title} (copy)`.slice(0, 100), style: g.style, questions: g.questions }))));
}));

app.get('/api/templates', (_req, res) => res.json({ templates: TEMPLATES.map((t) => ({ id: t.id, title: t.title, style: t.style, count: t.questions.length })) }));
app.post('/api/templates/:tid/use', auth.requireUser, wrap((req, res) => {
  const t = TEMPLATES.find((x) => x.id === req.params.tid);
  if (!t) throw fail(404, 'Template not found.');
  res.json(gameOut(insertGame(req.user, cleanGame(t))));
}));

// ---------- AI drafts ----------
app.post('/api/ai/draft', auth.requireUser, wrap(async (req, res) => {
  const lim = auth.limitsFor(req.user);
  if (aiUsed(req.user.id) >= lim.aiPerDay)
    throw fail(429, req.user.is_guest ? `Guests get ${lim.aiPerDay} AI drafts a day. Save your games with email or Google to get more.` : 'You have used today\'s AI drafts. Try again tomorrow.');
  if (!auth.rateLimit(`ai:${ip(req)}`, LIMITS.aiPerIpPerDay, 86400000)) throw fail(429, 'Too many AI drafts from this network today.');
  let draft;
  try { draft = await draftQuestions(req.body || {}); } catch (e) { throw fail(502, e.message || 'AI draft failed.'); }
  q('INSERT INTO ai_usage (user_id, day, count) VALUES (?, ?, 1) ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1').run(req.user.id, today());
  res.json({ ...draft, aiLeft: Math.max(0, lim.aiPerDay - aiUsed(req.user.id)) });
}));
app.post('/api/ai/regenerate', auth.requireUser, wrap(async (req, res) => {
  // Single-question regenerations don't use a daily draft but are rate-limited.
  if (!auth.rateLimit(`regen:${req.user.id}`, req.user.is_guest ? 10 : 60, 86400000)) throw fail(429, 'Too many regenerations today.');
  const existing = Array.isArray(req.body?.existing) ? req.body.existing.slice(0, 100) : [];
  try { res.json(await regenerateOne({ ...req.body, existing })); } catch (e) { throw fail(502, e.message || 'AI failed.'); }
}));

// ---------- live rooms ----------
app.post('/api/rooms', auth.requireUser, wrap((req, res) => {
  const g = q('SELECT * FROM games WHERE id = ? AND owner_id = ?').get(req.body?.gameId, req.user.id);
  if (!g) throw fail(404, 'Game not found.');
  const game = cleanGame({ title: g.title, ...JSON.parse(g.data) });
  const issues = problems(game);
  if (issues.length) throw fail(400, issues.join(' '));
  const room = createRoom({ game, gameId: g.id, owner: req.user, cap: auth.limitsFor(req.user).players, ...req.body });
  res.json({ code: room.code });
}));
app.get('/qr/:code.svg', wrap(async (req, res) => {
  const code = String(req.params.code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const svg = await QRCode.toString(`${baseUrl(req)}/j/${code}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  res.type('image/svg+xml').set('Cache-Control', 'public, max-age=3600').send(svg);
}));
app.get('/j/:code', (req, res) => res.redirect(`/play?c=${encodeURIComponent(String(req.params.code).toUpperCase())}`));

// ---------- results ----------
const ownRun = (req) => {
  const r = q('SELECT * FROM runs WHERE id = ? AND owner_id = ?').get(req.params.id, req.user.id);
  if (!r) throw fail(404, 'Results not found.');
  return r;
};
app.get('/api/runs', auth.requireUser, (req, res) => {
  res.json({ runs: q('SELECT id, title, created_at, results FROM runs WHERE owner_id = ? ORDER BY created_at DESC LIMIT 50').all(req.user.id)
    .map((r) => ({ id: r.id, title: r.title, createdAt: r.created_at, players: JSON.parse(r.results).players.length })) });
});
app.get('/api/runs/:id', auth.requireUser, wrap((req, res) => res.json(JSON.parse(ownRun(req).results))));
app.get('/api/runs/:id/csv', auth.requireUser, wrap((req, res) => {
  const r = ownRun(req);
  const name = `${r.title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'results'}-${new Date(r.created_at).toISOString().slice(0, 10)}.csv`;
  res.type('text/csv').attachment(name).send(resultsCsv(JSON.parse(r.results)));
}));

// On Railway, RAILWAY_VOLUME_MOUNT_PATH is set only when a volume is attached. Without one, every deploy wipes
// the database: users, sign-ins and games.
const onRailway = !!process.env.RAILWAY_ENVIRONMENT_NAME || !!process.env.RAILWAY_PUBLIC_DOMAIN;
const volume = process.env.RAILWAY_VOLUME_MOUNT_PATH || '';
const persistent = !onRailway || (volume && DB_PATH.startsWith(volume));
app.get('/healthz', (_req, res) => res.json({ ok: true, persistentDisk: persistent, dbPath: DB_PATH }));

// ---------- pages ----------
// No long caching: after a deploy, browsers must pick up new HTML/JS/CSS together (ETag revalidation keeps it cheap).
app.use(express.static(PUB, { extensions: ['html'], maxAge: 0 }));
app.get('/screen/:code', (_req, res) => res.sendFile(path.join(PUB, 'screen.html')));

// ---------- guest expiry: games deleted 72 hours after creation ----------
export function cleanupExpired() {
  const now = Date.now();
  const g = q('DELETE FROM games WHERE expires_at IS NOT NULL AND expires_at < ?').run(now);
  const u = q(`DELETE FROM users WHERE is_guest = 1 AND created_at < ? AND id NOT IN (SELECT owner_id FROM games)`).run(now - LIMITS.guest.gameTtlMs);
  q('DELETE FROM magic_links WHERE expires_at < ?').run(now);
  if (g.changes || u.changes) console.log(`[cleanup] removed ${g.changes} expired guest games, ${u.changes} guest users`);
}

const server = http.createServer(app);
const io = new Server(server, { pingInterval: 10000, pingTimeout: 20000 });
attachLive(io, (socket) => {
  const cookies = Object.fromEntries((socket.request.headers.cookie || '').split(';').map((c) => c.trim().split('=').map(decodeURIComponent)).filter((x) => x[0]));
  return auth.userFromToken(cookies[auth.COOKIE]);
});

if (process.env.NODE_ENV !== 'test') {
  cleanupExpired();
  setInterval(cleanupExpired, 15 * 60 * 1000).unref();
  server.listen(PORT, () => console.log(`${BRAND} running on port ${PORT}${BASE_URL ? ` (${BASE_URL})` : ''}`));
  if (!persistent) console.warn(`WARNING: database ${DB_PATH} is not on a Railway volume. Every deploy will erase users, sign-ins and games. Attach a volume at /data.`);
  const stop = () => { io.close(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
export { app, server, getRoom };
