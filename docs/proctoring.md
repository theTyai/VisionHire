# Anti-cheat (proctoring), in plain language

This page explains what the exam watches for, what happens when a rule is broken, and how admins review it afterwards.

## The one rule behind everything

**The browser reports; the server decides.**

A student controls their own browser. They could, in theory, switch off any check that runs there. So the exam screen only *reports* what it notices ("left the tab at 10:42:13", "pasted 340 characters") and the **server** keeps the count and applies the exam's rules. Changing the counter in the browser does nothing, because the browser does not hold it.

What the browser *cannot* hide is silence: if a student blocks the reports, the exam stops checking in, and the live room shows them as offline.

## Presets

Admins pick a preset on the exam's Settings page, then change any single setting if they want (that makes it "Custom").

| Setting | Off | Practice | Strict |
|---|---|---|---|
| Record events (tab switches, pastes, shortcuts) | | ✓ | ✓ |
| Require fullscreen | | | ✓ |
| Block copy and paste from outside the exam | | | ✓ |
| Block right click | | | ✓ |
| One screen only (Chrome and Edge can tell) | | | ✓ |
| Auto-submit after tab switches | | | 3 |
| Auto-submit after seconds away (in total) | | | 60 |
| Auto-submit after fullscreen exits | | | 5 |
| Webcam snapshots and face checks | | | ✓ |
| Screen sharing | | | |

"Off" is right for casual quizzes. "Practice" only records, so you can see behaviour without punishing anyone. "Strict" is for placement-style tests.

The settings live in `server/src/proctoring/rules.js`. The exam screen part is `web/src/pages/exam/proctor.jsx`.

## What is noticed

| Event | How it is noticed | Weight |
|---|---|---|
| Left the window | The page becomes hidden or loses focus (tab switch, other app, minimise). The time away is measured. | 3 |
| Left fullscreen | The browser's fullscreen change event. The questions are covered until the student goes back. | 2 |
| Copy / paste | Clipboard events. A paste records its length and the first 200 characters, so admins can see what came in. | 1 / 3 |
| Paste blocked | A paste from outside, when blocking is on | 2 |
| Large insert | The code grew by 200+ characters at once without a paste we saw (for example typed by a tool) | 3 |
| Right click, F12, Ctrl+Shift+I, Ctrl+P | Key and mouse events | 1 |
| Devtools open | A guess from the window size. It can be wrong, so it only adds a little. | 1 |
| Second screen | Chrome and Edge report an extended display | 2 |
| No face / two faces | Face detection on webcam snapshots, run **in the student's browser** (MediaPipe) | 2 / 3 |
| Camera off, screen share stopped | The video track ended | 3 |
| IP changed, opened on another device | Noticed by the server itself, never accepted from the browser | 2 |

The weights add up to an **integrity score**. It is only a hint for admins: green below 5, amber from 5, red from 15 (or if the exam was auto-submitted or the student disqualified). **The score never changes marks.**

## Warnings and auto-submit

With "Show warnings" on, the student sees a banner each time something is recorded, for example "Warning 1 of 3: you left the exam window. At 3 your exam is submitted automatically." This is fair: nobody is surprised by an auto-submit.

When a limit is reached (say the 3rd tab switch), the server submits the exam with the reason `VIOLATIONS`. The student sees why. Everything they answered so far is kept and marked normally. An admin can **reopen** the attempt from the live room if it was a mistake (for example a fire alarm).

## Webcam, faces and screen sharing

- **Webcam snapshots** are small JPEG photos taken at random moments (about every 45 seconds). They are saved as files in `UPLOAD_DIR` on the server, not in the database, and the server checks each one really is a JPEG.
- **Face checks** count faces in the browser before uploading, so no video stream ever leaves the student's laptop. Only the snapshot and the count are sent.
- **Screen sharing** asks the student to share their whole screen; a screenshot is taken about once a minute. It is off in every preset because it is heavy and only works on laptops.
- Photos are **deleted automatically** `SNAPSHOT_KEEP_DAYS` (default 30) days after the exam closes. Only admins can see them.

Students can test their camera before the exam on the public `/system-check` page.

## Reviewing afterwards

- **Live room:** a coloured badge per student and a "Flagged" filter. Admins can send one student a message, add time, submit or reopen.
- **Integrity report** (click "Report" next to a student): counts, every event on a timeline with the question it happened on, the webcam strip, any similar-code matches, and buttons to **disqualify** (with a note) or clear. Disqualified students drop to the bottom of the ranking and leave the leaderboard. It can be printed.
- **Results CSV** includes the integrity columns.

## Plagiarism check

On the Results tab, "Run the check" in the plagiarism panel compares every pair of students:

- **Code:** the code is turned into tokens with names and numbers replaced (so renaming variables does not hide copying), cut into overlapping 5-token pieces, and fingerprinted with *winnowing*, the method used by the well-known MOSS tool. Similarity = shared fingerprints ÷ the smaller program's fingerprints. Code that more than half the students share (like the starter template) is ignored. Pairs at 60% or more are listed, and admins can open both programs side by side.
- **Choice answers:** two students with at least 4 identical *wrong* answers and 80% overlap are listed. Matching right answers prove nothing; matching wrong ones are unusual.

A match is a reason to look, not proof. Decide only after reading the code.

## Privacy and fairness

- Tell students in advance what is recorded. The exam's lobby lists the active rules automatically, and they must tick "I agree" before starting.
- Keep the photo folder private and backed up with the database. Delete exams' data when the club no longer needs it.
- Devtools detection and face detection can be wrong. They add small weights for that reason, and never submit an exam on their own.
