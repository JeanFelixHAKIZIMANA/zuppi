// Live game engine: in-memory rooms, one host screen, many phone controllers.
import { q } from './db.js';
import { id, roomCode, normalize } from './util.js';
import { cleanNickname } from './filter.js';

export const TEAMS = [
  { name: 'Red', color: '#e5484d' }, { name: 'Blue', color: '#3e63dd' },
  { name: 'Green', color: '#30a46c' }, { name: 'Yellow', color: '#f5a524' },
];
const MAX_POINTS = 1000;
export const ANSWER_TIMES = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120]; // 0 = use each question's own timer
export const BOARD_TIMES = [0, 3, 5, 8, 12, 20, 30];                 // 0 = host advances manually
const EMOJIS = ['🦊', '🐼', '🐸', '🦁', '🐯', '🐨', '🐵', '🐙', '🦄', '🐝', '🐢', '🦉', '🐧', '🐬', '🦋', '🐞', '🌵', '🍉', '🍕', '🚀', '⚡', '🌈', '🎈', '🎸', '⚽', '🏀', '🎯', '🧩', '🍩', '🐳', '🦒', '🦜'];
const pick = (list, v, dflt) => (list.includes(Number(v)) ? Number(v) : dflt);
const rooms = new Map();
let io;

export const getRoom = (code) => rooms.get(String(code || '').toUpperCase());

export function createRoom({ game, gameId, owner, cap, scoring, teams, teamPick, answerTime, boardTime }) {
  let code;
  do code = roomCode(); while (rooms.has(code));
  const room = {
    code, gameId, ownerId: owner.id, hostName: owner.nickname, cap,
    title: game.title, style: game.style === 'fun' ? 'fun' : 'calm', questions: game.questions,
    settings: {
      scoring: scoring === 'accuracy' ? 'accuracy' : 'speed',
      teams: [0, 2, 3, 4].includes(Number(teams)) ? Number(teams) : 0,
      teamPick: teamPick === 'choose' ? 'choose' : 'auto',
      answerTime: pick(ANSWER_TIMES, answerTime, 0),
      boardTime: pick(BOARD_TIMES, boardTime, 8),
    },
    phase: 'lobby', qi: -1, qStartedAt: 0, deadline: 0, timer: null,
    players: new Map(), banned: new Set(), createdAt: Date.now(), lastActive: Date.now(),
    runId: null, screenDirty: false, board: null, held: false,
  };
  rooms.set(code, room);
  return room;
}

// ---------- scoring ----------
function isCorrect(question, answer) {
  if (question.type === 'poll') return null;
  if (question.type === 'type') {
    const a = normalize(answer);
    return !!a && question.answers.some((x) => normalize(x) === a);
  }
  return Number.isInteger(answer) && question.correct.includes(answer);
}
const answerSeconds = (room, question) => room.settings.answerTime || question.time;
function pointsFor(room, question, correct, ms) {
  if (!correct) return 0;
  const secs = room.qLimit;
  if (room.settings.scoring === 'accuracy' || !secs) return MAX_POINTS;
  // Speed: answering instantly earns 1000, answering at the buzzer earns 500.
  const frac = Math.min(1, Math.max(0, ms / (secs * 1000)));
  return Math.round(MAX_POINTS * (1 - frac / 2));
}

// ---------- rankings ----------
function rankedPlayers(room) {
  return [...room.players.values()].sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
}
// Leaderboard snapshot for the question that just ended: top 5 now, where they were before
// this round, points gained, and who dropped out of the top 5.
function buildBoard(room) {
  const qi = room.qi;
  const all = [...room.players.values()];
  const gained = (p) => p.answers[qi]?.points || 0;
  const before = [...all].sort((a, b) => (b.score - gained(b)) - (a.score - gained(a)) || a.joinedAt - b.joinedAt);
  const prevRank = new Map(before.map((p, i) => [p.pid, i + 1]));
  const now = rankedPlayers(room);
  const row = (p, i) => ({ pid: p.pid, name: p.name, emoji: p.emoji, team: p.team, score: p.score, gained: gained(p),
    prevScore: p.score - gained(p), rank: i + 1, prevRank: prevRank.get(p.pid) });
  const top = now.slice(0, 5).map(row);
  const topIds = new Set(top.map((r) => r.pid));
  const dropped = before.slice(0, 5).filter((p) => !topIds.has(p.pid) && room.players.has(p.token)).map((p) => row(p, now.indexOf(p)));
  return { qi, top, dropped, first: qi === 0 };
}
function teamScores(room) {
  const n = room.settings.teams;
  if (!n) return [];
  const out = TEAMS.slice(0, n).map((t, i) => ({ ...t, index: i, score: 0, members: 0 }));
  for (const p of room.players.values()) if (out[p.team]) { out[p.team].score += p.score; out[p.team].members++; }
  // Average per member so uneven teams stay fair.
  for (const t of out) t.avg = t.members ? Math.round(t.score / t.members) : 0;
  return out.sort((a, b) => b.avg - a.avg);
}
function pickTeam(room) {
  const counts = Array(room.settings.teams).fill(0);
  for (const p of room.players.values()) if (p.team >= 0) counts[p.team]++;
  return counts.indexOf(Math.min(...counts));
}

