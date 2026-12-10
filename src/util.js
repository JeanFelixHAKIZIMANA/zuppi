import crypto from 'node:crypto';
export const id = (n = 16) => crypto.randomBytes(n).toString('base64url');
// Room codes: no lookalike letters, 6 chars.
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function roomCode() {
  let s = '';
  const b = crypto.randomBytes(6);
  for (const x of b) s += ALPHA[x % ALPHA.length];
  return s;
}
export const today = () => new Date().toISOString().slice(0, 10);
export function normalize(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
}
