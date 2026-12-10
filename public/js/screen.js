const code = location.pathname.split('/').pop().toUpperCase();
const socket = io({ transports: ['websocket', 'polling'] });
let S = null, tick = null, brand = 'Zuppi';
api('/api/me').then((m) => { brand = m.brand; setBrand(brand); });

socket.on('connect', () => {
  $('#net').classList.add('hidden');
  socket.emit('host:open', { code }, (r) => { if (!r.ok) $('#stage').replaceChildren(h('h2', { class: 'center' }, r.error), h('p', { style: 'text-align:center' }, h('a', { href: '/host', style: 'color:#b9a9ff' }, 'Back to your games'))); });
});
socket.on('disconnect', () => $('#net').classList.remove('hidden'));
socket.on('state', (s) => { S = s; render(); });

const send = (ev, data) => socket.emit(ev, data);
const joinUrl = () => `${location.host}/j/${code}`;
document.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'ArrowRight') && e.target === document.body) { e.preventDefault(); send('host:next'); } });

function controls() {
  const c = [];
  const last = S.qi + 1 >= S.total;
  const nextLabel = { lobby: 'Start', question: 'Show answer', reveal: S.question?.type === 'poll' ? (last ? 'Final results' : 'Next question') : 'Leaderboard', leaderboard: last ? 'Final results' : 'Next question' }[S.phase];
  if (S.phase === 'question' && S.endsIn != null) c.push(h('button', { class: 'btn', onclick: () => send('host:addTime', { seconds: 10 }) }, '+10 s'));
  if (S.phase !== 'end') c.push(h('button', { class: 'btn primary', disabled: S.phase === 'lobby' && !S.playerCount, onclick: () => send('host:next') }, nextLabel || 'Next'));
  if (S.phase !== 'end' && S.phase !== 'lobby') c.push(h('button', { class: 'btn', onclick: () => confirm('End the game now and show final results?') && send('host:end') }, 'End'));
  if (S.phase === 'end') c.push(h('a', { class: 'btn primary', href: `/api/runs/${S.runId}/csv` }, 'Download results (CSV)'), h('a', { class: 'btn', href: '/host' }, 'Back to games'));
  if (S.phase === 'lobby') c.push(h('a', { class: 'btn', href: '/host' }, 'Exit'));
  return c;
}

function optionBox(text, i, extra = {}) {
  return h('div', { class: `o ${extra.dim ? 'dim' : ''}`, style: `background:${OPT_COLORS[i]}` },
    extra.pct != null && h('div', { class: 'bar2', style: `width:${extra.pct}%` }),
    h('span', {}, OPT_SHAPES[i]), h('span', {}, text), extra.n != null && h('span', { class: 'n' }, extra.n));
}

function startTimer(el) {
  clearInterval(tick);
  if (S.endsIn == null) { el.textContent = '∞'; return; }
  const end = Date.now() + S.endsIn;
  const upd = () => { el.textContent = Math.max(0, Math.ceil((end - Date.now()) / 1000)); };
  upd(); tick = setInterval(upd, 250);
}

