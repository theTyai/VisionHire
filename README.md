# Vision Club online assessments

A website for Vision Club's online exams: multiple-choice quizzes and coding rounds for up to about 300 students at once.

- **Students** sign in, join an exam with a code, check their camera and browser, take the exam, and see their results and certificate.
- **Admins** create exams, add questions (one by one, by CSV or from the question bank), add students, watch the live room, send announcements, add time, review integrity reports, and publish results.

What an exam can include:

| Feature | Where to read more |
|---|---|
| Single choice, multiple select, number, short text and coding questions (C, C++, Java, Python, JavaScript) | [how-it-works.md](docs/how-it-works.md#scoring) |
| Timed sections (for example Aptitude 20 min, then Coding 60 min) and a random set of questions per student | [how-it-works.md](docs/how-it-works.md#sections-and-random-questions) |
| Anti-cheat: tab switches, copy/paste, fullscreen, devtools, second screen, webcam face checks, screen sharing, auto-submit | [proctoring.md](docs/proctoring.md) |
| Plagiarism check for code and for matching wrong answers | [proctoring.md](docs/proctoring.md#plagiarism-check) |
| Question bank, analytics, announcements, "Report a problem", certificates, practice mode | [how-it-works.md](docs/how-it-works.md#extras-for-a-complete-oa-platform) |
| Lock an exam to the college network or give it a password | [how-it-works.md](docs/how-it-works.md#who-can-start-an-exam) |

The design and the reasons behind it are explained in plain language in [docs/how-it-works.md](docs/how-it-works.md). Start there if you are new to the project.

## What is in this folder

| Folder | What it is | Language |
|---|---|---|
| `server/` | The backend: all the rules, the database, the timer | JavaScript (Node.js), Express, PostgreSQL |
| `web/` | The website people see | JavaScript, React |
| `judge/` | A separate program that runs students' code safely, on its own server | JavaScript (Node.js), isolate |
| `deploy/` | Files for the real servers: Nginx, systemd, backups | |
| `loadtest/` | A script that pretends to be 300 students | k6 |
| `docs/` | Explanations and guides | |

## Run it on your computer

You need **Node.js 22 or newer** and **PostgreSQL 16** installed.

```bash
# 1. Install everything (once)
npm install

# 2. Create the database (once)
createdb vision_club

# 3. Settings: copy the example and fill it in (once)
cp server/.env.example server/.env
#    Edit server/.env: set DATABASE_URL and a long random JUDGE_TOKEN.

# 4. Create the tables, and some demo data to play with
npm run db:migrate --workspace server
npm run db:seed --workspace server

# 5. Start the backend and the website (two terminals)
npm run dev --workspace server
npm run dev --workspace web
```

Open http://localhost:5173 and sign in:

| Who | Email | Password |
|---|---|---|
| Admin | admin@visionclub.local | password123 |
| Student | student1@visionclub.local … student5@visionclub.local | password123 |

Three demo exams are already live:

| Join code | What it shows |
|---|---|
| `DEMO24` | A normal round with MCQs and a coding question, light proctoring |
| `PLACE1` | Strict proctoring, webcam, two timed sections, number and text answers |
| `PRAC01` | Practice mode (check each answer) and a certificate |

Before an exam, students can test their browser and camera at http://localhost:5173/system-check.

On Windows, use PowerShell or Git Bash. `copy server\.env.example server\.env` works instead of `cp`.

**Coding questions** need the judge, which only runs on Linux (it uses the `isolate` sandbox). Without it, runs and submissions wait in the queue; everything else works. See [docs/judge.md](docs/judge.md).

## Checks

```bash
npm test                                   # backend and judge tests
npm run build                              # checks the website builds
```

The backend tests need a separate, empty test database:

```bash
createdb vision_club_test
TEST_DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/vision_club_test npm test --workspace server
```

## Going live

Follow [docs/deploy.md](docs/deploy.md). If you turn on webcam snapshots, back up the `server/uploads` folder too. In short: one Linux server for the website and database, plus a second one for the judge if your exam has coding questions. Do the load test in [docs/load-test.md](docs/load-test.md) before a real event.

## The old app

The previous MongoDB version is kept in git under the tag `v1-mern`. To look at it: `git checkout v1-mern`.
