# Vision Club Online Assessment: the simplified plan

**Status: for your review. No existing code has been deleted or changed.**

This replaces the earlier, heavier design, which is kept in `docs/archive/` for reference.

## The short version

- **One backend program**, one database, one website. No Redis, no microservices, no separate workers.
- **One small separate program that runs students' code**, on its own server, for safety.
- **11 database tables** instead of 31.
- **Seven phases.** MCQ exams work after phase 4, coding after phase 5.

I tested the core idea with a throwaway prototype (section 5). One backend program and PostgreSQL handled 300 simulated students without losing a confirmed answer.

---

## 1. Simplified architecture

```mermaid
flowchart TB
  B["Student or admin browser"] -->|HTTPS| N["Nginx"]
  subgraph S1["Server 1: the website"]
    N -->|"pages"| F["React website files"]
    N -->|"/api"| E["Express backend"]
    E --> P[("PostgreSQL")]
  end
  subgraph S2["Server 2: the judge"]
    J["Judge program"] --> X["Locked box that runs the code"]
  end
  J -->|"asks for code, returns verdicts"| E
  P -->|"backup copies"| K[("Storage elsewhere")]
```

| Part | Its job |
|---|---|
| **Nginx** | The front door. Handles HTTPS, sends out the website files, passes `/api` requests to the backend |
| **React website** | Everything people see |
| **Express backend** | All the rules: who you are, what time it is, what is saved, what you scored |
| **PostgreSQL** | The permanent memory. If it is not here, it did not happen |
| **Judge** | Compiles and runs student code, then reports back. It has no database password |

### What was removed, and what you give up

| Removed | Replaced by | What you lose |
|---|---|---|
| Redis and BullMQ | A `submissions` table that also acts as the queue | Nothing noticeable at 300 users |
| WebSockets | The browser asks for news every few seconds | Updates arrive a few seconds later, not instantly |
| Background worker process | A check inside the backend, once a second | Nothing at this size |
| NestJS | Express with one folder per feature | Some built-in structure; we keep it by habit |
| Two sign-in tokens (JWT and refresh) | One secure cookie | Nothing for a website |
| Prometheus and Grafana | A live page in the admin dashboard, plus log files | Long-term graphs |

### Backend folders

```text
backend/src/
├── auth/           sign in, sign out, who are you
├── assessments/    create, schedule, register
├── questions/      questions, options, test cases, bulk upload
├── attempts/       start, timer, autosave, submit
├── submissions/    code queue, verdicts, the judge's door
├── results/        marks, ranks, CSV export
├── admin/          students, live monitor, extend time
├── db/             tables and connection
└── server.ts       starts everything
```

---

## 2. How the important parts work

### The timer
The server writes down when your exam ends (`ends_at`). The countdown in the browser is only a display. Changing your laptop's clock does nothing, because the server checks its own clock on every save.

### Autosave
1. You pick an option. The browser shows **Saving**.
2. The server stores it in PostgreSQL, then replies.
3. Only then does the browser show **Saved**.
4. If the internet drops, the browser shows **Offline**, keeps your answer, and tries again.

Each save has a number: 1, 2, 3 and so on. If save 2 arrives late, after save 3, the server ignores it. Old answers can never replace new ones.

### Automatic submission
Once a second, the backend asks: "Which running exams are past their end time?" and closes them. If the backend restarts, the next check catches any it missed. No timer can be lost, because the end time is in the database.

### The tricky moment: saving exactly as time runs out
Imagine your answer arrives while the server is closing your exam. A **lock** makes one wait for the other, so the result is always clear: either the answer was saved and counts, or you were told it was too late. My earlier test without the lock let 30 to 59 late answers in on every run; with it, none.

### Double clicks
- **Start twice:** the database allows one attempt per student per exam, so you get the same one back.
- **Submit code twice:** each click carries an ID. The same ID is stored once.

### Refreshing, or a dead laptop
Sign in again and the same exam opens, with your answers, code and remaining time. If it is opened on a second device, that one takes over.

### Running code safely
Student code could try to delete files or copy the hidden tests. So it runs on a separate server, in a locked box with no internet, limited time and limited memory. If it breaks out anyway, the database is not there to steal.

### Transactions
Some changes must happen together or not at all. Starting an exam, for example, creates your attempt and your question order. A **transaction** makes sure we never end up with half of that.

### Indexes
An index is like the index of a book: the database finds your answers without reading everyone's. We add them only for lookups we do often.

