# Load test: pretending to be 300 students

Do this on a **copy** of your real servers before the first big exam. Never during a real exam.

The script `loadtest/exam.js` makes 300 virtual students sign in over one minute, start the exam, save an answer every 2 seconds for 10 minutes, and submit. It uses [k6](https://k6.io).

```bash
# On the website server: create 300 test accounts and a test exam
cd /opt/vision-club
sudo -u visionclub npm run loadtest:seed --workspace server

# On another machine (your laptop is fine), with k6 installed:
k6 run -e BASE=https://your-domain loadtest/exam.js

# Afterwards, remove the test accounts and exam
sudo -u visionclub npm run loadtest:clean --workspace server
```

Options: `-e STUDENTS=300` and `-e MINUTES=10`.

## Reading the result

k6 prints a summary. The test passes if all three lines have a green tick:

| Line | Means | Goal |
|---|---|---|
| `save_failed` | Share of answer saves that failed | below 0.1% |
| `save_ms p(95)` | 95% of saves were at least this fast | below 300 ms |
| `http_req_failed` | Share of all requests that failed | below 1% |

While it runs, watch the server with `htop` and the admin Live room.

If it fails, look at `journalctl -u vision-club` for errors, and check CPU and memory. The usual fix is a bigger server for exam day.

## What this does not test

Code submissions (test the judge separately, see [judge.md](judge.md)) and the venue Wi-Fi. A rehearsal with 20 to 30 real students on the real Wi-Fi covers both.