// ---------- views ----------
const curQ = (room) => room.questions[room.qi];
function questionView(question, qi, total) {
  return { qi, total, type: question.type, text: question.text, image: question.image, options: question.options || null };
}
function answerStats(room) {
  const question = curQ(room);
  const counts = question.options ? Array(question.options.length).fill(0) : null;
  let answered = 0, correct = 0;
  const typedAnswers = new Map();
  for (const p of room.players.values()) {
    const a = p.answers[room.qi];
    if (!a) continue;
    answered++;
    if (a.correct) correct++;
    if (counts && Number.isInteger(a.answer)) counts[a.answer]++;
    if (question.type === 'type') { const k = normalize(a.answer); typedAnswers.set(k, (typedAnswers.get(k) || 0) + 1); }
  }
  const topTyped = [...typedAnswers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([text, n]) => ({ text, n }));
  return { answered, correct, counts, topTyped };
}
const connectedCount = (room) => [...room.players.values()].filter((p) => p.connected).length;

function screenState(room) {
  const s = {
    code: room.code, title: room.title, style: room.style, phase: room.phase, settings: room.settings, cap: room.cap,
    hostName: room.hostName, total: room.questions.length, teams: TEAMS.slice(0, room.settings.teams),
    playerCount: room.players.size, connected: connectedCount(room), runId: room.runId, qi: room.qi,
  };
  if (room.phase === 'lobby') s.players = [...room.players.values()].map((p) => ({ pid: p.pid, name: p.name, emoji: p.emoji, team: p.team, connected: p.connected }));
  if (['question', 'reveal'].includes(room.phase)) {
    s.question = questionView(curQ(room), room.qi, room.questions.length);
    s.endsIn = room.deadline ? Math.max(0, room.deadline - Date.now()) : null;
    s.stats = answerStats(room);
  }
  if (room.phase === 'reveal') { const qq = curQ(room); s.correct = qq.correct || null; s.answers = qq.answers || null; }
  if (room.phase === 'leaderboard') {
    s.board = room.board;
    const qq = curQ(room);
    s.question = questionView(qq, room.qi, room.questions.length);
    s.correct = qq.correct || null; s.answers = qq.answers || null;
    s.stats = answerStats(room);
  }
  if (['leaderboard', 'reveal'].includes(room.phase)) s.endsIn = room.deadline ? Math.max(0, room.deadline - Date.now()) : null;
  if (['leaderboard', 'end'].includes(room.phase)) {
    s.top = rankedPlayers(room).slice(0, 5).map((p) => ({ name: p.name, emoji: p.emoji, score: p.score, team: p.team }));
    s.teamBoard = teamScores(room);
  }
  s.held = room.held;
  s.limit = room.limit || null;
  if (room.phase === 'end') {
    s.perQuestion = room.questions.map((qq, i) => {
      const tried = [...room.players.values()].filter((p) => p.answers[i]);
      return { text: qq.text, type: qq.type, answered: tried.length, correct: tried.filter((p) => p.answers[i].correct).length };
    });
  }
  return s;
}