### Rate limiting
This stops someone sending thousands of requests. Limits are **per account**, not per network, because all 300 students may share the campus internet address. The old app would have blocked them.

---

## 3. Technology

| Tool | What it is | Why this one |
|---|---|---|
| **React + TypeScript** | Builds the website; TypeScript catches mistakes early | You know React, and it was your choice |
| **Vite** | Runs and builds the website | Fast; replaces the outdated Create React App |
| **Tailwind + shadcn/ui** | Styling and ready-made accessible components | A polished look without designing every button |
| **TanStack Query** | Fetches server data and keeps it fresh | Handles loading, errors and "check again every few seconds" |
| **Monaco** | The VS Code editor, in the browser | Students already know it |
| **Node.js + Express** | The backend | Simple, and you already use it |
| **PostgreSQL** | The database | Locks, transactions and rules that protect answers |
| **Drizzle** | Lets TypeScript talk to the database | Reads like SQL, so you learn SQL too |
| **Zod** | Checks incoming data | One short description per request |
| **isolate** | The locked box for code | Built for programming contests |
| **k6** | Pretends to be 300 students | For the load test |

---

## 4. Simplified database

Full file: [schema.sql](schema.sql). It loads cleanly in PostgreSQL 16.

```mermaid
erDiagram
  users ||--o{ sessions : "signed in"
  users ||--o{ registrations : joins
  assessments ||--o{ registrations : "has students"
  assessments ||--o{ questions : contains
  questions ||--o{ options : "choices"
  questions ||--o{ test_cases : "if coding"
  users ||--o{ attempts : takes
  assessments ||--o{ attempts : "taken as"
  attempts ||--o{ answers : "latest answers"
  attempts ||--o{ submissions : "code sent"
  users ||--o{ admin_log : "admin actions"
```

| Table | One row is | Worth knowing |
|---|---|---|
| `users` | A person | Role is ADMIN or PARTICIPANT |
| `sessions` | A signed-in browser | Delete it to sign that browser out |
| `assessments` | An exam | Start, end, duration, settings |
| `registrations` | A student allowed into an exam | Cannot register twice |
| `questions` | A question in one exam | MCQ, multiple-select or coding. True/False is an MCQ with two options |
| `options` | A choice | `is_correct` never leaves the server during an exam |
| `test_cases` | Input and expected output | Only samples are shown |
| `attempts` | One student taking one exam | Holds `ends_at`, question order and score |
| `answers` | The latest answer to one question | Holds the save number |
| `submissions` | Code sent to the judge | Doubles as the queue |
| `admin_log` | Something an admin did | Useful in disputes |

"Upcoming", "live" and "ended" are not stored. They are worked out from the times, so they can never be wrong.

**The trade-off:** questions belong to one exam, so there is no shared question bank. You can copy an exam with its questions. A bank can be added later.

---

## 5. Can it handle 300 students?

I tested a small prototype: one Express process and PostgreSQL, on a 2-CPU machine that was also simulating the students.

| What happened | Slowest 5% took | Failed |
|---|---|---|
| 300 exam starts within 5 seconds | 9 ms or more | 0 |
| Everyone saving every 2 seconds, for 1 minute (about 9,000 saves) | 7 ms or more | 0 |
| 300 code submissions at once, each clicked twice | 0.5 s | 0; exactly 300 stored |
| 300 sign-ins in the same instant | 2.8 s | 0 |
| Time ran out for all 300 while everyone was still saving | All closed within 1 second | 0 of 6,767 confirmed answers lost |

**What this does not prove:** there was no real network, HTTPS, website or judge, and it ran for minutes, not 90. The full load test is phase 6, before any real event.

Sign-in is slow only when everyone clicks in the same second, because checking passwords is deliberately heavy work. Opening the waiting room 30 minutes early solves it.

### If coding submissions pile up

This is the one real bottleneck. I estimate 3 seconds per typical C++ submission.

| Judge server | Programs at once | 300 submissions at once take |
|---|---|---|
| 4 CPUs | 3 | about 5 minutes |
| 8 CPUs | 6 | about 2.5 minutes |

**The simplest fix is a bigger judge server for that one day.** No code changes. Students can keep working while they wait, and everything submitted in time counts, even if it is judged after the exam. Two small rules also help: one submission per student at a time, and stop after three time-outs.

---

## 6. Essential and optional features

