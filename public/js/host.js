let me = null;          // /api/me payload
let games = [];
let current = null;     // game being edited
let aiSource = null;    // last AI topic/text, for regenerating one question
let dirty = false;

const TIMES = [[0, 'No timer'], [5, '5 s'], [10, '10 s'], [15, '15 s'], [20, '20 s'], [30, '30 s'], [45, '45 s'], [60, '60 s'], [90, '90 s'], [120, '120 s']];
const TYPE_NAMES = { mc: 'Multiple choice', tf: 'True / false', type: 'Type answer', poll: 'Poll' };

async function loadMe() {
  me = await api('/api/me');
  setBrand(me.brand);
  document.title = `${me.brand} host`;
  if (!me.user) { location.href = '/'; return; }
  const u = me.user;
  $('#who').replaceChildren(u.nickname, ' ', h('span', { class: `badge ${u.isGuest ? 'guest' : ''}` }, u.isGuest ? 'Guest' : u.email));
  $('#saveBtn').classList.toggle('hidden', !u.isGuest);
  $('#logoutBtn').classList.toggle('hidden', u.isGuest);
  $('#guestBanner').classList.toggle('hidden', !u.isGuest);
  $('#savedBanner').classList.toggle('hidden', !(new URLSearchParams(location.search).get('saved') && !u.isGuest));
  $('#aiLeft').textContent = `${me.aiLeft} of ${me.limits.aiPerDay} drafts left today.`;
}

// ---------- guest countdown ----------
function tickCountdown() {
  if (!me?.user?.isGuest) return;
  const soonest = games.filter((g) => g.expiresAt).map((g) => g.expiresAt).sort((a, b) => a - b)[0];
  $('#countdown').textContent = soonest ? `Your first game will be deleted in ${fmtLeft(soonest - Date.now())}.` : '';
  $('#guestBanner').style.background = soonest && soonest - Date.now() < 12 * 3600000 ? '#ffe9e6' : '';
}
setInterval(tickCountdown, 30000);

// ---------- dashboard ----------
async function loadDash() {
  const [{ games: g, rooms }, { templates }, { runs }] = await Promise.all([api('/api/games'), api('/api/templates'), api('/api/runs')]);
  games = g;
  tickCountdown();
  $('#rooms').replaceChildren(...rooms.filter((r) => r.phase !== 'end').map((r) => h('div', { class: 'item', style: 'border-color:var(--brand)' },
    h('span', { class: 'badge' }, 'LIVE'), h('span', { class: 't grow' }, `${r.title} · ${r.code} · ${r.players} players`),
    h('a', { class: 'btn sm primary', href: `/screen/${r.code}` }, 'Open screen'))));
  $('#games').replaceChildren(...(games.length ? games.map((x) => h('div', { class: 'item' },
    h('div', { class: 'grow' }, h('div', { class: 't' }, x.title, x.style === 'fun' && h('span', { class: 'badge', style: 'margin-left:.5em' }, '🎉 Fun')), h('div', { class: 'small muted' },
      `${x.count} question${x.count === 1 ? '' : 's'}`, x.expiresAt ? ` · deleted in ${fmtLeft(x.expiresAt - Date.now())}` : '')),
    h('button', { class: 'btn sm', onclick: () => openGame(x.id) }, 'Edit'),
    h('button', { class: 'btn sm', onclick: async () => { await api(`/api/games/${x.id}/duplicate`, { method: 'POST' }); loadDash(); } }, 'Duplicate'),
    h('button', { class: 'btn sm danger', onclick: async () => { if (confirm(`Delete "${x.title}"?`)) { await api(`/api/games/${x.id}`, { method: 'DELETE' }); loadDash(); } } }, 'Delete'),
    h('button', { class: 'btn sm primary', onclick: () => { current = { id: x.id }; openStart(); } }, 'Start')))
    : [h('p', { class: 'muted' }, 'No games yet. Start a new one, draft one with AI, or pick a template below.')]));
  $('#templates').replaceChildren(...templates.map((t) => h('div', { class: 'item' },
    h('div', { class: 'grow' }, h('div', { class: 't' }, t.title), h('div', { class: 'small muted' }, `${t.count} questions · ${t.style === 'fun' ? '🎉 Fun' : 'Calm'}`)),
    h('button', { class: 'btn sm', onclick: async () => { const g2 = await api(`/api/templates/${t.id}/use`, { method: 'POST' }); openGame(g2.id); } }, 'Use'))));
  $('#runs').replaceChildren(...(runs.length ? runs.map((r) => h('div', { class: 'item' },
    h('div', { class: 'grow' }, h('div', { class: 't' }, r.title), h('div', { class: 'small muted' }, `${new Date(r.createdAt).toLocaleString()} · ${r.players} players`)),
    h('button', { class: 'btn sm', onclick: () => showRun(r.id) }, 'View'),
    h('a', { class: 'btn sm', href: `/api/runs/${r.id}/csv` }, 'CSV')))
    : [h('p', { class: 'muted small' }, 'Results from your live games show up here.')]));
}

