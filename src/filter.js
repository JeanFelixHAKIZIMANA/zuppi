// Small nickname filter. STRONG words are blocked anywhere in the name; SHORT words only as a whole word
// (so "Essex" or "Cucumber" still pass). Matching ignores case, accents and common leetspeak.
const STRONG = ['fuck','shit','bitch','cunt','pussy','asshole','slut','whore','nigger','nigga','faggot','retard','hitler','porn','wank','twat','putain','connard','salope','mierda','pendejo'];
const SHORT = ['dick','cock','sex','anal','cum','fag','rape','nazi','penis','vagina','kike','spic','chink','puta','merde','kuma','malaya','bastard'];
const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i' };
const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[013457@$!]/g, (c) => LEET[c]);
export function cleanNickname(raw) {
  const name = String(raw ?? '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
  if (!name) return { ok: false, error: 'Please enter a nickname.' };
  const folded = fold(name);
  const flat = folded.replace(/[^a-z]/g, '');
  const words = folded.split(/[^a-z]+/).filter(Boolean);
  if (STRONG.some((w) => flat.includes(w)) || words.some((w) => SHORT.includes(w)))
    return { ok: false, error: 'Please pick a different nickname.' };
  return { ok: true, name };
}