| Area | Version 1 | Later, if you need it |
|---|---|---|
| **Accounts** | Register, sign in, admin resets passwords, add students by CSV | Email verification, "forgot password" email, evaluator role |
| **Exam** | Dashboard, instructions, waiting room, timer, navigation, mark for review, autosave, auto-submit | Sections, several attempts |
| **Questions** | MCQ, multiple-select, coding, images, shuffling, negative marks | Numerical, short text, question bank |
| **Coding** | C, C++, Java, Python; run samples, submit, verdicts, partial marks | More languages |
| **Admin** | Create, schedule, start, copy an exam; bulk upload; live monitor; submissions; **extend time** | Pause button, detailed analytics |
| **Results** | Scores, leaderboard, publish, CSV export, re-run the judge | Live leaderboard, certificates |
| **Integrity** | Optional tab-switch counter, shown to admins only | Stronger proctoring |
| **Recruitment** | Not included | Application form and shortlist, as in VisionHire |

I added two small things you did not list. **Extend time** is your safety net if the power or Wi-Fi fails. **Re-run the judge** fixes scores if a test case turns out to be wrong.

---

## 7. Servers

| | Minimum | Recommended on exam day |
|---|---|---|
| **Website and database** | 2 CPUs, 4 GB memory, 40 GB disk | 4 CPUs, 8 GB |
| **Judge** (coding exams only) | 4 CPUs, 8 GB, 30 GB disk | 8 CPUs, 8 GB |

- **MCQ-only exam:** one server is enough.
- Use Ubuntu 24.04. Choose dedicated CPUs for the judge, or time limits will be unfair.
- Rent or enlarge the judge only for exam days.
- You also need a domain name for HTTPS.
- **Backups:** a full copy every night, plus one every 5 minutes during an exam, stored off the server. Worst case, a destroyed server loses the last 5 minutes.

Check the venue's Wi-Fi too. It is as likely to cause trouble as the server.

---

## 8. The nine decisions

You do not need to study these. My recommendations work together, and **D2, D3 and D4 are the only ones that affect students' marks or time.**

| | Recommendation | Compared with the first plan |
|---|---|---|
| D1 | `isolate` to run code safely | Same, simpler connection |
| D2 | Best submission counts | Same |
| D3 | Late starters get full time, until the exam closes | Same |
| D4 | Unsubmitted code is submitted when time ends | Same |
| D5 | Stop after three time-outs | Same |
| D6 | Drizzle | Same |
| D7 | No email in version 1 | **Simpler** |
| D8 | Two servers for coding exams, one for MCQ | **Smaller** |
| D9 | Leaderboard appears after the exam | **Simpler** |

### D1. How do we run student code?
- **What it does:** puts each program in a locked box called `isolate`.
- **Why:** we are letting strangers run programs on our machine.
- **Essential?** Yes, for coding questions. MCQ exams do not need it.
- **Simpler alternative:** Judge0, a ready-made service. It looks simpler, but brings its own database, Redis and Docker, and needs an older Linux setting.
- **Recommendation:** `isolate` with a small judge program of our own.

### D2. Which code submission counts?
- **What it does:** if a student submits five times, picks the one that scores.
- **Why:** the rule must be known before the exam.
- **Essential?** We need a rule; either works.
- **Simpler alternative:** "last one counts" is just as simple, but punishes trying an improvement.
- **Recommendation:** best one counts.

### D3. What if someone starts late?
- **What it does:** a student who starts 10 minutes late still gets 90 minutes, unless the exam closes first.
- **Why:** the server needs a definite end time for each student.
- **Essential?** Yes.
- **Simpler alternative:** everyone ends together. You get that by setting the closing time to start plus 90 minutes.
- **Recommendation:** as described. Closing 10 to 15 minutes after start plus 90 is kind to late starters.

### D4. What about code that was written but not submitted?
- **What it does:** submits it automatically when time ends.
- **Why:** someone always forgets in the last minute.
- **Essential?** No, but it prevents the saddest complaints.
- **Simpler alternative:** it scores zero.
- **Recommendation:** submit it. As the best submission counts, it can never lower a score.

### D5. When should the judge give up on a slow program?
- **What it does:** after three tests run out of time, the rest count as failed.
- **Why:** one endless loop across 15 tests would block the queue for 30 seconds.
- **Essential?** No, but it keeps waiting times short.
- **Simpler alternative:** always run every test, with longer queues.
- **Recommendation:** stop after three. Put small tests first, so partial marks are earned before the slow ones.

