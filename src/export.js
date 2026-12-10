// Results CSV: per-player scores, per-question accuracy, and every answer.
const cell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const row = (arr) => arr.map(cell).join(',');

function answerText(q, a) {
  if (!a) return '';
  if (q.type === 'type') return a.answer;
  return q.options?.[a.answer] ?? '';
}

export function resultsCsv(r) {
  const lines = [];
  const teamName = (t) => (t >= 0 ? r.teams[t] || '' : '');
  lines.push(row(['Game', r.title]), row(['Date', new Date(r.endedAt).toISOString()]), row(['Scoring', r.settings.scoring]), '');
  lines.push(row(['Players']));
  lines.push(row(['Rank', 'Nickname', 'Team', 'Score', 'Correct', 'Answered', ...r.questions.map((_, i) => `Q${i + 1}`)]));
  for (const p of r.players) {
    const ans = r.questions.map((_, i) => p.answers[i]);
    lines.push(row([p.rank, p.name, teamName(p.team), p.score, ans.filter((a) => a?.correct).length, ans.filter(Boolean).length,
      ...r.questions.map((q, i) => answerText(q, p.answers[i]))]));
  }
  lines.push('', row(['Questions']));
  lines.push(row(['#', 'Type', 'Question', 'Correct answer', 'Answered', 'Correct', 'Accuracy %']));
  r.questions.forEach((q, i) => {
    const tried = r.players.filter((p) => p.answers[i]);
    const ok = tried.filter((p) => p.answers[i].correct).length;
    const right = q.type === 'type' ? (q.answers || []).join(' / ') : q.type === 'poll' ? '(poll)' : (q.correct || []).map((c) => q.options[c]).join(' / ');
    lines.push(row([i + 1, q.type, q.text, right, tried.length, q.type === 'poll' ? '' : ok, q.type === 'poll' || !tried.length ? '' : Math.round((100 * ok) / tried.length)]));
  });
  if (r.teamBoard?.length) {
    lines.push('', row(['Teams']), row(['Team', 'Members', 'Average score', 'Total score']));
    for (const t of r.teamBoard) lines.push(row([t.name, t.members, t.avg, t.total]));
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}