function show(view) {
  $('#dash').classList.toggle('hidden', view !== 'dash');
  $('#editor').classList.toggle('hidden', view !== 'editor');
  if (view === 'dash') { history.replaceState(null, '', '/host'); loadDash(); }
}

// ---------- editor ----------
const blank = (type) => ({ mc: { type, text: '', options: ['', '', '', ''], correct: [0], time: 20 }, tf: { type, text: '', options: ['True', 'False'], correct: [0], time: 15 },
  type: { type, text: '', answers: [''], time: 30 }, poll: { type, text: '', options: ['', ''], time: 20 } })[type];

async function openGame(gid) {
  current = await api(`/api/games/${gid}`);
  aiSource = null;
  history.replaceState(null, '', `/host?game=${gid}`);
  renderEditor();
  show('editor');
}
function markDirty() { dirty = true; $('#saveState').textContent = 'Unsaved changes'; }

const STYLE_HINT = { calm: 'Clean and quiet. Good for meetings, classes and talks.', fun: 'Bright colours, emoji answers and celebrations. Good for parties, youth nights and weddings.' };
function renderStyle() {
  current.style = current.style === 'fun' ? 'fun' : 'calm';
  $$('#styleSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === current.style));
  $('#styleHint').textContent = STYLE_HINT[current.style];
}
$('#styleSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; current.style = b.dataset.v; markDirty(); renderStyle(); });

function renderEditor() {
  renderStyle();
  $('#title').value = current.title;
  $('#problems').textContent = '';
  $('#questions').replaceChildren(...current.questions.map(renderQ));
}

function renderQ(q, i) {
  const all = current.questions;
  const redraw = () => renderEditor();
  const set = (k, v) => { q[k] = v; markDirty(); };
  const head = h('div', { class: 'head' },
    h('span', { class: 'num' }, `${i + 1}`),
    h('select', { style: 'width:auto', onchange: (e) => { all[i] = { ...blank(e.target.value), text: q.text, image: q.image, time: q.time }; markDirty(); redraw(); } },
      Object.entries(TYPE_NAMES).map(([v, n]) => h('option', { value: v, selected: q.type === v }, n))),
    h('select', { style: 'width:auto', title: 'Timer', onchange: (e) => set('time', Number(e.target.value)) },
      (TIMES.some(([v]) => v === q.time) ? TIMES : [...TIMES, [q.time, `${q.time} s`]].sort((a, b) => a[0] - b[0])).map(([v, n]) => h('option', { value: v, selected: q.time === v }, n))),
    h('span', { class: 'grow' }),
    aiSource && h('button', { class: 'btn sm', title: 'Replace with a new AI question', onclick: (e) => regenerate(i, e.target) }, 'Regenerate'),
    h('button', { class: 'btn sm', disabled: i === 0, onclick: () => { [all[i - 1], all[i]] = [all[i], all[i - 1]]; markDirty(); redraw(); } }, '↑'),
    h('button', { class: 'btn sm', disabled: i === all.length - 1, onclick: () => { [all[i + 1], all[i]] = [all[i], all[i + 1]]; markDirty(); redraw(); } }, '↓'),
    h('button', { class: 'btn sm danger', onclick: () => { all.splice(i, 1); markDirty(); redraw(); } }, 'Delete'));

  const body = [h('input', { type: 'text', maxLength: 240, placeholder: 'Question', value: q.text, oninput: (e) => set('text', e.target.value) }),
    h('input', { type: 'url', placeholder: 'Image link (optional, https://…)', value: q.image || '', style: 'margin-top:.4rem', oninput: (e) => set('image', e.target.value) })];

  if (q.type === 'type') {
    body.push(h('div', { class: 'small muted', style: 'margin-top:.5rem' }, 'Accepted answers (case and accents are ignored)'));
    q.answers.forEach((a, j) => body.push(h('div', { class: 'opt' },
      h('input', { type: 'text', maxLength: 80, value: a, placeholder: `Answer ${j + 1}`, oninput: (e) => { q.answers[j] = e.target.value; markDirty(); } }),
      q.answers.length > 1 && h('button', { class: 'btn sm', onclick: () => { q.answers.splice(j, 1); markDirty(); redraw(); } }, '✕'))));
    if (q.answers.length < 5) body.push(h('button', { class: 'btn sm', style: 'margin-top:.4rem', onclick: () => { q.answers.push(''); redraw(); } }, '+ Answer'));
  } else {
    const fixed = q.type === 'tf';
    const max = q.type === 'poll' ? 6 : 4;
    q.options.forEach((o, j) => body.push(h('div', { class: 'opt' },
      h('span', { class: 'sw', style: `background:${OPT_COLORS[j]}` }),
      fixed ? h('span', { class: 'grow' }, o) : h('input', { type: 'text', maxLength: 90, value: o, placeholder: `Option ${j + 1}`, oninput: (e) => { q.options[j] = e.target.value; markDirty(); } }),
      q.type !== 'poll' && h('label', { class: 'small', style: 'display:flex;gap:.3em;align-items:center;margin:0;white-space:nowrap' },
        h('input', { type: q.type === 'tf' ? 'radio' : 'checkbox', name: `c${i}`, checked: q.correct.includes(j), onchange: (e) => {
          if (q.type === 'tf') q.correct = [j];
          else q.correct = e.target.checked ? [...new Set([...q.correct, j])] : q.correct.filter((c) => c !== j);
          if (!q.correct.length) q.correct = [j];
          markDirty(); redraw();
        } }), 'Correct'),
      !fixed && q.options.length > 2 && h('button', { class: 'btn sm', onclick: () => { q.options.splice(j, 1); if (q.correct) q.correct = q.correct.filter((c) => c !== j).map((c) => (c > j ? c - 1 : c)); if (q.correct && !q.correct.length) q.correct = [0]; markDirty(); redraw(); } }, '✕'))));
    if (!fixed && q.options.length < max) body.push(h('button', { class: 'btn sm', style: 'margin-top:.4rem', onclick: () => { q.options.push(''); redraw(); } }, '+ Option'));
  }
  return h('div', { class: 'q' }, head, ...body);
}

async function saveGame() {
  current.title = $('#title').value;
  const saved = await api(`/api/games/${current.id}`, { method: 'PUT', body: { title: current.title, style: current.style, questions: current.questions } });
  current = { ...saved, problems: undefined };
  dirty = false;
  renderEditor();
  $('#saveState').textContent = 'Saved';
  $('#problems').textContent = saved.problems.length ? saved.problems.join(' ') : '';
  return saved.problems;
}

async function regenerate(i, btn) {
  btn.disabled = true; btn.replaceChildren(h('span', { class: 'spinner' }));
  try {
    const nq = await api('/api/ai/regenerate', { body: { ...aiSource, existing: current.questions } });
    current.questions[i] = { ...nq, time: current.questions[i].time };
    markDirty(); renderEditor();
  } catch (e) { alert(e.message); btn.disabled = false; btn.textContent = 'Regenerate'; }
}

// ---------- AI draft ----------
let aiTarget = 'current';
function openAi(target) {
  aiTarget = target;
  $('#aiErr').textContent = me.aiEnabled ? '' : 'AI drafts are not set up on this server yet (add GEMINI_API_KEY or ANTHROPIC_API_KEY).';
  $('#aiLeft').textContent = `${me.aiLeft} of ${me.limits.aiPerDay} drafts left today.`;
  $('#aiDlg').showModal();
}
$('#aiForm').addEventListener('submit', async (e) => {
  if (e.submitter?.value !== 'go') return;
  e.preventDefault();
  const body = { topic: $('#aiTopic').value.trim(), text: $('#aiText').value.trim(), level: $('#aiLevel').value.trim() };
  if (!body.topic && !body.text) { $('#aiErr').textContent = 'Give a topic or paste some text.'; return; }
  const go = $('#aiGo'); go.disabled = true; go.replaceChildren(h('span', { class: 'spinner' }), ' Drafting…');
  try {
    const draft = await api('/api/ai/draft', { body });
    me.aiLeft = draft.aiLeft;
    if (aiTarget === 'new') {
      const g = await api('/api/games', { body: { title: draft.title, questions: draft.questions } });
      await openGame(g.id);
    } else {
      current.questions.push(...draft.questions);
      if (!$('#title').value.trim() || /^Untitled/.test($('#title').value)) { $('#title').value = draft.title; current.title = draft.title; }
      markDirty(); renderEditor();
    }
    aiSource = { topic: body.topic, text: body.text };
    renderEditor();
    $('#aiDlg').close();
  } catch (err) { $('#aiErr').textContent = err.message; }
  finally { go.disabled = false; go.textContent = 'Draft 10 questions'; }
});

// ---------- start ----------
const startOpts = { scoring: 'speed', teams: '0', teamPick: 'auto' };
$$('#startDlg .seg').forEach((seg) => seg.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  $$('button', seg).forEach((x) => x.classList.toggle('on', x === b));
  startOpts[seg.dataset.name] = b.dataset.v;
  $('#teamPickRow').classList.toggle('hidden', startOpts.teams === '0');
}));
function openStart() {
  $('#startErr').textContent = '';
  $('#capNote').textContent = `Up to ${me.limits.players} players can join.` + (me.user.isGuest ? ' Signed-in hosts get 200.' : '');
  $('#startDlg').showModal();
}
$('#startDlg form').addEventListener('submit', async (e) => {
  if (e.submitter?.value !== 'go') return;
  e.preventDefault();
  try {
    if (dirty) { const p = await saveGame(); if (p.length) throw new Error(p.join(' ')); }
    const { code } = await api('/api/rooms', { body: { gameId: current.id, ...startOpts, answerTime: Number($('#answerTime').value), boardTime: Number($('#boardTime').value) } });
    location.href = `/screen/${code}`;
  } catch (err) { $('#startErr').textContent = err.message; }
});

