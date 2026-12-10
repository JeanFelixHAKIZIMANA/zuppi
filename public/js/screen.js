const code = location.pathname.split('/').pop().toUpperCase();
const socket = io({ transports: ['websocket', 'polling'] });
let S = null, tick = null, boardKey = null;
const ROW = 84; // leaderboard row pitch in px
const ANSWER_TIMES = [[0, 'Per question'], [5, '5 s'], [10, '10 s'], [15, '15 s'], [20, '20 s'], [30, '30 s'], [45, '45 s'], [60, '60 s'], [90, '90 s'], [120, '120 s']];
const BOARD_TIMES = [[0, 'Manual'], [3, '3 s'], [5, '5 s'], [8, '8 s'], [12, '12 s'], [20, '20 s'], [30, '30 s']];
api('/api/me').then((m) => setBrand(m.brand));

socket.on('connect', () => {
  $('#net').classList.add('hidden');
  socket.emit('host:open', { code }, (r) => { if (!r.ok) $('#stage').replaceChildren(h('h2', { class: 'center' }, r.error), h('p', { style: 'text-align:center' }, h('a', { href: '/host', style: 'color:#b9a9ff' }, 'Back to your games'))); });
});
socket.on('disconnect', () => $('#net').classList.remove('hidden'));
socket.on('state', (s) => { S = s; render(); });

const send = (ev, data) => socket.emit(ev, data);
const joinUrl = () => `${location.host}/j/${code}`;
document.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'ArrowRight') && e.target === document.body) { e.preventDefault(); send('host:next'); } });

// ---------- top bar ----------
function timerSelects() {
  const sel = (label, name, opts, cur) => h('label', { class: 'tsel' }, label,
    h('select', { onchange: (e) => send('host:settings', { [name]: Number(e.target.value) }) }, opts.map(([v, l]) => h('option', { value: v, selected: v === cur }, l))));
  return h('span', { class: 'row', style: 'gap:.5rem' },
    sel('Answer time', 'answerTime', ANSWER_TIMES, S.settings.answerTime),
    sel('Leaderboard', 'boardTime', BOARD_TIMES, S.settings.boardTime));
}
function controls() {
  const c = [];
  const last = S.qi + 1 >= S.total;
  if (S.phase !== 'end') c.push(timerSelects());
  const counting = ['question', 'leaderboard', 'reveal'].includes(S.phase);
  if (counting && S.endsIn != null) c.push(h('button', { class: 'btn', onclick: () => send('host:hold'), title: 'Stop the countdown; you advance with Next' }, 'Pause'));
  if (counting) c.push(h('button', { class: 'btn', onclick: () => send('host:addTime', { seconds: 10 }) }, '+10 s'));
  const label = { lobby: 'Start', question: S.question?.type === 'poll' ? 'Show results' : 'Show leaderboard', leaderboard: last ? 'Final results' : 'Next question', reveal: last ? 'Final results' : 'Next question' }[S.phase];
  if (S.phase !== 'end') c.push(h('button', { class: 'btn primary', disabled: S.phase === 'lobby' && !S.playerCount, onclick: () => send('host:next') }, label));
  if (S.phase !== 'end' && S.phase !== 'lobby') c.push(h('button', { class: 'btn', onclick: () => confirm('End the game now and show final results?') && send('host:end') }, 'End'));
  if (S.phase === 'end') c.push(h('a', { class: 'btn primary', href: `/api/runs/${S.runId}/csv` }, 'Download results (CSV)'), h('a', { class: 'btn', href: '/host' }, 'Back to games'));
  if (S.phase === 'lobby') c.push(h('a', { class: 'btn', href: '/host' }, 'Exit'));
  return c;
}