function playerState(room, p) {
  const s = { code: room.code, title: room.title, style: room.style, phase: room.phase, name: p.name, emoji: p.emoji, score: p.score, team: p.team,
    teams: TEAMS.slice(0, room.settings.teams), teamPick: room.settings.teamPick };
  if (['question', 'reveal', 'leaderboard'].includes(room.phase)) {
    const qq = curQ(room);
    s.question = questionView(qq, room.qi, room.questions.length);
    s.endsIn = room.deadline ? Math.max(0, room.deadline - Date.now()) : null;
    const a = p.answers[room.qi];
    s.answered = !!a;
    if (a) s.myAnswer = a.answer;
    if (room.phase !== 'question') {
      s.result = a ? { correct: a.correct, points: a.points } : { correct: qq.type === 'poll' ? null : false, points: 0, missed: true };
      s.correct = qq.correct || null;
      s.answers = qq.answers || null;
    }
  }
  if (['leaderboard', 'end'].includes(room.phase)) {
    const ranked = rankedPlayers(room);
    s.rank = ranked.indexOf(p) + 1;
    if (room.phase === 'leaderboard' && room.qi > 0) {
      const before = (x) => x.score - (x.answers[room.qi]?.points || 0);
      s.prevRank = ranked.filter((x) => before(x) > before(p) || (before(x) === before(p) && x.joinedAt < p.joinedAt)).length + 1;
    }
    s.of = ranked.length;
    if (room.settings.teams) { const tb = teamScores(room); s.teamRank = tb.findIndex((t) => t.index === p.team) + 1; }
  }
  return s;
}

// ---------- broadcast ----------
function emitScreen(room) { io.to(`screen:${room.code}`).emit('state', screenState(room)); room.screenDirty = false; }
function emitPlayer(room, p) { if (p.socketId) io.to(p.socketId).emit('state', playerState(room, p)); }
function emitAll(room) {
  emitScreen(room);
  for (const p of room.players.values()) emitPlayer(room, p);
}
// Answer counts change fast; batch screen updates.
setInterval(() => { for (const room of rooms.values()) if (room.screenDirty) emitScreen(room); }, 300).unref();

// ---------- flow ----------
// question --(timer ends / everyone answered / host)--> leaderboard (or poll results)
//   --(leaderboard timer / host)--> next question ... --> end
function clearTimer(room) { if (room.timer) clearTimeout(room.timer); room.timer = null; }
function schedule(room, seconds, fn, graceMs = 0) {
  clearTimer(room);
  room.held = false;
  if (!seconds) { room.deadline = 0; return; }
  room.deadline = Date.now() + seconds * 1000;
  room.limit = seconds;
  room.timer = setTimeout(fn, seconds * 1000 + graceMs);
}
function startQuestion(room, qi) {
  room.qi = qi;
  room.phase = 'question';
  room.board = null;
  room.qStartedAt = Date.now();
  room.qLimit = answerSeconds(room, curQ(room));
  schedule(room, room.qLimit, () => endQuestion(room), 300); // small grace for network lag
  emitAll(room);
}
function endQuestion(room) {
  if (room.phase !== 'question') return;
  if (curQ(room).type === 'poll') room.phase = 'reveal';
  else { room.phase = 'leaderboard'; room.board = buildBoard(room); }
  schedule(room, room.settings.boardTime, () => advance(room));
  emitAll(room);
}
function advance(room) {
  if (room.phase !== 'leaderboard' && room.phase !== 'reveal') return;
  if (room.qi + 1 < room.questions.length) startQuestion(room, room.qi + 1);
  else finish(room);
}
function finish(room) {
  clearTimer(room);
  room.deadline = 0;
  room.phase = 'end';
  room.runId = saveRun(room);
  emitAll(room);
}
function next(room) {
  if (room.phase === 'lobby') return room.questions.length ? startQuestion(room, 0) : undefined;
  if (room.phase === 'question') return endQuestion(room);
  return advance(room);
}
function addTime(room, seconds) {
  if (!['question', 'leaderboard', 'reveal'].includes(room.phase)) return;
  const add = Math.min(60, Math.max(5, Number(seconds) || 10)) * 1000;
  const base = room.deadline && !room.held ? room.deadline : Date.now();
  room.deadline = base + add;
  room.limit = Math.max(room.limit || 0, Math.round((room.deadline - Date.now()) / 1000));
  room.held = false;
  clearTimer(room);
  const fn = room.phase === 'question' ? () => endQuestion(room) : () => advance(room);
  room.timer = setTimeout(fn, room.deadline - Date.now() + (room.phase === 'question' ? 300 : 0));
  emitAll(room);
}
function hold(room) {
  // Pause the countdown; the host advances with Next.
  if (!room.timer) return;
  clearTimer(room);
  room.deadline = 0;
  room.held = true;
  emitAll(room);
}

