# How it works, in plain language

This page explains how the platform is built and why. Read it before changing anything important.

## The big picture

```
Student or admin's browser
        │  HTTPS
        ▼
     Nginx  ──────────────►  website files (web/dist)
        │  /api
        ▼
 Express backend  ◄────────►  PostgreSQL database
        ▲
        │  "Any code to run?" / "Here is the result"
        │
     Judge (separate server)  ──►  isolate sandbox runs the student's code
```

- **Nginx** is the front door. It handles HTTPS, hands out the website files, and passes `/api` requests to the backend.
- **The website** (`web/`) is everything people see. It never decides anything important; it asks the backend.
- **The backend** (`server/`) holds every rule: who you are, what time it is, what is saved, what you scored.
- **PostgreSQL** is the permanent memory. If it is not in the database, it did not happen.
- **The judge** (`judge/`) runs students' code. It lives on another server and has no database password.

There is no Redis, no WebSockets and no separate worker process. At 300 students they are not needed, and every extra part is one more thing that can break on exam day. The browser simply asks for news every few seconds.

## Where to find things in the backend

```
server/src/
├── auth/          sign in, sign out, sessions, passwords
├── assessments/   what students see: list, join by code, start
├── attempts/      the exam itself: open, autosave, submit, auto-submit, scoring
├── submissions/   the judge's door: hand out code, receive verdicts
├── results/       ranking, leaderboard, CSV export, rescoring
├── admin/         exams and questions, people, live room, extend time
├── questions/     question checks and CSV import
├── db/            table definitions, migrations, demo data
├── lib/           small helpers: errors, rate limits, admin log
├── app.ts         puts all the routes together
└── server.ts      starts everything
```

Each folder has a `routes.ts` (what URLs exist) and, where needed, a file with the logic. Every file starts with a comment saying what it is for.

## The important decisions

### The server keeps time, not the laptop
When a student presses Start, the server writes down when their exam ends (`attempts.ends_at`). The countdown in the browser is only a display. Changing the laptop's clock does nothing, because the server checks its own clock on every save.

### Every answer has a version number
Each change in the browser gets a number that only goes up. The server keeps an answer only if its number is higher than the stored one. So if an old save arrives late (slow Wi-Fi), it can never overwrite a newer answer. See `attempts/routes.ts`, the `PUT /answers` route.

### "Saved" means really saved
The top bar says **All answers saved** only after the server has confirmed every answer. Until then, unsent answers wait in the browser (also in `localStorage`, so a refresh doesn't lose them) and are retried. If the internet drops, the bar says **Offline** and the exam keeps working. See `web/src/pages/exam/engine.tsx`.

### The moment time runs out
Once a second, the backend closes every exam whose time is up (`attempts/finalize.js`). A save that arrives at that same moment could cause trouble, so the two use a database **lock**: a save holds the attempt "for share", closing needs it "for update", so one always waits for the other. The result is always clear: either the answer was saved before the end and counts, or the student is told it was too late. The tests check this (`server/test/exam-flow.test.ts`).

A small grace period (`SAVE_GRACE_SECONDS`, 3 seconds) lets answers that were already on their way arrive.

### Opening the exam on a second device
Each time the exam opens, a "device number" goes up. Saves carry it. If a student opens the exam on a second laptop, the first one gets "This exam is open somewhere else" with a button to take over. A dead laptop is therefore never a problem: sign in on another one and carry on.

### Double clicks are harmless
- Pressing **Start** twice: the database allows only one attempt per student per exam, so you get the same one back.
- Pressing **Submit code** twice: each click carries an ID made in the browser, and the same ID is stored once.

### Transactions
Some changes must happen together or not at all. Importing 50 questions, for example: if row 37 is wrong, nothing is added. A **transaction** guarantees this.

### Passwords and sessions
Passwords are stored as bcrypt hashes, never as text. Signing in creates a random token in a cookie that JavaScript cannot read (`HttpOnly`). The database keeps only a fingerprint (hash) of the token, so a stolen database copy cannot be used to sign in.

### Protection against forged requests
Every change must be sent as JSON, and from our own website. Another website cannot do that without the browser asking us for permission first, which we never give.

### Rate limits are per account, not per network
All 300 students may share one campus internet address. Limiting by address would lock them all out (the old app had this problem). So limits count each signed-in account separately.

### Scoring
- **Single choice:** full marks if right, minus the negative marks if wrong, 0 if blank.
- **Multiple select:** full marks only for exactly the right set. With partial marks on, picking only right options earns a share (2 of 3 right = 2/3); any wrong pick counts as wrong.
- **Coding:** marks × (weight of tests passed ÷ total weight). The **best** submission counts (decision D2). Code written but never submitted is submitted when time ends (D4).

Ties in the ranking go to more coding problems fully solved, then to whoever finished in less time.

### Running students' code safely
Student code could try to delete files, read the hidden tests, or attack the network. So:
1. It runs on a **separate server**, which holds nothing valuable (no database, no passwords except the judge token).
2. On that server it runs inside **isolate**, the sandbox used at the International Olympiad in Informatics. Each program gets no network, its own empty file system, and limits on CPU time, wall time, memory, number of processes and output size.
3. There is deliberately no "run without the sandbox" mode.

After three tests time out, the remaining tests count as failed without running (decision D5), so one endless loop cannot block the queue.

## The database

11 tables. Definitions are in `server/src/db/schema.ts`; the SQL that creates them is in `server/drizzle/`.

| Table | One row is | Worth knowing |
|---|---|---|
| `users` | A person | Role is ADMIN or PARTICIPANT |
| `sessions` | A signed-in browser | Delete it to sign that browser out |
| `assessments` | An exam | Opening and closing time, duration, settings |
| `registrations` | A student allowed into an exam | Cannot register twice |
| `questions` | A question in one exam | Single choice, multiple select or coding |
| `options` | A choice | `is_correct` never leaves the server during an exam |
| `test_cases` | Input and expected output | Only samples are shown to students |
| `attempts` | One student taking one exam | Holds `ends_at`, the student's question order, and the score |
| `answers` | The latest answer to one question | Holds the version number |
| `submissions` | Code sent to the judge | Also works as the judge's queue |
| `admin_log` | Something an admin did | Shown on the Activity log page |

"Upcoming", "live" and "ended" are not stored; they are worked out from the times, so they can never be wrong.

**Changing a table:** edit `server/src/db/schema.ts`, run `npm run db:generate --workspace server` to create a migration file, check it, then run `npm run db:migrate --workspace server`.

## The website

```
web/src/
├── pages/Auth.tsx         sign in and registration
├── pages/Dashboard.tsx    the student's home page
├── pages/exam/Lobby.tsx   instructions and waiting room
├── pages/exam/engine.tsx  saving answers and keeping time (the heart of the exam)
├── pages/exam/Exam.tsx    the exam screen with the answer sheet
├── pages/exam/Coding.tsx  the code editor screen
├── pages/Result.tsx       a student's result and the leaderboard
├── pages/admin/…          the admin pages
├── components/ui.tsx      buttons, fields and other shared pieces
└── lib/api.ts             how the website talks to the backend
```

Colours and fonts are in `web/src/index.css`. The look is based on an OMR answer sheet, so students already know how it works.

## What was left out on purpose

Email (an admin resets passwords instead), a shared question bank (copy an exam instead), a live leaderboard during exams (it would reveal right answers), pause, and proctoring beyond an optional tab-switch counter. Each can be added later if a real need appears.