// ---------- countdown ring ----------
function ring() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 100 100'); svg.classList.add('ringsvg');
  const bg = document.createElementNS(NS, 'circle'), fg = document.createElementNS(NS, 'circle');
  for (const c of [bg, fg]) { c.setAttribute('cx', 50); c.setAttribute('cy', 50); c.setAttribute('r', 44); svg.append(c); }
  bg.classList.add('ring-bg'); fg.classList.add('ring-fg');
  const num = h('span', { class: 'ring-num' });
  const box = h('div', { class: 'ring' }, svg, num);
  box.start = () => {
    clearInterval(tick);
    if (S.endsIn == null) { num.textContent = S.held ? '❚❚' : '∞'; fg.style.strokeDashoffset = 0; box.classList.remove('low'); return; }
    const total = (S.limit || Math.ceil(S.endsIn / 1000)) * 1000;
    const end = Date.now() + S.endsIn;
    const C = 2 * Math.PI * 44;
    fg.style.strokeDasharray = C;
    const upd = () => {
      const left = Math.max(0, end - Date.now());
      num.textContent = Math.ceil(left / 1000);
      fg.style.strokeDashoffset = C * (1 - left / total);
      box.classList.toggle('low', left <= 5000);
    };
    upd(); tick = setInterval(upd, 100);
  };
  return box;
}

const fun = () => S.style === 'fun';
const shape = (i) => (fun() ? FUN_SHAPES : OPT_SHAPES)[i];
function optionBox(text, i, extra = {}) {
  return h('div', { class: `o ${extra.dim ? 'dim' : ''}`, style: `background:${(fun() ? FUN_COLORS : OPT_COLORS)[i]}` },
    extra.pct != null && h('div', { class: 'bar2', style: `width:${extra.pct}%` }),
    h('span', {}, shape(i)), h('span', {}, text), extra.n != null && h('span', { class: 'n' }, extra.n));
}

// ---------- render ----------
let lastPhase = null;
function render() {
  setFun(fun());
  const entered = S.phase !== lastPhase;
  lastPhase = S.phase;
  document.title = `${S.title} · ${S.code}`;
  $('#title').textContent = S.title;
  $('#count').textContent = `${S.connected}/${S.playerCount} players`;
  $('#controls').replaceChildren(...controls());
  if (S.phase !== 'leaderboard') boardKey = null;
  $('#stage').style.overflow = S.phase === 'leaderboard' ? 'hidden' : 'auto'; // falling rows leave the screen
  clearInterval(tick);
  ({ lobby: renderLobby, question: renderQuestion, reveal: renderQuestion, leaderboard: renderBoard, end: renderEnd })[S.phase]();
  if (entered && S.phase === 'end') emojiRain(70);
}

function renderLobby() {
  const seg = (name, opts, cur) => h('div', { class: 'seg' }, opts.map(([v, l]) => h('button', { class: String(cur) === String(v) ? 'on' : '', onclick: () => send('host:settings', { [name]: v }) }, l)));
  $('#stage').replaceChildren(
    h('div', { class: 'lobby' },
      h('div', { class: 'qr' }, h('img', { src: `/qr/${S.code}.svg`, alt: 'QR code to join' })),
      h('div', {}, h('div', { class: 'join-url' }, 'Join at ', h('b', {}, joinUrl()), ' or enter code'), h('div', { class: 'big-code' }, S.code),
        h('div', { class: 'row', style: 'margin-top:1.2rem' },
          seg('scoring', [['speed', 'Speed + accuracy'], ['accuracy', 'Accuracy only']], S.settings.scoring),
          seg('teams', [[0, 'No teams'], [2, '2 teams'], [3, '3 teams'], [4, '4 teams']], S.settings.teams),
          S.settings.teams > 0 && seg('teamPick', [['auto', 'Auto teams'], ['choose', 'Players choose']], S.settings.teamPick)),
        h('p', { style: 'color:#9a9db3' }, `Up to ${S.cap} players. Click a name to remove a player.`))),
    h('div', { class: 'chips' }, S.players.length ? S.players.map((p) => h('button', {
      class: `chip ${p.connected ? '' : 'off'}`, title: 'Remove player',
      style: p.team >= 0 && S.teams[p.team] ? `box-shadow:inset 4px 0 0 ${S.teams[p.team].color}` : '',
      onclick: () => confirm(`Remove ${p.name}?`) && send('host:kick', { pid: p.pid }) }, `${p.emoji || ''} ${p.name}`))
      : h('p', { style: 'color:#9a9db3;font-size:1.3rem' }, 'Waiting for players…')));
}

