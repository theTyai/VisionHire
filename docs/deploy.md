# Going live

## What you need

| Server | For | Minimum | On exam day |
|---|---|---|---|
| **Website and database** | Always | 2 CPUs, 4 GB memory, 40 GB disk | 4 CPUs, 8 GB |
| **Judge** | Only for coding exams | 4 CPUs, 8 GB, 30 GB | 8 dedicated CPUs |

Both on Ubuntu 24.04. You also need a domain name (for HTTPS).

## 1. The website and database server

```bash
# Software
sudo apt update
sudo apt install -y nginx postgresql certbot python3-certbot-nginx
# Install Node.js 20 or newer from https://nodejs.org (or NodeSource)

# A user for the app, and the database
sudo adduser --system --group visionclub
sudo -u postgres createuser visionclub
sudo -u postgres createdb -O visionclub vision_club

# The code
sudo mkdir -p /opt/vision-club && sudo chown $USER /opt/vision-club
git clone <your repository> /opt/vision-club
cd /opt/vision-club
git checkout rebuild        # or main, once merged
npm install
npm run build --workspace server
npm run build --workspace web

# Settings
cp server/.env.example server/.env
nano server/.env
```

In `server/.env` set:
- `NODE_ENV=production`
- `DATABASE_URL=postgres:///vision_club` (connects as the `visionclub` user through the local socket)
- `WEB_ORIGIN=https://your-domain`
- `JUDGE_TOKEN=` a long random string (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
- `ALLOW_SELF_REGISTRATION=false` for important exams (import students by CSV instead; without email, anyone could register under any address)
- `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` for the first admin

```bash
sudo chown -R visionclub /opt/vision-club/server
sudo -u visionclub npm run db:migrate --workspace server
sudo -u visionclub npm run create-admin --workspace server
# Now remove ADMIN_PASSWORD from server/.env

# Backend as a service
sudo cp deploy/vision-club.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now vision-club

# Nginx and HTTPS
sudo cp deploy/nginx-vision-club.conf /etc/nginx/sites-available/vision-club
sudo nano /etc/nginx/sites-available/vision-club      # put your domain in
sudo ln -s /etc/nginx/sites-available/vision-club /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d your-domain
```

Open the site and sign in as the admin.

**Firewall:** allow only ports 22, 80 and 443. PostgreSQL stays private to the server.

## 2. The judge server

See [judge.md](judge.md). Its `API_URL` is `https://your-domain`.

## 3. Backups

`deploy/backup.sh` makes a compressed copy of the database and keeps 14 days.

```bash
sudo cp deploy/backup.sh /usr/local/bin/vision-club-backup
sudo -u postgres crontab -e
```

Add:

```
# Every night at 2:00
0 2 * * * DB_NAME=vision_club /usr/local/bin/vision-club-backup
# Every 5 minutes on exam day (switch on the day before, off after)
*/5 * * * * DB_NAME=vision_club /usr/local/bin/vision-club-backup
```

**Copy backups off the server** too (for example with `rclone` to cloud storage). Then, in the worst case, a destroyed server loses only the last 5 minutes.

Practise a restore once:

```bash
createdb vision_club_restore_test
pg_restore --no-owner -d vision_club_restore_test /var/backups/vision-club/<file>.dump
```

## 4. Updating

```bash
cd /opt/vision-club
git pull
npm install
npm run build --workspace server && npm run build --workspace web
sudo -u visionclub npm run db:migrate --workspace server
sudo systemctl restart vision-club
```

Never update during an exam. A restart takes a second or two; students see "Offline" briefly and nothing is lost, but there is no reason to risk it.

## Exam-day checklist

- [ ] Load test done on these servers ([load-test.md](load-test.md))
- [ ] Rehearsal with 20 to 30 real students
- [ ] Judge shows **Connected**, and the four test submissions gave the right verdicts
- [ ] 5-minute backups switched on
- [ ] Waiting room opens 30 minutes early, so sign-ins are spread out
- [ ] Closing time is 10 to 15 minutes after start + duration, for late starters
- [ ] Venue Wi-Fi tested with many devices; it is as likely to cause trouble as the server
- [ ] An admin watches the Live room and knows how to **Add time**
