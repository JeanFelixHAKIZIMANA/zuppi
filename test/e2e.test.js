// End-to-end: guest host builds a game, runs it live with phones, exports CSV.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
process.env.NODE_ENV = 'test';
process.env.DB_PATH = './test-e2e.db';
rmSync('./test-e2e.db', { force: true });
const { server, app } = await import('../src/server.js');
const { io: ioc } = await import('socket.io-client');
const { cleanupExpired } = await import('../src/server.js');
const { q } = await import('../src/db.js');

let base;
before(() => new Promise((r) => server.listen(0, () => { base = `http://localhost:${server.address().port}`; r(); })));
after(() => { server.close(); rmSync('./test-e2e.db', { force: true }); rmSync('./test-e2e.db-wal', { force: true }); rmSync('./test-e2e.db-shm', { force: true }); });

function client() {
  let cookie = '';
  const call = async (path, body, method) => {
    const r = await fetch(base + path, { method: method || (body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const text = await r.text();
    try { return { status: r.status, body: JSON.parse(text) }; } catch { return { status: r.status, body: text }; }
  };
  return { call, get cookie() { return cookie; } };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const connect = (extra = {}) => new Promise((r) => { const s = ioc(base, { transports: ['websocket'], ...extra }); s.on('connect', () => r(s)); });
const emit = (s, ev, data) => new Promise((r) => s.emit(ev, data, r));
function latest(s) { const box = { v: null }; s.on('state', (x) => (box.v = x)); return box; }

test('nickname filter', async () => {
  const { cleanNickname } = await import('../src/filter.js');
  assert.equal(cleanNickname('Essex Girl').ok, true);
  assert.equal(cleanNickname('Cucumber').ok, true);
  assert.equal(cleanNickname('f u c k').ok, false);
  assert.equal(cleanNickname('Sh1t').ok, false);
});

test('full live game', async () => {
  const host = client();
  assert.equal((await host.call('/api/guest', { nickname: 'fuck' })).status, 400);
  const g = await host.call('/api/guest', { nickname: 'Pastor Ann' });
  assert.equal(g.body.user.isGuest, true);
  const me = await host.call('/api/me');
  assert.equal(me.body.limits.players, 50);

  const game = (await host.call('/api/games', { title: 'Test', questions: [
    { type: 'mc', text: '2+2?', options: ['3', '4', '5', '6'], correct: [1], time: 10 },
    { type: 'type', text: 'Capital of France?', answers: ['Paris'], time: 10 },
    { type: 'poll', text: 'Favourite?', options: ['A', 'B'], time: 0 },
    { type: 'tf', text: 'Sky is blue', correct: [0], time: 10 },
  ] })).body;
  assert.ok(game.expiresAt > Date.now() + 71 * 3600e3);

  const room = await host.call('/api/rooms', { gameId: game.id, scoring: 'speed', teams: 2, boardTime: 0 });
  const code = room.body.code;
  assert.match(code, /^[A-Z0-9]{6}$/);
  const qr = await fetch(`${base}/qr/${code}.svg`);
  assert.equal(qr.headers.get('content-type').startsWith('image/svg'), true);

  // Someone else cannot open the host screen.
  const intruder = await connect();
  assert.equal((await emit(intruder, 'host:open', { code })).ok, false);

  const screen = await connect({ extraHeaders: { cookie: host.cookie } });
  const sv = latest(screen);
  assert.equal((await emit(screen, 'host:open', { code })).ok, true);

  const p1 = await connect(); const v1 = latest(p1);
  const p2 = await connect(); const v2 = latest(p2);
  const j1 = await emit(p1, 'player:join', { code, name: 'Ann' });
  const j2 = await emit(p2, 'player:join', { code, name: 'Ann' });
  assert.equal(j2.name, 'Ann 2');
  assert.equal((await emit(intruder, 'player:join', { code, name: 'n1gger' })).ok, false);
  await wait(100);
  assert.equal(sv.v.players.length, 2);
  assert.notEqual(v1.v.team, v2.v.team); // auto-balanced teams

  screen.emit('host:next'); await wait(100);
  assert.equal(v1.v.phase, 'question');
  assert.equal((await emit(p1, 'player:answer', { qi: 0, answer: 1 })).ok, true);
  assert.equal((await emit(p1, 'player:answer', { qi: 0, answer: 1 })).ok, false); // one answer only
  await wait(50);
  await emit(p2, 'player:answer', { qi: 0, answer: 0 });
  await wait(100);
  assert.equal(v1.v.phase, 'leaderboard'); // all answered -> straight to the leaderboard
  assert.equal(v1.v.result.correct, true);
  assert.ok(v1.v.result.points > 900);
  assert.equal(v2.v.result.correct, false);
  assert.equal(v1.v.rank, 1);
  assert.equal(sv.v.board.top[0].name, 'Ann');
  assert.ok(sv.v.board.top[0].gained > 900);
  assert.ok(sv.v.board.top[0].emoji);
  assert.equal(sv.v.endsIn, null); // boardTime 0 = host advances

  // Phone drops and reconnects to the same seat.
  p2.disconnect();
  await wait(50);
  const p2b = await connect(); const v2b = latest(p2b);
  const re = await emit(p2b, 'player:join', { code, token: j2.token });
  assert.equal(re.name, 'Ann 2');
  await wait(50);
  assert.equal(sv.v.playerCount, 2);

  screen.emit('host:next'); await wait(80); // q2 typed
  await emit(p1, 'player:answer', { qi: 1, answer: 'paris ' });
  await emit(p2b, 'player:answer', { qi: 1, answer: 'Lyon' });
  await wait(100);
  assert.equal(v1.v.result.correct, true);
  assert.equal(v1.v.phase, 'leaderboard');
  screen.emit('host:next'); await wait(80); // -> q3 poll (no timer)
  assert.equal(v1.v.question.type, 'poll');
  assert.equal(v1.v.endsIn, null);
  await emit(p1, 'player:answer', { qi: 2, answer: 0 });
  await emit(p2b, 'player:answer', { qi: 2, answer: 0 });
  await wait(100);
  assert.equal(sv.v.stats.counts[0], 2);
  assert.equal(v1.v.phase, 'reveal'); // polls show results, not a leaderboard
  screen.emit('host:next'); await wait(80); // -> q4
  assert.equal(v1.v.question.qi, 3);
  screen.emit('host:addTime', { seconds: 10 }); await wait(50);
  assert.ok(sv.v.endsIn > 15000);
  screen.emit('host:end'); await wait(150);
  assert.equal(sv.v.phase, 'end');
  assert.equal(sv.v.perQuestion.length, 4);

  const csv = await fetch(`${base}/api/runs/${sv.v.runId}/csv`, { headers: { cookie: host.cookie } });
  const text = await csv.text();
  assert.match(text, /Rank,Nickname,Team,Score/);
  assert.match(text, /Capital of France\?/);
  const other = client(); await other.call('/api/guest', { nickname: 'Bob' });
  assert.equal((await other.call(`/api/runs/${sv.v.runId}`)).status, 404); // only the owner sees results

  for (const s of [screen, p1, p2b, intruder]) s.disconnect();
});

test('room cap, kick', async () => {
  const host = client(); await host.call('/api/guest', { nickname: 'Cap' });
  const game = (await host.call('/api/games', { title: 'Cap', style: 'fun', questions: [{ type: 'tf', text: 'x', correct: [0] }] })).body;
  assert.equal(game.style, 'fun');
  assert.equal((await host.call(`/api/games/${game.id}`, { title: 'Cap', style: 'nonsense', questions: game.questions }, 'PUT')).body.style, 'calm');
  await host.call(`/api/games/${game.id}`, { title: 'Cap', style: 'fun', questions: game.questions }, 'PUT');
  const code = (await host.call('/api/rooms', { gameId: game.id })).body.code;
  const { getRoom } = await import('../src/live.js');
  getRoom(code).cap = 1;
  const screen = await connect({ extraHeaders: { cookie: host.cookie } }); const sv = latest(screen);
  await emit(screen, 'host:open', { code });
  await wait(50);
  assert.equal(sv.v.style, 'fun');
  const a = await connect(); const b = await connect();
  const ja = await emit(a, 'player:join', { code, name: 'A' });
  assert.match((await emit(b, 'player:join', { code, name: 'B' })).error, /full/);
  await wait(50);
  let kicked = false; a.on('kicked', () => (kicked = true));
  screen.emit('host:kick', { pid: sv.v.players[0].pid }); await wait(80);
  assert.equal(kicked, true);
  assert.match((await emit(b, 'player:join', { code, token: ja.token })).error, /removed/);
  for (const s of [screen, a, b]) s.disconnect();
});

test('player can leave mid-game; remaining answers end the question', async () => {
  const host = client(); await host.call('/api/guest', { nickname: 'Leave' });
  const game = (await host.call('/api/games', { title: 'L', questions: [{ type: 'tf', text: 'x', correct: [0], time: 60 }] })).body;
  const code = (await host.call('/api/rooms', { gameId: game.id, boardTime: 0 })).body.code;
  const screen = await connect({ extraHeaders: { cookie: host.cookie } }); const sv = latest(screen);
  await emit(screen, 'host:open', { code });
  const a = await connect(); const b = await connect();
  await emit(a, 'player:join', { code, name: 'A' }); const jb = await emit(b, 'player:join', { code, name: 'B' });
  screen.emit('host:next'); await wait(80);
  await emit(a, 'player:answer', { qi: 0, answer: 0 });
  await wait(50);
  assert.equal(sv.v.phase, 'question');
  assert.equal((await emit(b, 'player:leave', {})).ok, true);
  await wait(80);
  assert.equal(sv.v.phase, 'leaderboard'); // B left, everyone left has answered
  assert.equal(sv.v.playerCount, 1);
  const again = await emit(b, 'player:join', { code, token: jb.token });
  assert.equal(again.ok, false); // the old seat is gone; B must join again with a nickname
  assert.equal((await emit(b, 'player:join', { code, name: 'B' })).ok, true);
  for (const s of [screen, a, b]) s.disconnect();
});

test('guest upgrade keeps games; existing account merges; expiry deletes guest games', async () => {
  const auth = await import('../src/auth.js');
  const host = client(); await host.call('/api/guest', { nickname: 'Guesty' });
  const gm = (await host.call('/api/games', { title: 'Keep me', questions: [] })).body;
  const r = await host.call('/api/auth/email', { email: 'guesty@example.com' });
  const token = new URL(r.body.devLink).searchParams.get('token');
  const v = await fetch(`${base}/auth/verify?token=${token}`, { headers: { cookie: host.cookie }, redirect: 'manual' });
  assert.equal(v.status, 302);
  const me = await host.call('/api/me');
  assert.equal(me.body.user.isGuest, false);
  assert.equal(me.body.limits.players, 200);
  const list = (await host.call('/api/games')).body.games;
  assert.equal(list[0].id, gm.id);
  assert.equal(list[0].expiresAt, null);

  // A second guest signs in with the same email -> games move over, guest record deleted.
  const g2 = client(); const gu = (await g2.call('/api/guest', { nickname: 'Other' })).body.user;
  await g2.call('/api/games', { title: 'Second device game', questions: [] });
  const guestRow = q('SELECT * FROM users WHERE id = ?').get(gu.id);
  const uid = auth.signInWithEmail(guestRow, 'GUESTY@example.com');
  assert.equal(uid, me.body.user.id);
  assert.equal(q('SELECT * FROM users WHERE id = ?').get(gu.id), undefined);
  assert.equal(q('SELECT COUNT(*) n FROM games WHERE owner_id = ?').get(uid).n, 2);

  // Expiry.
  const g3 = client(); await g3.call('/api/guest', { nickname: 'Old' });
  const old = (await g3.call('/api/games', { title: 'Old', questions: [] })).body;
  q('UPDATE games SET expires_at = ? WHERE id = ?').run(Date.now() - 1, old.id);
  cleanupExpired();
  assert.equal(q('SELECT * FROM games WHERE id = ?').get(old.id), undefined);
});

test('AI draft limit for guests', async () => {
  const host = client(); await host.call('/api/guest', { nickname: 'AI' });
  const uid = (await host.call('/api/me')).body.user.id;
  q("INSERT INTO ai_usage (user_id, day, count) VALUES (?, ?, 3)").run(uid, new Date().toISOString().slice(0, 10));
  const r = await host.call('/api/ai/draft', { topic: 'cats' });
  assert.equal(r.status, 429);
  assert.match(r.body.error, /3 AI drafts a day/);
});

test('auto-advance timers and top-5 drop-outs', async () => {
  const host = client(); await host.call('/api/guest', { nickname: 'Timer' });
  const tf = (t) => ({ type: 'tf', text: t, correct: [0], time: 60 });
  const game = (await host.call('/api/games', { title: 'Auto', questions: [tf('a'), tf('b'), tf('c'), tf('d')] })).body;
  const code = (await host.call('/api/rooms', { gameId: game.id, scoring: 'accuracy', answerTime: 5, boardTime: 3 })).body.code;
  const screen = await connect({ extraHeaders: { cookie: host.cookie } }); const sv = latest(screen);
  await emit(screen, 'host:open', { code });
  const ps = [];
  for (let i = 1; i <= 6; i++) { const s = await connect(); await emit(s, 'player:join', { code, name: `P${i}` }); ps.push(s); }
  screen.emit('host:settings', { boardTime: 0 }); await wait(50);
  assert.equal(sv.v.settings.boardTime, 0);
  screen.emit('host:next'); await wait(80);
  assert.ok(sv.v.endsIn > 4000 && sv.v.endsIn <= 5000); // host answer time overrides the question's 60 s
  const round = async (qi, rightIdx) => { for (const [i, s] of ps.entries()) await emit(s, 'player:answer', { qi, answer: rightIdx.includes(i) ? 0 : 1 }); await wait(80); };
  await round(0, [0, 1, 2, 3, 4]);
  assert.deepEqual(sv.v.board.top.map((r) => r.name), ['P1', 'P2', 'P3', 'P4', 'P5']);
  screen.emit('host:next'); await wait(80);
  await round(1, [5]);
  screen.emit('host:next'); await wait(80);
  await round(2, [5]);
  const b = sv.v.board;
  assert.equal(b.top[0].name, 'P6');
  assert.equal(b.top[0].prevRank, 6);
  assert.equal(b.top[0].gained, 1000);
  assert.equal(b.top[0].prevScore, 1000);
  assert.deepEqual(b.dropped.map((r) => r.name), ['P5']);
  assert.equal(b.dropped[0].rank, 6);
  // Timed leaderboard advances on its own.
  screen.emit('host:settings', { boardTime: 3 });
  screen.emit('host:next'); await wait(80);
  assert.equal(sv.v.question.qi, 3);
  await round(3, [0]);
  assert.equal(sv.v.phase, 'leaderboard');
  assert.ok(sv.v.endsIn > 2000);
  screen.emit('host:hold'); await wait(50);
  assert.equal(sv.v.held, true);
  assert.equal(sv.v.endsIn, null);
  screen.emit('host:addTime', { seconds: 5 }); await wait(50);
  assert.ok(sv.v.endsIn > 4000);
  screen.emit('host:settings', { boardTime: 3 }); // last question: leaderboard -> end automatically
  await wait(5300);
  assert.equal(sv.v.phase, 'end');
  for (const s of [screen, ...ps]) s.disconnect();
});