function renderQuestion() {
  const q = S.question, stats = S.stats, reveal = S.phase === 'reveal';
  const timer = ring();
  const top = h('div', { class: 'row' }, h('span', { class: 'pill' }, `${q.qi + 1} / ${q.total}`), h('span', { class: 'pill' }, q.type === 'poll' ? 'Poll' : q.type === 'type' ? 'Type your answer' : q.type === 'tf' ? 'True or false' : 'Quiz'),
    h('span', { class: 'grow' }), h('span', { class: 'pill' }, `${stats.answered} answered`), timer);
  const parts = [top, h('div', { class: 'qtext' }, q.text)];
  if (q.image) parts.push(h('img', { class: 'qimg', src: q.image, alt: '' }));
  if (q.options) {
    const total = Math.max(1, stats.answered);
    parts.push(h('div', { class: 'opts' }, q.options.map((o, i) => optionBox(o, i, reveal
      ? { pct: Math.round((100 * stats.counts[i]) / total), n: stats.counts[i], dim: S.correct && !S.correct.includes(i) } : {}))));
  } else parts.push(h('p', { style: 'text-align:center;font-size:1.5rem;color:#c9cbe0;margin-top:auto' }, 'Type your answer on your phone'));
  $('#stage').replaceChildren(...parts);
  timer.start();
}

function answerText() {
  const q = S.question;
  if (q.type === 'type') return S.answers.join(' / ');
  return S.correct.map((c) => `${shape(c)} ${q.options[c]}`).join('  ·  ');
}

// Count a number up from `from` to `to`.
function countUp(el, from, to, ms) {
  const t0 = performance.now();
  const step = (t) => { const k = Math.min(1, (t - t0) / ms); el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))).toLocaleString(); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

