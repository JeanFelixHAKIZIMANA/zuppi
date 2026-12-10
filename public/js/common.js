// Shared helpers for host pages.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}
async function api(path, opts = {}) {
  const r = await fetch(path, { method: opts.method || (opts.body ? 'POST' : 'GET'), headers: opts.body ? { 'Content-Type': 'application/json' } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && !opts.quiet && typeof location !== 'undefined' && location.pathname.startsWith('/host')) {
    // Session ended (signed out elsewhere, or the server lost it): reload so the page shows sign-in again.
    alert('Your sign-in has expired. Please sign in again.'); location.reload();
  }
  if (!r.ok) throw Object.assign(new Error(j.error || 'Request failed'), { status: r.status });
  return j;
}
const OPT_COLORS = ['var(--a)', 'var(--b)', 'var(--c)', 'var(--d)', 'var(--e)', 'var(--f)'];
const OPT_SHAPES = ['▲', '◆', '●', '■', '★', '⬟'];
const FUN_SHAPES = ['🍓', '🫐', '🍋', '🥝', '🍇', '🍊'];
const FUN_COLORS = ['var(--fa)', 'var(--fb)', 'var(--fc)', 'var(--fd)', 'var(--fe)', 'var(--ff)'];
const PARTY = ['🎉', '🎊', '✨', '🥳', '🌟', '🎈', '💥', '🍭'];

// Fun style: colourful theme plus floating emoji in the background.
function setFun(on) {
  document.body.classList.toggle('fun', on);
  let fx = document.querySelector('.fx');
  if (on && !fx) {
    fx = document.createElement('div');
    fx.className = 'fx';
    for (let i = 0; i < 14; i++) {
      const s = document.createElement('span');
      s.textContent = PARTY[i % PARTY.length];
      s.style.left = `${Math.random() * 100}%`;
      s.style.animationDuration = `${14 + Math.random() * 14}s`;
      s.style.animationDelay = `${-Math.random() * 20}s`;
      fx.append(s);
    }
    document.body.prepend(fx);
  } else if (!on && fx) fx.remove();
}
// A shower of emoji across the screen (fun style only).
function emojiRain(n = 40, set = PARTY) {
  if (!document.body.classList.contains('fun')) return;
  const box = document.createElement('div');
  box.className = 'rain';
  for (let i = 0; i < n; i++) {
    const s = document.createElement('span');
    s.textContent = set[Math.floor(Math.random() * set.length)];
    s.style.left = `${Math.random() * 100}%`;
    s.style.animationDelay = `${Math.random() * 0.9}s`;
    s.style.fontSize = `${1.6 + Math.random() * 1.8}rem`;
    box.append(s);
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 4000);
}
function fmtLeft(ms) {
  if (ms <= 0) return 'now';
  const hrs = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
  return hrs ? `${hrs}h ${m}m` : `${m}m`;
}
function setBrand(b) { document.querySelectorAll('[data-brand]').forEach((e) => (e.textContent = b)); }
