import { TIMER, LIMITS } from './config.js';

const str = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
const clampTime = (t) => {
  t = Number(t);
  if (t === 0) return 0; // 0 = no timer (host advances); accessibility option
  if (!Number.isFinite(t)) return TIMER.default;
  return Math.min(TIMER.max, Math.max(TIMER.min, Math.round(t)));
};
const imageUrl = (u) => { u = str(u, 500); return /^https:\/\/\S+$/i.test(u) ? u : ''; };

export function cleanQuestion(raw) {
  const type = ['mc', 'tf', 'type', 'poll'].includes(raw?.type) ? raw.type : 'mc';
  const q = { type, text: str(raw?.text, 240), image: imageUrl(raw?.image), time: clampTime(raw?.time ?? TIMER.default) };
  if (type === 'tf') {
    q.options = ['True', 'False'];
    const c = Array.isArray(raw?.correct) ? Number(raw.correct[0]) : 0;
    q.correct = [c === 1 ? 1 : 0];
  } else if (type === 'type') {
    q.answers = (Array.isArray(raw?.answers) ? raw.answers : []).map((a) => str(a, 80)).filter(Boolean).slice(0, 5);
  } else {
    const max = type === 'poll' ? 6 : 4;
    q.options = (Array.isArray(raw?.options) ? raw.options : []).map((o) => str(o, 90)).slice(0, max);
    while (q.options.length < 2) q.options.push('');
    if (type === 'mc') {
      const c = (Array.isArray(raw?.correct) ? raw.correct : [0]).map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < q.options.length);
      q.correct = c.length ? [...new Set(c)] : [0];
    }
  }
  return q;
}

export function cleanGame(raw) {
  const questions = (Array.isArray(raw?.questions) ? raw.questions : []).slice(0, LIMITS.questionsPerGame).map(cleanQuestion);
  // style: 'calm' (default, corporate/classroom) or 'fun' (colourful, emoji-heavy party look).
  return { title: str(raw?.title, 100) || 'Untitled game', style: raw?.style === 'fun' ? 'fun' : 'calm', questions };
}

// Problems that stop a game from being run live (editor can still save drafts).
export function problems(game) {
  const out = [];
  if (!game.questions.length) out.push('Add at least one question.');
  game.questions.forEach((q, i) => {
    const n = i + 1;
    if (!q.text) out.push(`Question ${n} has no text.`);
    if ((q.type === 'mc' || q.type === 'poll') && q.options.some((o) => !o)) out.push(`Question ${n} has an empty option.`);
    if (q.type === 'type' && !q.answers.length) out.push(`Question ${n} needs at least one accepted answer.`);
  });
  return out;
}

const mc = (text, options, correct, time = 20) => ({ type: 'mc', text, options, correct: [correct], time });
const tf = (text, isTrue, time = 15) => ({ type: 'tf', text, options: ['True', 'False'], correct: [isTrue ? 0 : 1], time });
const poll = (text, options, time = 20) => ({ type: 'poll', text, options, time });
const typed = (text, answers, time = 30) => ({ type: 'type', text, answers, time });

export const TEMPLATES = [
  { id: 'icebreaker', title: 'Team meeting icebreaker', questions: [
    poll('How is your week going?', ['Great', 'Okay', 'Busy', 'Need coffee']),
    poll('Best way to start a meeting?', ['On time', 'With a joke', 'With snacks', 'Skip it, send an email']),
    mc('How many minutes are in a day?', ['1,440', '1,240', '2,400', '960'], 0),
    tf('Honey never spoils if stored properly.', true),
    typed('Which planet is known as the Red Planet?', ['Mars']),
  ] },
  { id: 'wedding', style: 'fun', title: 'Wedding: how well do you know the couple?', questions: [
    poll('Who said "I love you" first?', ['Partner A', 'Partner B', 'Both at once', 'Still waiting']),
    poll('Who is the better cook?', ['Partner A', 'Partner B', 'Takeaway wins']),
    poll('Where should the honeymoon be?', ['Beach', 'Mountains', 'A big city', 'Stay home']),
    tf('A traditional first anniversary gift is paper.', true),
  ] },
  { id: 'classroom', title: 'Classroom: science warm-up', questions: [
    mc('What gas do plants absorb from the air?', ['Oxygen', 'Carbon dioxide', 'Nitrogen', 'Helium'], 1),
    mc('What is H2O?', ['Salt', 'Water', 'Hydrogen', 'Oxygen'], 1),
    tf('Sound travels faster in water than in air.', true),
    typed('What force keeps us on the ground?', ['Gravity']),
    mc('Which organ pumps blood around the body?', ['Lungs', 'Brain', 'Heart', 'Liver'], 2),
  ] },
  { id: 'youth', style: 'fun', title: 'Youth night: fun facts', questions: [
    mc('Which animal is the largest on Earth?', ['Elephant', 'Blue whale', 'Giraffe', 'Great white shark'], 1),
    tf('Octopuses have three hearts.', true),
    poll('Pick the snack for next week', ['Pizza', 'Popcorn', 'Fruit', 'Chips']),
    mc('How many continents are there?', ['5', '6', '7', '8'], 2),
  ] },
].map((t) => ({ style: 'calm', ...t, questions: t.questions.map(cleanQuestion) }));
