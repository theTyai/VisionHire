# Vision Club online assessments

A website for Vision Club's online exams: multiple-choice quizzes and coding rounds for up to about 300 students at once.

- **Students** sign in, join an exam with a code, wait in the waiting room, take the exam, and see their results.
- **Admins** create exams, add questions (one by one or by CSV), add students, watch the live room, add time, and publish results.

The design and the reasons behind it are explained in plain language in [docs/how-it-works.md](docs/how-it-works.md). Start there if you are new to the project.

## What is in this folder

| Folder | What it is | Language |
|---|---|---|
| `server/` | The backend: all the rules, the database, the timer | TypeScript, Express, PostgreSQL |
| `web/` | The website people see | TypeScript, React |
| `judge/` | A separate program that runs students' code safely, on its own server | TypeScript, isolate |
| `deploy/` | Files for the real servers: Nginx, systemd, backups | |
| `loadtest/` | A script that pretends to be 300 students | k6 |
| `docs/` | Explanations and guides | |

## Run it on your computer

You need **Node.js 20 or newer** and **PostgreSQL 16** installed.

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

The demo exam is already live, with join code `DEMO24`.

On Windows, use PowerShell or Git Bash. `copy server\.env.example server\.env` works instead of `cp`.

**Coding questions** need the judge, which only runs on Linux (it uses the `isolate` sandbox). Without it, runs and submissions wait in the queue; everything else works. See [docs/judge.md](docs/judge.md).

## Checks

```bash
npm test                                   # backend and judge tests
npm run typecheck                          # TypeScript checks for all three parts
```

The backend tests need a separate, empty test database:

```bash
createdb vision_club_test
TEST_DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/vision_club_test npm test --workspace server
```

## Going live

Follow [docs/deploy.md](docs/deploy.md). In short: one Linux server for the website and database, plus a second one for the judge if your exam has coding questions. Do the load test in [docs/load-test.md](docs/load-test.md) before a real event.

## The old app

The previous MongoDB version is kept in git under the tag `v1-mern`. To look at it: `git checkout v1-mern`.
