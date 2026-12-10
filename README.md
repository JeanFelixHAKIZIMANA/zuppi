# Zuppi

Real-time quizzes and polls for event hosts and educators. A host runs the game on a big screen; players join on their phones with a QR code or room code and a nickname. "Zuppi" is a working name: change `BRAND_NAME` (or `src/config.js`) to rename it everywhere.

## Run it

Requires Node 22.13+ (uses the built-in `node:sqlite`).

```bash
npm install
cp .env.example .env   # optional; set GEMINI_API_KEY or ANTHROPIC_API_KEY for AI drafts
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
| AI draft: topic or pasted text to 10 editable questions; regenerate one question. Uses Gemini when GEMINI_API_KEY is set, Claude when ANTHROPIC_API_KEY is set (AI_PROVIDER picks if both) | `src/ai.js` |
| Players can leave at any point (Leave), or close the results screen (Done) | `player:leave` in `src/live.js`, `public/play.html` |
| Live engine: QR + 6-letter code, nickname filter, host can remove players, auto-reconnect to the same seat, +10 s button | `src/live.js`, `public/play.html` |
| Scoring: speed (500 to 1000 points by answer time) or accuracy (1000 per correct answer), chosen per session | `pointsFor` in `src/live.js` |
| Team mode: 2 to 4 teams, auto-balanced or players pick; team score is the average per member | `src/live.js` |
| Top-5 leaderboard on the big screen, own rank on each phone | `src/live.js` |
| Auto flow: when the answer timer ends (or everyone has answered) the leaderboard shows, then the next question starts on its own. Host sets answer time (or each question's own) and how long the leaderboard shows (or manual), can change both mid-game, pause, or add 10 s | `src/live.js`, `public/js/screen.js` |
| Animated leaderboard: points gained this round, totals counting up, rows sliding to new ranks with ▲/▼, players who leave the top 5 fall off with their emoji; countdown ring | `renderBoard` in `public/js/screen.js` |
| Results screen + CSV export (per player score and answers, per question accuracy, teams) | `src/export.js` |
| 4 starter templates (meeting, wedding, classroom, youth) | `TEMPLATES` in `src/games.js` |
| Game style: **Calm** (default, for meetings and classes) or **Fun** (colourful theme, fruit-emoji answers, floating emoji, emoji showers on correct answers and the podium), chosen per game in the editor | `public/css/fun.css` |
| Light phone page: one HTML file with inline CSS/JS plus the Socket.IO client (WebSocket with long-polling fallback); taps show feedback before the server answers | `public/play.html` |

Games and rooms carry `visibility` (private by default) and `licence` fields so a public library can be added later without a rebuild.

## Deploy

Zuppi needs **one always-running Node server** with a **persistent disk**: live rooms are held in memory and games are saved to a SQLite file. Serverless hosts such as Vercel run many short-lived copies that cannot share a live room and lose files on disk, so use a container host instead.

**Railway** (config in `railway.json`)
1. New Project → Deploy from GitHub repo → pick this repo. It builds the `Dockerfile`.
2. Add a Volume to the service, mount path `/data`.
3. Variables: `GEMINI_API_KEY` (or `ANTHROPIC_API_KEY`), `RESEND_API_KEY`, `MAIL_FROM`, `GOOGLE_CLIENT_ID`.
4. Settings → Networking → Generate Domain. Keep replicas at 1.

**Render** (blueprint in `render.yaml`)
1. New → Blueprint → pick this repo. It creates a Starter web service with a 1 GB disk at `/data`.
2. Fill in the secret variables when asked.

After the first deploy:
- **Google sign-in:** in Google Cloud Console → Credentials → your OAuth client, add the site's URL (e.g. `https://zuppi.up.railway.app`) under *Authorised JavaScript origins*.
- **Email links:** Resend only delivers to other people once your sending domain is verified; set `MAIL_FROM` to an address on that domain.
- `BASE_URL` is optional: the app uses the site's own address (or Railway/Render's) for QR codes and email links. Set it if you add a custom domain.

The server reads `.env` only when you run it yourself; on a host, put the same keys in its variables page. Never commit `.env`.

## Production notes

- Live rooms are in memory, so run **one** instance. A redeploy or restart ends running games (saved games and results stay on the disk). Scaling out later means a Socket.IO Redis adapter and moving room state out of memory.
- Rate limits for guest creation, sign-in emails and AI calls are in memory, per IP and per user.

## Not in the MVP yet

Word cloud polls, player accounts, public library, image upload (questions take an image link), audio questions, light branding, and a separate host-remote phone view.
