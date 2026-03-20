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

## Plain JavaScript

All three parts are plain, modern JavaScript (ES modules, `import`/`export`), so there is no build step for the backend or the judge: `node src/server.js` runs it directly. Every piece of data that comes in from a browser or the judge is checked at runtime with **Zod** (look for `z.object(...)` near each route), which is what really keeps bad data out. The website is built by Vite, which understands `.jsx` (HTML-like tags inside JavaScript) out of the box.

## Where to find things in the backend

```
server/src/
├── auth/          sign in, sign out, sessions, passwords
├── assessments/   what students see: list, join by code, start
├── attempts/      the exam itself: open, autosave, submit, auto-submit, scoring
├── submissions/   the judge's door: hand out code, receive verdicts
├── results/       ranking, leaderboard, CSV export, rescoring
├── admin/         exams and questions, sections, people, live room, extend time,
│                  question bank, analytics, announcements and problem reports, integrity reports
├── proctoring/    anti-cheat rules, integrity events, webcam snapshots
├── plagiarism/    finds students whose code or wrong answers look alike
├── access/        allowed networks (IP ranges) for an exam
├── questions/     question checks and CSV import
├── db/            table definitions, migrations, demo data
├── lib/           small helpers: errors, rate limits, admin log, optional email
├── app.js         puts all the routes together
└── server.js      starts everything
```

Each folder has a `routes.js` (what URLs exist) and, where needed, a file with the logic. Every file starts with a comment saying what it is for.

## The important decisions

### The server keeps time, not the laptop
When a student presses Start, the server writes down when their exam ends (`attempts.ends_at`). The countdown in the browser is only a display. Changing the laptop's clock does nothing, because the server checks its own clock on every save.

### Every answer has a version number
Each change in the browser gets a number that only goes up. The server keeps an answer only if its number is higher than the stored one. So if an old save arrives late (slow Wi-Fi), it can never overwrite a newer answer. See `attempts/routes.js`, the `PUT /answers` route.

