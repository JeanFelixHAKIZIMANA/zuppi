# Zuppi

Real-time quizzes and polls for event hosts and educators. A host runs the game on a big screen; players join on their phones with a QR code or room code and a nickname. "Zuppi" is a working name: change `BRAND_NAME` (or `src/config.js`) to rename it everywhere.

## Run it

Requires Node 22.13+ (uses the built-in `node:sqlite`).

```bash
npm install
cp .env.example .env   # optional; set ANTHROPIC_API_KEY for AI drafts
npm start
```

Open http://localhost:3000, pick a nickname, and create a game. Phones join at `/j/CODE` (the QR code on the lobby screen points there).

```bash
npm test   # end-to-end tests: guest host, live game with phones, reconnect, kick, cap, CSV, upgrade, expiry
```

## What's in the MVP

| Feature | Where |
|---|---|
| Guest hosts: nickname only, backed by a real `users` row with `is_guest = 1` and an httpOnly session cookie | `src/auth.js` |
| Upgrade with email link or Google: same record becomes a full account and keeps its games; if the email already has an account, the guest's games move to it and the guest row is deleted | `signInWithEmail` in `src/auth.js` |
| Guest limits: games deleted 72 h after creation, 3 AI drafts a day, 50 players a room (signed in: 200). Countdown banner asks guests to save | `src/config.js`, `cleanupExpired` in `src/server.js`, `public/js/host.js` |
| Editor: multiple choice, true/false, type-answer, poll; image link per question; timer 5 to 120 s or no timer | `public/js/host.js`, `src/games.js` |
| AI draft: topic or pasted text to 10 editable questions; regenerate one question | `src/ai.js` |
| Live engine: QR + 6-letter code, nickname filter, host can remove players, auto-reconnect to the same seat, +10 s button | `src/live.js`, `public/play.html` |
| Scoring: speed (500 to 1000 points by answer time) or accuracy (1000 per correct answer), chosen per session | `pointsFor` in `src/live.js` |
| Team mode: 2 to 4 teams, auto-balanced or players pick; team score is the average per member | `src/live.js` |
| Top-5 leaderboard on the big screen, own rank on each phone | `src/live.js` |
| Auto flow: when the answer timer ends (or everyone has answered) the leaderboard shows, then the next question starts on its own. Host sets answer time (or each question's own) and how long the leaderboard shows (or manual), can change both mid-game, pause, or add 10 s | `src/live.js`, `public/js/screen.js` |
| Animated leaderboard: points gained this round, totals counting up, rows sliding to new ranks with ▲/▼, players who leave the top 5 fall off with their emoji; countdown ring | `renderBoard` in `public/js/screen.js` |
| Results screen + CSV export (per player score and answers, per question accuracy, teams) | `src/export.js` |
| 4 starter templates (meeting, wedding, classroom, youth) | `TEMPLATES` in `src/games.js` |
| Light phone page: one HTML file with inline CSS/JS plus the Socket.IO client (WebSocket with long-polling fallback); taps show feedback before the server answers | `public/play.html` |

Games and rooms carry `visibility` (private by default) and `licence` fields so a public library can be added later without a rebuild.

## Production notes

- Set `NODE_ENV=production` and `BASE_URL` to the public https URL (secure cookies, QR links, email links).
- Live rooms are held in memory, so run **one** server process. A restart ends running games (saved games and results are in SQLite). Scaling out later means a Socket.IO adapter (e.g. Redis) and moving room state out of memory.
- Email sign-in uses Resend when `RESEND_API_KEY` is set; otherwise the link is printed to the server log (and shown on screen outside production).
- Google sign-in needs `GOOGLE_CLIENT_ID` with your domain listed as an authorised JavaScript origin.
- Rate limits for guest creation, sign-in emails and AI calls are in memory, per IP and per user.

## Not in the MVP yet

Word cloud polls, player accounts, public library, image upload (questions take an image link), audio questions, light branding, and a separate host-remote phone view.
