import { q, db } from './db.js';
import { id } from './util.js';
import { LIMITS, COOKIE_SECURE, BASE_URL, RESEND_API_KEY, MAIL_FROM, BRAND, GOOGLE_CLIENT_ID } from './config.js';

export const COOKIE = 'zsid';
const cookieOpts = { httpOnly: true, sameSite: 'lax', secure: COOKIE_SECURE, maxAge: 400 * 24 * 3600 * 1000, path: '/' };

export function userFromToken(token) {
  if (!token) return null;
  return q('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?').get(token) || null;
}

export function attachUser(req, _res, next) {
  req.user = userFromToken(req.cookies?.[COOKIE]);
  next();
}

export function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not signed in' });
  next();
}

export function startSession(res, userId) {
  const token = id(32);
  q('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(token, userId, Date.now());
  res.cookie(COOKIE, token, cookieOpts);
  return token;
}

export function createGuest(nickname) {
  const uid = id(12);
  q('INSERT INTO users (id, nickname, is_guest, created_at) VALUES (?, ?, 1, ?)').run(uid, nickname, Date.now());
  return q('SELECT * FROM users WHERE id = ?').get(uid);
}

export function limitsFor(user) {
  return user && !user.is_guest ? LIMITS.member : LIMITS.guest;
}

export function publicUser(u) {
  if (!u) return null;
  return { id: u.id, nickname: u.nickname, email: u.email, isGuest: !!u.is_guest, createdAt: u.created_at };
}

/**
 * Sign-in with a verified email. Rules from the spec:
 *  - current user is a guest and the email is new: upgrade the same record (games stay, expiry cleared).
 *  - email already has an account: move the guest's games to it, delete the guest record.
 *  - no current user: sign in to the existing account, or create a full account.
 * Returns the user id that should own the session.
 */
export function signInWithEmail(current, email, extra = {}) {
  email = email.toLowerCase().trim();
  const existing = q('SELECT * FROM users WHERE email = ?').get(email)
    || (extra.googleSub ? q('SELECT * FROM users WHERE google_sub = ?').get(extra.googleSub) : null);
  db.exec('BEGIN');
  try {
    let uid;
    if (existing) {
      uid = existing.id;
      if (current && current.is_guest && current.id !== existing.id) {
        q('UPDATE games SET owner_id = ?, expires_at = NULL WHERE owner_id = ?').run(existing.id, current.id);
        q('UPDATE runs SET owner_id = ? WHERE owner_id = ?').run(existing.id, current.id);
        q('DELETE FROM users WHERE id = ?').run(current.id);
      }
      if (extra.googleSub && !existing.google_sub) q('UPDATE users SET google_sub = ? WHERE id = ?').run(extra.googleSub, uid);
    } else if (current && current.is_guest) {
      uid = current.id;
      q('UPDATE users SET email = ?, is_guest = 0, google_sub = COALESCE(?, google_sub) WHERE id = ?').run(email, extra.googleSub || null, uid);
      q('UPDATE games SET expires_at = NULL WHERE owner_id = ?').run(uid);
    } else {
      uid = id(12);
      const nick = (extra.name || email.split('@')[0]).slice(0, 20);
      q('INSERT INTO users (id, nickname, email, is_guest, google_sub, created_at) VALUES (?, ?, ?, 0, ?, ?)').run(uid, nick, email, extra.googleSub || null, Date.now());
    }
    db.exec('COMMIT');
    return uid;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export async function sendMagicLink(email, currentUserId) {
  const token = id(32);
  q('INSERT INTO magic_links (token, email, user_id, expires_at) VALUES (?, ?, ?, ?)').run(token, email.toLowerCase().trim(), currentUserId || null, Date.now() + 30 * 60 * 1000);
  const link = `${BASE_URL}/auth/verify?token=${token}`;
  if (!RESEND_API_KEY) {
    console.log(`[auth] Magic link for ${email}: ${link}`);
    return { sent: false, devLink: process.env.NODE_ENV === 'production' ? undefined : link };
  }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: MAIL_FROM, to: email, subject: `Your ${BRAND} sign-in link`,
      html: `<p>Tap to sign in to ${BRAND} and keep your games:</p><p><a href="${link}">Sign in</a></p><p>This link expires in 30 minutes.</p>`,
    }),
  });
  if (!r.ok) throw new Error('Could not send email');
  return { sent: true };
}

export function consumeMagicLink(token) {
  const row = q('SELECT * FROM magic_links WHERE token = ?').get(token);
  if (!row) return null;
  q('DELETE FROM magic_links WHERE token = ?').run(token);
  if (row.expires_at < Date.now()) return null;
  return row;
}

export async function verifyGoogleCredential(credential) {
  if (!GOOGLE_CLIENT_ID) throw new Error('Google sign-in is not configured');
  const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
  if (!r.ok) throw new Error('Invalid Google token');
  const info = await r.json();
  if (info.aud !== GOOGLE_CLIENT_ID || info.email_verified !== 'true' || Number(info.exp) * 1000 < Date.now())
    throw new Error('Invalid Google token');
  return { email: info.email, sub: info.sub, name: info.given_name || info.name };
}

// Simple in-memory fixed-window rate limiter, keyed by any string.
const buckets = new Map();
export function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < now) { buckets.set(key, { n: 1, reset: now + windowMs }); return true; }
  if (b.n >= max) return false;
  b.n++;
  return true;
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k); }, 600000).unref();