### "Saved" means really saved
The top bar says **All answers saved** only after the server has confirmed every answer. Until then, unsent answers wait in the browser (also in `localStorage`, so a refresh doesn't lose them) and are retried. If the internet drops, the bar says **Offline** and the exam keeps working. See `web/src/pages/exam/engine.jsx`.

### The moment time runs out
Once a second, the backend closes every exam whose time is up (`attempts/finalize.js`). A save that arrives at that same moment could cause trouble, so the two use a database **lock**: a save holds the attempt "for share", closing needs it "for update", so one always waits for the other. The result is always clear: either the answer was saved before the end and counts, or the student is told it was too late. The tests check this (`server/test/exam-flow.test.js`).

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
- **Number answer:** right if it is within the tolerance the admin set (answer 3.5 with tolerance 0.1 accepts 3.4 to 3.6). "3.50" and "3.5" are the same.
- **Short text:** right if it matches one of the accepted answers, ignoring capitals, extra spaces and a final full stop.
- **Coding:** marks × (weight of tests passed ÷ total weight). The **best** submission counts (decision D2). Code written but never submitted is submitted when time ends (D4).

Ties in the ranking go to more coding problems fully solved, then to whoever finished in less time.

### Running students' code safely
Student code could try to delete files, read the hidden tests, or attack the network. So:
1. It runs on a **separate server**, which holds nothing valuable (no database, no passwords except the judge token).
2. On that server it runs inside **isolate**, the sandbox used at the International Olympiad in Informatics. Each program gets no network, its own empty file system, and limits on CPU time, wall time, memory, number of processes and output size.
3. There is deliberately no "run without the sandbox" mode.

After three tests time out, the remaining tests count as failed without running (decision D5), so one endless loop cannot block the queue.

### Sections and random questions
An exam can be split into **sections**, each with its own timer (Aptitude 20 minutes, then Coding 60). Students do them in order. When a section's time ends, or the student presses "Next section", it closes for good: the server refuses any answer to a closed section, so going back is impossible even with tricks in the browser.

Each section (or the whole exam) can also **pick questions at random**: "2 easy, 2 medium, 1 hard out of the 20 I wrote". Every student gets a different set of the same difficulty mix, so copying from a neighbour stops working. The pick is made once, when the student presses Start, and stored in their attempt.

### Anti-cheat, in one paragraph
The browser watches for things like leaving the tab, pasting, leaving fullscreen or a second face on the camera, and reports them to the server. **The server counts them and decides** what happens (a warning, or submitting the exam), so a student cannot switch the counter off in their browser. The admin sees a colour (green, amber, red) per student and a full timeline. Nothing is decided automatically against a student except what the admin set as a rule. All the details are in [proctoring.md](proctoring.md).

### Who can start an exam
- **Allowed networks:** a list of IP addresses or ranges, like `10.1.2.0/24` for a college lab. Students elsewhere see a clear message and cannot start. Empty means anywhere.
- **Exam password:** a word the invigilator reads out on the day. It is stored hashed (like account passwords), and Start is rate limited so it cannot be guessed by trying many.

### Extras for a complete OA platform
- **Question bank** (admin menu): questions kept outside any exam. "Save all to bank" on an exam copies its questions in; "Add from bank" copies them into another exam. The exam always gets its own copy, so editing the bank never changes an exam that already ran.
- **Analytics** (exam tab): score spread, and for each question how many got it right, skipped it, which options were picked, and the average time spent. A question almost nobody got right often has a wrong answer key.
- **Announcements and "Report a problem":** the admin types an announcement in the live room and every student sees it as a banner within about 15 seconds. Students can report a broken question; the admin replies from the live room. This rides on the check-in the exam screen already does every 15 seconds, so no WebSockets were needed.
- **Certificates:** turn on in settings with a minimum score and/or "only the top N". Once results are published, students who qualify can open a printable certificate (Print → Save as PDF).
- **Practice mode:** students can press "Check answer" and see their result as soon as they finish. For mock tests only.
- **Coding extras:** JavaScript, "Run with my input" (try your own test), and a dark editor with bigger fonts. The choice is remembered on that computer.
- **Email (optional):** with `SMTP_URL` set, admins can email students their sign-in details when adding or importing them. Without it, nothing changes.

## The database

19 tables. Definitions are in `server/src/db/schema.js`; the SQL that creates them is in `server/drizzle/`.

| Table | One row is | Worth knowing |
|---|---|---|
| `users` | A person | Role is ADMIN or PARTICIPANT |
| `sessions` | A signed-in browser | Delete it to sign that browser out |
| `assessments` | An exam | Opening and closing time, duration, settings |
| `registrations` | A student allowed into an exam | Cannot register twice |
| `questions` | A question in one exam | Single, multiple, number, short text or coding |
| `options` | A choice | `is_correct` never leaves the server during an exam |
| `test_cases` | Input and expected output | Only samples are shown to students |
| `attempts` | One student taking one exam | Holds `ends_at`, the student's question order, and the score |
| `answers` | The latest answer to one question | Holds the version number |
| `submissions` | Code sent to the judge | Also works as the judge's queue |
| `sections` | A timed part of an exam | Has its own duration and random pick |
| `integrity_events` | Something suspicious the exam noticed | Tab switch, paste, no face… with the time |
| `snapshots` | A webcam photo or screenshot | The image is a file in `UPLOAD_DIR`; deleted after 30 days |
| `similarity_pairs` | Two students whose answers look alike | Filled by the plagiarism check |
| `bank_questions` | A reusable question | Stored as the same JSON an admin sends to create one |
| `announcements` | A notice to everyone in an exam | Shown as a banner |
| `issues` | A problem a student reported | With the admin's reply |
| `admin_log` | Something an admin did | Shown on the Activity log page |

"Upcoming", "live" and "ended" are not stored; they are worked out from the times, so they can never be wrong.

**Changing a table:** edit `server/src/db/schema.js`, run `npm run db:generate --workspace server` to create a migration file, check it, then run `npm run db:migrate --workspace server`.

## The website

```
web/src/
├── pages/Auth.jsx         sign in and registration
├── pages/Dashboard.jsx    the student's home page
├── pages/exam/Lobby.jsx   instructions and waiting room
├── pages/exam/engine.jsx  saving answers and keeping time (the heart of the exam)
├── pages/exam/Exam.jsx    the exam screen with the answer sheet
├── pages/exam/Coding.jsx  the code editor screen
├── pages/exam/proctor.jsx the anti-cheat watcher (reports events, webcam, fullscreen)
├── pages/Result.jsx       a student's result and the leaderboard
├── pages/Certificate.jsx  the printable certificate
├── pages/SystemCheck.jsx  browser and camera test before the exam
├── pages/admin/…          the admin pages (Bank.jsx, ExamAnalytics.jsx, IntegrityReport.jsx…)
├── components/ui.jsx      buttons, fields and other shared pieces
└── lib/api.js             how the website talks to the backend
```

Colours and fonts are in `web/src/index.css`. The look is based on an OMR answer sheet, so students already know how it works.

## What was left out on purpose

A live leaderboard during exams (it would reveal right answers), pausing an exam, AI video analysis on the server (face checks run in the student's browser instead, so no video is uploaded), and live video calls with invigilators. Each can be added later if a real need appears.