function render() {
  document.title = `${S.title} · ${S.code}`;
  $('#title').textContent = S.title;
  $('#count').textContent = `${S.connected}/${S.playerCount} players`;
  $('#controls').replaceChildren(...controls());
  const st = $('#stage');
  clearInterval(tick);

  if (S.phase === 'lobby') {
    const seg = (name, opts, cur) => h('div', { class: 'seg' }, opts.map(([v, l]) => h('button', { class: String(cur) === String(v) ? 'on' : '', onclick: () => send('host:settings', { [name]: v }) }, l)));
    st.replaceChildren(
      h('div', { class: 'lobby' },
        h('div', { class: 'qr' }, h('img', { src: `/qr/${S.code}.svg`, alt: 'QR code to join' })),
        h('div', {}, h('div', { class: 'join-url' }, 'Join at ', h('b', {}, joinUrl()), ' or enter code'), h('div', { class: 'big-code' }, S.code),
          h('div', { class: 'row', style: 'margin-top:1.2rem' },
            seg('scoring', [['speed', 'Speed + accuracy'], ['accuracy', 'Accuracy only']], S.settings.scoring),
            seg('teams', [[0, 'No teams'], [2, '2 teams'], [3, '3 teams'], [4, '4 teams']], S.settings.teams),
            S.settings.teams > 0 && seg('teamPick', [['auto', 'Auto teams'], ['choose', 'Players choose']], S.settings.teamPick)),
          h('p', { class: 'muted', style: 'color:#9a9db3' }, `Up to ${S.cap} players. Click a name to remove a player.`))),
      h('div', { class: 'chips' }, S.players.length ? S.players.map((p) => h('button', {
        class: `chip ${p.connected ? '' : 'off'}`, title: 'Remove player',
        style: p.team >= 0 && S.teams[p.team] ? `box-shadow:inset 4px 0 0 ${S.teams[p.team].color}` : '',
        onclick: () => confirm(`Remove ${p.name}?`) && send('host:kick', { pid: p.pid }) }, p.name))
        : h('p', { style: 'color:#9a9db3;font-size:1.3rem' }, 'Waiting for players…')));
    return;
  }

  if (S.phase === 'question' || S.phase === 'reveal') {
    const q = S.question, stats = S.stats, reveal = S.phase === 'reveal';
    const timer = h('div', { class: 'timer' });
    const top = h('div', { class: 'row' }, h('span', { class: 'pill' }, `${q.qi + 1} / ${q.total}`), h('span', { class: 'pill' }, q.type === 'poll' ? 'Poll' : q.type === 'type' ? 'Type your answer' : q.type === 'tf' ? 'True or false' : 'Quiz'),
      h('span', { class: 'grow' }), h('span', { class: 'pill' }, `${stats.answered} answered`), !reveal && timer);
    const parts = [top, h('div', { class: 'qtext' }, q.text)];
    if (q.image) parts.push(h('img', { class: 'qimg', src: q.image, alt: '' }));
    if (q.options) {
      const total = Math.max(1, stats.answered);
      parts.push(h('div', { class: 'opts' }, q.options.map((o, i) => optionBox(o, i, reveal
        ? { pct: Math.round((100 * stats.counts[i]) / total), n: stats.counts[i], dim: S.correct && !S.correct.includes(i) } : {}))));
    } else if (reveal) {
      parts.push(h('h2', { class: 'center' }, 'Answer: ', S.answers.join(' / ')),
        h('div', { class: 'typed' }, stats.topTyped.map((t) => h('span', {}, `${t.text || '(blank)'} · ${t.n}`))));
    } else parts.push(h('p', { style: 'text-align:center;font-size:1.5rem;color:#c9cbe0;margin-top:auto' }, 'Type your answer on your phone'));
    if (reveal && q.type !== 'poll') parts.push(h('p', { style: 'text-align:center;font-size:1.3rem' }, `${stats.correct} of ${stats.answered} got it right`));
    st.replaceChildren(...parts);
    if (!reveal) startTimer(timer);
    return;
  }

  if (S.phase === 'leaderboard' || S.phase === 'end') {
    const parts = [h('h2', { class: 'center' }, S.phase === 'end' ? 'Final results' : 'Top 5')];
    if (S.teamBoard.length) parts.push(h('div', { class: 'row', style: 'justify-content:center' }, S.teamBoard.map((t, i) =>
      h('div', { class: 'pill', style: `background:${t.color};font-size:1.3rem` }, `${i + 1}. ${t.name} · ${t.avg}`))));
    const medals = ['🥇', '🥈', '🥉'];
    parts.push(h('div', { class: 'lb' }, S.top.map((p, i) => h('div', { class: 'r', style: p.team >= 0 && S.teams[p.team] ? `border-left:6px solid ${S.teams[p.team].color}` : '' },
      h('span', {}, S.phase === 'end' && i < 3 ? medals[i] : `${i + 1}`), h('span', {}, p.name), h('span', { class: 's' }, p.score)))));
    if (S.phase === 'end') {
      parts.push(h('div', { style: 'max-width:900px;margin:0 auto;width:100%;overflow:auto' }, h('table', {},
        h('tr', {}, h('th', {}, 'Question'), h('th', {}, 'Answered'), h('th', {}, 'Correct')),
        S.perQuestion.map((q) => h('tr', {}, h('td', {}, q.text), h('td', {}, q.answered), h('td', {}, q.type === 'poll' ? 'poll' : q.answered ? `${Math.round((100 * q.correct) / q.answered)}%` : '–'))))));
      api('/api/me').then((m) => { if (m.user?.isGuest) $('#stage').append(h('p', { style: 'text-align:center' }, 'Results are kept for 72 hours. ', h('a', { href: '/host', style: 'color:#b9a9ff' }, 'Save my games'), ' to keep them.')); });
    }
    st.replaceChildren(...parts);
  }
}