// ---------- results ----------
async function showRun(rid) {
  const r = await api(`/api/runs/${rid}`);
  $('#runTitle').textContent = r.title;
  $('#runCsv').href = `/api/runs/${rid}/csv`;
  const teamName = (t) => (t >= 0 ? r.teams[t] : '');
  $('#runBody').replaceChildren(
    h('h4', {}, 'Players'),
    h('table', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'Nickname'), r.teams.length && h('th', {}, 'Team'), h('th', {}, 'Score'), h('th', {}, 'Correct')),
      r.players.map((p) => h('tr', {}, h('td', {}, p.rank), h('td', {}, p.name), r.teams.length && h('td', {}, teamName(p.team)), h('td', {}, p.score),
        h('td', {}, `${Object.values(p.answers).filter((a) => a.correct).length} / ${r.questions.filter((q) => q.type !== 'poll').length}`)))),
    h('h4', {}, 'Questions'),
    h('table', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'Question'), h('th', {}, 'Answered'), h('th', {}, 'Accuracy')),
      r.questions.map((q, i) => {
        const tried = r.players.filter((p) => p.answers[i]);
        const ok = tried.filter((p) => p.answers[i].correct).length;
        return h('tr', {}, h('td', {}, i + 1), h('td', {}, q.text), h('td', {}, tried.length), h('td', {}, q.type === 'poll' ? 'poll' : tried.length ? `${Math.round((100 * ok) / tried.length)}%` : '–'));
      })));
  $('#runDlg').showModal();
}

