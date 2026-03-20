# The judge

The judge is a small program (`judge/`) that runs students' code. It asks the backend for work, runs the code inside the **isolate** sandbox, and reports the verdict. It never touches the database.

It needs **Linux**, because isolate uses Linux kernel features. Use Ubuntu 24.04 on its own server (decision D8). For MCQ-only exams you do not need it at all.

## Set up a judge server

```bash
# 1. Compilers and runtimes students can use
sudo apt update
sudo apt install -y gcc g++ python3 openjdk-21-jdk-headless

# 2. isolate, built from source (see https://github.com/ioi/isolate)
sudo apt install -y build-essential pkg-config libcap-dev libseccomp-dev libsystemd-dev git
git clone https://github.com/ioi/isolate.git
cd isolate
make isolate isolate-cg-keeper
sudo make install
sudo systemctl enable --now isolate.service   # prepares the control groups isolate needs
isolate-check-environment                       # fix anything it reports, then run it again
cd ..
```

isolate is also available as an apt package for recent Ubuntu versions; the isolate README explains how.

```bash
# 3. Node.js 20 or newer, then the judge itself
#    (copy the project to /opt/vision-club first)
cd /opt/vision-club
npm install
npm run build --workspace judge
cp judge/.env.example judge/.env
#    Edit judge/.env: API_URL = your site, JUDGE_TOKEN = the same value as in server/.env,
#    JUDGE_WORKERS = number of CPUs minus 2.

# 4. Run it as a service
sudo cp deploy/vision-judge.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now vision-judge
journalctl -u vision-judge -f     # watch it work
```

The admin Overview page shows **Judge: Connected** once it is running.

## Check it before the exam

1. Create a small practice exam with a coding question.
2. Submit a correct solution in each language, a wrong one, one that never ends (`while(1);`), and one that uses too much memory.
3. Check that each gets the right verdict: Accepted, Wrong answer, Time limit exceeded, Memory limit exceeded.

## Time limits

Java, Python and JavaScript are slower, so they get more time than the limit set on the question:

| Language | Time allowed |
|---|---|
| C, C++ | the question's limit |
| Java | 2 × limit + 1 second |
| Python | 3 × limit |
| JavaScript (Node.js) | 2 × limit + 0.2 seconds |

JavaScript uses the `node` that is already installed on the judge server (the judge itself runs on Node.js). If it lives somewhere other than `/usr/bin/node`, set `NODE_BIN` in `judge/.env`.

"Run with my input" sends one test with no expected output. The judge runs it in the same sandbox and only reports what the program printed.

Change these in `judge/src/languages.ts`.

## How busy will it be?

Roughly 3 seconds per C++ submission. If all 300 students submit at once:

| Judge server | Programs at once | Queue clears in |
|---|---|---|
| 4 CPUs | 3 | about 5 minutes |
| 8 CPUs | 6 | about 2.5 minutes |

Students keep working while they wait, and everything submitted in time counts, even if it is judged after the exam ends. Rent a bigger judge just for exam day if you need it. Choose **dedicated** CPUs, or time limits become unfair.

## If something goes wrong

- **Judge stops mid-way:** its submissions are handed out again after 3 minutes, up to 3 tries.
- **A test case was wrong:** fix it in the question editor, then press **Re-run the judge** on the Results tab.