function renderBoard() {
  const b = S.board;
  const key = `${b.qi}`;
  const timer = ring();
  if (boardKey === key) {
    // Same leaderboard (e.g. a timer change): keep the animation, refresh the countdown only.
    $('#stage .ring')?.replaceWith(timer);
    timer.start();
    return;
  }
  boardKey = key;
  const q = S.question;
  const head = h('div', { class: 'row' },
    h('span', { class: 'pill' }, `After question ${q.qi + 1} of ${q.total}`),
    h('span', { class: 'pill' }, `${S.stats.correct} of ${S.stats.answered} correct`),
    h('span', { class: 'grow' }), timer);
  const answer = h('div', { class: 'answer-banner' }, h('span', { class: 'muted-l' }, 'Answer'), answerText());
  const parts = [head, answer];
  if (S.teamBoard.length) parts.push(h('div', { class: 'row', style: 'justify-content:center' }, S.teamBoard.map((t, i) =>
    h('div', { class: 'pill', style: `background:${t.color};font-size:1.2rem` }, `${i + 1}. ${t.name} · ${t.avg.toLocaleString()} avg`))));

  const list = h('div', { class: 'lb2', style: `height:${5 * ROW}px` });
  const rowEl = (r, dropped) => {
    const moved = !b.first && r.prevRank ? r.prevRank - r.rank : 0;
    const team = r.team >= 0 && S.teams[r.team];
    const score = h('span', { class: 's' }, r.prevScore.toLocaleString());
    const el = h('div', { class: `r2 ${dropped ? 'dropped' : ''}`, style: team ? `border-left:6px solid ${team.color}` : '' },
      h('span', { class: 'rank' }, `${!b.first && r.prevRank ? r.prevRank : r.rank}`),
      h('span', { class: 'emo' }, r.emoji || '🙂'),
      fun() && r.rank === 1 && !dropped && h('span', {}, '👑'),
      h('span', { class: 'nm' }, r.name),
      !dropped && moved > 0 && h('span', { class: 'mv up' }, `▲${moved}`),
      !dropped && moved < 0 && h('span', { class: 'mv down' }, `▼${-moved}`),
      dropped && h('span', { class: 'mv down' }, 'out of top 5'),
      r.gained > 0 && h('span', { class: 'gain' }, `+${r.gained.toLocaleString()}`),
      score);
    el.score = score;
    el.rankEl = el.querySelector('.rank');
    return el;
  };
  const rows = b.top.map((r) => {
    const el = rowEl(r, false);
    const fromTop = !b.first && r.prevRank && r.prevRank <= 5;
    el.style.transform = `translateY(${fromTop ? (r.prevRank - 1) * ROW : 5 * ROW + 30}px)`;
    if (!fromTop) el.style.opacity = 0;
    list.append(el);
    return { el, r };
  });
  const drops = (b.first ? [] : b.dropped).map((r) => {
    const el = rowEl(r, true);
    const y = (r.prevRank - 1) * ROW;
    el.style.transform = `translateY(${y}px)`;
    el.style.setProperty('--y', `${y}px`);
    list.append(el);
    return { el, r };
  });
  parts.push(list);
  $('#stage').replaceChildren(...parts);
  timer.start();

  // 1) points pop in, 2) rows slide to their new ranks while totals count up, 3) drop-outs fall off.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    list.classList.add('show-gain');
    setTimeout(() => {
      for (const { el, r } of rows) {
        el.classList.add('moving');
        el.style.transform = `translateY(${(r.rank - 1) * ROW}px)`;
        el.style.opacity = 1;
        countUp(el.score, r.prevScore, r.score, 900);
        setTimeout(() => (el.rankEl.textContent = r.rank), 450);
      }
      setTimeout(() => list.classList.add('show-moves'), 900);
      if (fun() && b.top.some((r) => r.gained > 0)) emojiRain(24);
      for (const { el, r } of drops) { el.classList.add('fall'); countUp(el.score, r.prevScore, r.score, 600); }
    }, 900);
  }));
}

function renderEnd() {
  const parts = [h('h2', { class: 'center' }, 'Final results')];
  if (S.teamBoard.length) parts.push(h('div', { class: 'row', style: 'justify-content:center' }, S.teamBoard.map((t, i) =>
    h('div', { class: 'pill', style: `background:${t.color};font-size:1.3rem` }, `${i + 1}. ${t.name} · ${t.avg.toLocaleString()} avg`))));
  const medals = ['🥇', '🥈', '🥉'];
  parts.push(h('div', { class: 'lb' }, S.top.map((p, i) => h('div', { class: 'r', style: p.team >= 0 && S.teams[p.team] ? `border-left:6px solid ${S.teams[p.team].color}` : '' },
    h('span', {}, i < 3 ? medals[i] : `${i + 1}`), h('span', {}, `${p.emoji || ''} ${p.name}${fun() && i === 0 ? ' 👑' : ''}`), h('span', { class: 's' }, p.score.toLocaleString())))));
  parts.push(h('div', { style: 'max-width:900px;margin:0 auto;width:100%' }, h('table', {},
    h('tr', {}, h('th', {}, 'Question'), h('th', {}, 'Answered'), h('th', {}, 'Correct')),
    S.perQuestion.map((q) => h('tr', {}, h('td', {}, q.text), h('td', {}, q.answered), h('td', {}, q.type === 'poll' ? 'poll' : q.answered ? `${Math.round((100 * q.correct) / q.answered)}%` : '–'))))));
  $('#stage').replaceChildren(...parts);
  api('/api/me').then((m) => { if (m.user?.isGuest) $('#stage').append(h('p', { style: 'text-align:center' }, 'Results are kept for 72 hours. ', h('a', { href: '/host', style: 'color:#b9a9ff' }, 'Save my games'), ' to keep them.')); });
}