// ---------- sign in / upgrade ----------
function openSave() {
  $('#emailMsg').textContent = '';
  $('#saveDlg').showModal();
  if (me.googleClientId && !$('#gsi').dataset.ready) {
    const s = h('script', { src: 'https://accounts.google.com/gsi/client', async: true, onload: () => {
      google.accounts.id.initialize({ client_id: me.googleClientId, callback: async ({ credential }) => {
        try { await api('/api/auth/google', { body: { credential } }); location.href = '/host?saved=1'; } catch (e) { $('#emailMsg').textContent = e.message; }
      } });
      google.accounts.id.renderButton($('#gsi'), { theme: 'outline', size: 'large', text: 'continue_with' });
    } });
    document.head.append(s);
    $('#gsi').dataset.ready = '1';
  }
}
$('#emailForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await api('/api/auth/email', { body: { email: $('#email').value } });
    $('#emailMsg').replaceChildren(r.devLink ? h('span', {}, 'Email is not set up on this server. Dev link: ', h('a', { href: r.devLink }, 'sign in')) : 'Check your inbox for a sign-in link.');
  } catch (err) { $('#emailMsg').textContent = err.message; }
});

// ---------- wiring ----------
$('#saveBtn').onclick = openSave;
$$('[data-save]').forEach((b) => (b.onclick = openSave));
$('#logoutBtn').onclick = async () => { await api('/api/logout', { method: 'POST' }); location.href = '/'; };
$('#newGame').onclick = async () => { const g = await api('/api/games', { body: { title: 'Untitled game', questions: [blank('mc')] } }); openGame(g.id); };
$('#aiNew').onclick = () => openAi('new');
$('#aiOpen').onclick = () => openAi('current');
$('#back').onclick = async () => { if (dirty && confirm('Save changes first?')) await saveGame(); dirty = false; show('dash'); };
$('#saveGame').onclick = () => saveGame().catch((e) => alert(e.message));
$('#startGame').onclick = openStart;
$('#title').oninput = markDirty;
$$('[data-add]').forEach((b) => (b.onclick = () => { current.questions.push(blank(b.dataset.add)); markDirty(); renderEditor(); $('#questions').lastElementChild?.scrollIntoView({ behavior: 'smooth' }); }));
window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

(async () => {
  await loadMe();
  if (!me.user) return;
  const gid = new URLSearchParams(location.search).get('game');
  if (gid) { await loadDash(); openGame(gid).catch(() => show('dash')); } else show('dash');
})();