### D6. How does our code talk to the database?
- **What it does:** Drizzle turns TypeScript into SQL and catches spelling mistakes.
- **Why:** hand-written SQL everywhere is easy to get wrong.
- **Essential?** Something like it is.
- **Simpler alternative:** Prisma is friendlier at first, but our most important query, autosave, would need raw SQL anyway.
- **Recommendation:** Drizzle.

### D7. Do we send email?
- **What it does:** would allow "forgot password" and email verification.
- **Why:** convenient, and proves someone owns their address.
- **Essential?** No.
- **Simpler alternative:** an admin resets passwords, and imports students by CSV with generated ones.
- **Recommendation:** no email in version 1. For exams that matter, import the students yourself rather than using open registration, because without email anyone can register under any address.

### D8. How many servers?
- **What it does:** keeps student code away from the database.
- **Why:** if code escapes the box, it lands on a machine with nothing valuable.
- **Essential?** Yes for coding exams, no for MCQ.
- **Simpler alternative:** one server for both. It works, but a busy judge slows the site and an escape could expose everyone's data.
- **Recommendation:** two for coding exams, one for MCQ.

### D9. When do students see the leaderboard?
- **What it does:** shows ranks after you press Publish.
- **Why:** if scores moved live, students could change an MCQ answer and watch whether it was right.
- **Essential?** No.
- **Simpler alternative:** this is the simplest.
- **Recommendation:** after the exam. Admins see live progress. A live board for coding-only contests can come later.

---

## 9. Roadmap

Every phase follows the same steps: I explain it, build it, test it, show you how to run it, and walk you through the important files. We move on when you say it works.

| Phase | You will have | You will learn |
|---|---|---|
| **1. Foundation** | A running site with the Vision Club design, sign-in and roles | How browser, backend and database talk; how passwords and sessions work |
| **2. Creating exams** | Admin pages for exams, questions, bulk upload and students | Table design, checking input, transactions |
| **3. Taking an exam** | Waiting room, exam screen, timer, autosave, auto-submit (MCQ) | Locks, retries, server time |
| **4. Results and live monitor** | Scoring, leaderboard, CSV, live view, extend time. **MCQ exams are ready to try** | Queries, indexes, ranking |
| **5. Coding questions** | Editor, judge, verdicts, partial marks | Queues, sandboxes |
| **6. Testing** | The 300-student load test with a report; attempts to break it | Finding bottlenecks |
| **7. Going live** | Servers, HTTPS, backups, a rehearsal with real students | Deployment, recovery |

**Design comes first.** Phase 1 begins with mock-ups of the sign-in page, dashboard and exam screen for you to comment on, before any of the real pages are built.

For an MCQ-only event you can skip phase 5 and go straight to 6 and 7.

---

## 10. The four missing files

**They are safe, and nothing was lost.** They are missing only from your folder.

| File | In your folder | In the last commit | On GitHub (`main`) |
|---|---|---|---|
| `docker-compose.yml` | Missing | Yes | Yes |
| `docker-compose.dev.yml` | Missing | Yes | Yes |
| `nginx/nginx.conf` | Missing | Yes | Yes |
| `nginx/proxy_params.conf` | Missing | Yes | Yes |

Git marks them ` D`: deleted from the folder, not staged and not committed.

**What the evidence shows (19 December, Nepal time):**

| Time | Event |
|---|---|
| 18:47 | You cloned the repository. All four files were there |
| After that | I read all four while reviewing the code |
| 19:04 | VS Code wrote a setting into the repository, so it was open |
| About 19:08 | I noticed they were gone |
| 19:10 | Another program fetched from GitHub, probably VS Code |

- **Git did not remove them.** Its index file had not changed since the clone, and the only entry in its history was the clone.
- **My commands did not remove them.** They only read those files, and file deletion was never switched on for this folder.
- **Most likely** they were deleted by hand in VS Code or File Explorer, perhaps by accident. I cannot prove who or what did it. Check the Windows Recycle Bin: a deletion from either usually lands there.

**To bring them back**, run this in the folder. It affects only these files:

```bash
git restore docker-compose.yml docker-compose.dev.yml nginx
```

**My recommendation is to restore them.** The new app will not use them, but the old app stays complete until you approve replacing it.

### What I did in git

- Added the tag **`v1-mern`** on the old app's last commit. To look at it later: `git checkout v1-mern`.
- Created the branch **`rebuild`** and made it current.
- `main` is unchanged and still matches GitHub. Nothing was pushed or committed.

### What I will ask before changing

1. Restoring the four files.
2. Removing the old `backend` and `frontend` folders on `rebuild`, at the start of the Phase 1 build, after you have seen the mock-ups.