function allAnswered(room) {
  const live = [...room.players.values()].filter((p) => p.connected);
  return live.length > 0 && live.every((p) => p.answers[room.qi]);
}

export function resultsOf(room) {
  return {
    title: room.title, code: room.code, settings: room.settings, startedAt: room.createdAt, endedAt: Date.now(),
    teams: TEAMS.slice(0, room.settings.teams).map((t) => t.name),
    questions: room.questions.map((qq) => ({ type: qq.type, text: qq.text, options: qq.options || null, correct: qq.correct || null, answers: qq.answers || null })),
    players: rankedPlayers(room).map((p, i) => ({ rank: i + 1, name: p.name, team: p.team, score: p.score, answers: p.answers })),
    teamBoard: teamScores(room).map(({ name, avg, members, score }) => ({ name, avg, members, total: score })),
  };
}
function saveRun(room) {
  const rid = id(10);
  q('INSERT INTO runs (id, game_id, owner_id, title, results, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(rid, q('SELECT id FROM games WHERE id = ?').get(room.gameId) ? room.gameId : null, room.ownerId, room.title, JSON.stringify(resultsOf(room)), Date.now());
  return rid;
}

// ---------- sockets ----------
export function attachLive(ioServer, userFromSocket) {
  io = ioServer;
  io.on('connection', (socket) => {
    let seat = null; // { room, player } for phones

    // Host screen. Only the game's owner can control it.
    socket.on('host:open', ({ code } = {}, ack) => {
      const room = getRoom(code);
      const user = userFromSocket(socket);
      if (!room) return ack?.({ ok: false, error: 'Room not found or it has ended.' });
      if (!user || user.id !== room.ownerId) return ack?.({ ok: false, error: 'Only the host can open this screen.' });
      socket.data.hostOf = room.code;
      socket.join(`screen:${room.code}`);
      ack?.({ ok: true });
      emitScreen(room);
    });
    const hostRoom = () => { const r = getRoom(socket.data.hostOf); if (r) r.lastActive = Date.now(); return r; };

    socket.on('host:next', () => { const r = hostRoom(); if (r) next(r); });
    socket.on('host:end', () => { const r = hostRoom(); if (r && r.phase !== 'end') finish(r); });
    socket.on('host:addTime', ({ seconds = 10 } = {}) => { const r = hostRoom(); if (r) addTime(r, seconds); });
    socket.on('host:hold', () => { const r = hostRoom(); if (r) hold(r); });
    socket.on('host:settings', (s = {}) => {
      const r = hostRoom();
      if (!r) return;
      // Timers can change any time; they apply from the next countdown.
      if (s.answerTime !== undefined) r.settings.answerTime = pick(ANSWER_TIMES, s.answerTime, r.settings.answerTime);
      if (s.boardTime !== undefined) r.settings.boardTime = pick(BOARD_TIMES, s.boardTime, r.settings.boardTime);
      if (r.phase !== 'lobby') return emitScreen(r);
      if (s.scoring) r.settings.scoring = s.scoring === 'accuracy' ? 'accuracy' : 'speed';
      if (s.teams !== undefined && [0, 2, 3, 4].includes(Number(s.teams))) {
        r.settings.teams = Number(s.teams);
        for (const p of r.players.values()) p.team = -1;
        if (r.settings.teams) for (const p of r.players.values()) p.team = pickTeam(r);
      }
      if (s.teamPick) r.settings.teamPick = s.teamPick === 'choose' ? 'choose' : 'auto';
      emitAll(r);
    });
    socket.on('host:kick', ({ pid } = {}) => {
      const r = hostRoom();
      const p = r && [...r.players.values()].find((x) => x.pid === pid);
      if (!p) return;
      r.banned.add(p.token);
      r.players.delete(p.token);
      if (p.socketId) io.to(p.socketId).emit('kicked');
      emitScreen(r);
    });

    // Phone controller.
    socket.on('player:join', ({ code, name, token, team } = {}, ack) => {
      const room = getRoom(code);
      if (!room) return ack?.({ ok: false, error: 'No game with that code. Check the code on the big screen.' });
      if (token && room.banned.has(token)) return ack?.({ ok: false, error: 'The host removed you from this game.' });
      let p = token && room.players.get(token);
      if (p) {
        // Reconnect to the same seat.
        if (p.socketId && p.socketId !== socket.id) io.sockets.sockets.get(p.socketId)?.disconnect(true);
      } else {
        if (room.phase === 'end') return ack?.({ ok: false, error: 'This game has ended.' });
        if (room.players.size >= room.cap) return ack?.({ ok: false, error: `This room is full (${room.cap} players).` });
        const clean = cleanNickname(name);
        if (!clean.ok) return ack?.({ ok: false, error: clean.error });
        const taken = new Set([...room.players.values()].map((x) => x.name.toLowerCase()));
        let finalName = clean.name, n = 2;
        while (taken.has(finalName.toLowerCase())) finalName = `${clean.name.slice(0, 17)} ${n++}`;
        const used = new Set([...room.players.values()].map((x) => x.emoji));
        const free = EMOJIS.filter((e) => !used.has(e));
        const emoji = (free.length ? free : EMOJIS)[Math.floor(Math.random() * (free.length || EMOJIS.length))];
        p = { pid: id(6), token: id(18), name: finalName, emoji, score: 0, answers: {}, team: -1, joinedAt: Date.now() };
        if (room.settings.teams) {
          const t = Number(team);
          p.team = room.settings.teamPick === 'choose' && t >= 0 && t < room.settings.teams ? t : pickTeam(room);
        }
        room.players.set(p.token, p);
      }
      p.socketId = socket.id;
      p.connected = true;
      seat = { room, player: p };
      socket.join(`room:${room.code}`);
      ack?.({ ok: true, token: p.token, name: p.name });
      emitPlayer(room, p);
      emitScreen(room);
    });

    // A player leaves on their own. Their seat and score are removed; they can join again as someone new.
    socket.on('player:leave', (_ = {}, ack) => {
      if (!seat) return ack?.({ ok: true });
      const { room, player } = seat;
      seat = null;
      if (room.phase !== 'end') {
        room.players.delete(player.token);
        if (room.phase === 'question' && allAnswered(room)) endQuestion(room);
        room.screenDirty = true;
      }
      socket.leave(`room:${room.code}`);
      ack?.({ ok: true });
    });

    socket.on('player:team', ({ team } = {}) => {
      if (!seat) return;
      const { room, player } = seat;
      const t = Number(team);
      if (room.phase !== 'lobby' || room.settings.teamPick !== 'choose' || !(t >= 0 && t < room.settings.teams)) return;
      player.team = t;
      emitPlayer(room, player);
      emitScreen(room);
    });

    socket.on('player:answer', ({ qi, answer } = {}, ack) => {
      if (!seat) return ack?.({ ok: false });
      const { room, player } = seat;
      if (room.phase !== 'question' || qi !== room.qi || player.answers[qi]) return ack?.({ ok: false, error: 'Too late' });
      const question = curQ(room);
      if (question.type === 'type') answer = String(answer ?? '').slice(0, 80);
      else { answer = Number(answer); if (!Number.isInteger(answer) || answer < 0 || answer >= question.options.length) return ack?.({ ok: false }); }
      const ms = Date.now() - room.qStartedAt;
      const correct = isCorrect(question, answer);
      const points = pointsFor(room, question, correct, ms);
      player.answers[qi] = { answer, correct, points, ms };
      player.score += points;
      room.lastActive = Date.now();
      ack?.({ ok: true });
      room.screenDirty = true;
      if (allAnswered(room)) endQuestion(room);
    });

    socket.on('disconnect', () => {
      if (!seat) return;
      const { room, player } = seat;
      if (player.socketId === socket.id) { player.connected = false; player.socketId = null; room.screenDirty = true; }
    });
  });

  // Drop rooms that have been idle for 3 hours.
  setInterval(() => {
    const cutoff = Date.now() - 3 * 3600 * 1000;
    for (const [code, r] of rooms) if (r.lastActive < cutoff) { clearTimer(r); rooms.delete(code); }
  }, 10 * 60 * 1000).unref();
}

export function roomSummary(room) {
  return { code: room.code, title: room.title, phase: room.phase, players: room.players.size };
}
export function roomsOf(userId) { return [...rooms.values()].filter((r) => r.ownerId === userId).map(roomSummary); }
