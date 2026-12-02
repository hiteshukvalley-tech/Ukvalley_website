# AI interviews: setup, data models, HR API, testing and deployment

The AI interview module runs the first interview round for every job application:
it schedules the interview, sends the invitation and reminders (email, WhatsApp,
Google Calendar), runs a spoken, job-specific interview in the candidate's browser
with Claude as the interviewer, records it, scores it against the job's rubric,
and gives HR one place to review, compare and decide.

AI scores are recommendations only. HR makes every hiring decision and can
override the AI with a reason, and every action is kept in an audit trail.

- Admin panel: **Admin → AI interviews** (dashboard, schedule, candidate details, compare, notifications, settings).
- Candidate portal: `/interview/<token>` (the link in the invitation).
- HR REST API: `/admin/api/ai-interviews/…` (below).

## 1. How it fits the existing project

The project is Next.js (App Router) with the native MongoDB driver. The module
follows the same conventions as the rest of the admin: server components and
server actions for the panel, route handlers for the portal and the API, and the
existing admin login.

| Need | Where it lives |
|---|---|
| Who may use it | Admin → Users. Admins always; a team member needs the **AI interviews** section. **Use HR team access** ticks Job openings, Job applications and AI interviews. |
| Trigger | `src/lib/ai-interview/lifecycle.ts` `onApplicationCreated()`, called when the careers form saves an application |
| Fresher / experienced | `classifyExperience()` in `types.ts`; threshold **fresherBelowYears** (settings, default 1 year) |
| Questions and evaluation | `ai.ts` (Claude API through `@anthropic-ai/sdk`; `AI_INTERVIEW_PROVIDER=mock` for tests) |
| Background work | `jobs.ts`: a MongoDB-backed job queue (invites, reminders, calendar, question prep, evaluation, link expiry, recording purge, and the file jobs of `src/lib/file-jobs.ts`: moving files, the disk-folder copy, the 6-hourly automatic file clean-up and disk check, the 10-minute automatic move; up to 4 at once per server, leases renewed while a job runs). The model sync runs on the same timer. It starts with the server (`src/instrumentation.ts`), so no Redis is needed. |
| Recordings | `recordings.ts`: chunked upload, AES-GCM encrypted with the recording key ring (`src/lib/recording-keys.ts`, `src/lib/recording-seal.ts`), saved where Settings → File storage says (`src/lib/blob-store.ts`: MongoDB GridFS, server disk, Amazon S3 or Cloudflare R2) |
| Candidate portal | `src/app/interview/[token]/` |
| Admin pages | `src/app/admin/(panel)/ai-interviews/` |
| HR REST API | `src/app/admin/api/ai-interviews/` |
| Data models | `src/lib/ai-interview/models.ts`, `models-store.ts` |

## 2. Data models (MongoDB collections)

Every interview is linked to its **candidate ID, application ID, job ID,
interview (session) ID and configuration ID**.

| Model | Collection | Key | Notes |
|---|---|---|---|
| Users | `users` | id | existing admin users |
| Jobs | `careers` | slug | existing job openings (`jobId` = slug) |
| Applications | `applications` | id | existing; the interview moves its stage (shortlisted, rejected…) |
| Candidates | `aiCandidates` | `cand_<hash of email>` | one per person across applications |
| InterviewConfigurations | `aiInterviewConfigurations` | `cfg_<hash of settings>` | the exact settings an interview ran with; candidates for the same job share one rubric |
| InterviewSessions | `aiInterviews` | interviewId | **source of truth** for the live interview (status, link, device lock, consent, plan, answers, test, flags) |
| InterviewSchedules | `aiInterviewSchedules` | interviewId | start, link window, time zone, reminders, calendar event |
| InterviewQuestions | `aiInterviewQuestions` | `interviewId:questionId` | spoken questions (section, follow-up of, asked at, scoring intent) and test (MCQ) questions |
| InterviewAnswers | `aiInterviewAnswers` | `interviewId:questionId` | text, speech/typed, start/end, recording offset, per-question AI score and evidence; MCQ choice and correctness |
| InterviewTranscripts | `aiInterviewTranscripts` | interviewId | interviewer and candidate turns with timestamps and recording offsets |
| InterviewRecordings | `aiInterviewRecordingSets` | interviewId | storage, size, segments, consent, deletion date; the encrypted chunks are in `aiInterviewRecordings` and the `aiRecordings` GridFS bucket |
| InterviewEvaluations ("Score") | `aiInterviewEvaluations` | interviewId | overall, per-criterion and per-section scores with evidence, test score, strengths, weaknesses, skill gaps, training, AI and final (HR) recommendation, integrity-flag counts |
| HRInterviewReviews | `aiHrInterviewReviews` | interviewId | comments, decisions, override and reason |
| NotificationTemplates | `aiInterviewSettings` (`_id: "global"`, `templates`) | | edited in Settings |
| NotificationLogs | `aiNotificationLogs` | | type, recipient, sent time, delivery status, failure reason, attempts |
| CalendarIntegrations | `aiIntegrations` (`_id: "google-calendar"`) | | refresh token encrypted |
| InterviewAuditLogs | `aiInterviewAudit` | | append-only |
| (jobs) | `aiInterviewJobs` | | the background queue |

**How the models stay correct.** The live interview needs single-document,
atomic updates (the current question, the device lock, the test deadline), so
it runs on the session document. After every change the session is written out
to the model collections (changes within ¾ s are merged), and the background
worker re-syncs any session whose models are behind once a minute (after a
restart, for example). Each model document carries `sourceUpdatedAt`, so an
older write can never replace a newer one. **Settings → Data models → Rebuild**
rewrites all of them.

Each model collection is created with a MongoDB `$jsonSchema` validator and its
indexes on first use (`ensureModelCollections()`). No migration step is needed:
existing interviews are filled in by the first sync.

## 3. API keys and environment variables

**The easy way: Admin → Site settings → API keys** (admins only). Every key
in the table below except the first three rows can be added, replaced or removed
there, with no restart: Claude, Google Calendar, WhatsApp, S3 and the
recording key. Keys are encrypted (AES-256-GCM, key derived from `AUTH_SECRET`)
before they are stored in the `appIntegrationKeys` collection, shown only as
their last four characters, and every change is logged (who, when, which key,
never the value). Each service has a **Test saved keys** button.

A key saved in the admin is used instead of the same variable in `.env`;
removing it there falls back to `.env`, then to the built-in default. Other
servers pick up a change within 30 seconds. The recording encryption key can
only be set or changed while no recordings are stored; to change the key later,
add one in **Settings → Recording encryption keys** (see section 13). Changing the Google
client ID disconnects the calendar (connect it again). If `AUTH_SECRET`
changes, the saved keys can't be decrypted and must be entered again (the page
says which).

Alternatively, set them as environment variables (`.env.local`, or the host's
settings); see `.env.example`. Settings shows a missing integration as "not set
up", and that channel is skipped. Nothing pretends to work.

`MONGODB_URI`, `MONGODB_DB`, `AUTH_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`,
`SITE_URL`, `API_URL` and `NEXT_PUBLIC_*` must stay in the environment: the site
needs them before it can read the database, or they are fixed at build time.

| Variable | Required | Purpose |
|---|---|---|
| `MONGODB_URI`, `MONGODB_DB` | yes | database (already used by the site) |
| `AUTH_SECRET` | yes | signs sessions and links; also part of the recording and OAuth-token encryption keys |
| `ANTHROPIC_API_KEY` | yes, for real interviews | Claude API: question writing, follow-ups, evaluation |
| `DEEPGRAM_API_KEY`, `DEEPGRAM_MODEL`, `DEEPGRAM_LANGUAGE` | recommended | Deepgram live speech-to-text (`src/lib/ai-interview/speech.ts`): the candidate's browser streams 16 kHz audio to Deepgram with a 60-second token from `POST /interview/<token>/api/speech_token`; the key stays on the server. Model default `nova-3`, language `auto` (from the interview language). Without a key, or if Deepgram fails twice, the browser's own recognition is used (Chrome/Edge). |
| `AI_INTERVIEW_MODEL` | no | default `claude-opus-5-5` |
| `AI_INTERVIEW_PROVIDER` | no | `mock` = fixed questions and scores (local testing, no API key) |
| `INTERVIEW_BASE_URL` | no | host of interview links; default `SITE_URL` |
| `RECORDING_STORAGE` | no | `gridfs` (default) or `s3`; only used until a place is chosen in Settings → File storage |
| `RECORDING_ENCRYPTION_KEY` | recommended | part of the original recording key "env" (changing it makes the recordings sealed with that key unreadable; use the key ring instead) |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_ENDPOINT`, `R2_REGION` | for Cloudflare R2 | a **private** R2 bucket (or any S3-compatible store: endpoint); also as sets in Connected services → Cloudflare R2 |
| `FILES_DIR` | for the server disk | the files folder (default `~/ukvalley-files`). **Render wipes the disk on every deploy and restart** unless a persistent disk is attached and `FILES_DIR` points into it |
| `FILES_ON_THIS_COMPUTER`, `AUTO_MOVE_FILES`, `FILE_SAFETY_CHECK` | no | `allow` lets a developer PC on the shared database write files to its disk; `off` disables the automatic move / the disk files check |
| `S3_RECORDINGS_BUCKET`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | for S3 | a **private** bucket (block all public access) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | for Google Calendar | OAuth web client with the Calendar API enabled |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_API_VERSION` | for WhatsApp | WhatsApp Business Cloud API (Meta) |
| SMTP | for email | the HR mail server in Admin → Site settings (or `SMTP_*` variables) |

### Google Calendar
1. Google Cloud Console → APIs & Services → enable **Google Calendar API**.
2. OAuth consent screen (internal or external), scope `calendar.events`.
3. Credentials → OAuth client ID → *Web application*. Authorised redirect URI:
   `<API_URL>/admin/ai-interviews/settings/google/callback`.
4. Set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, restart, then **Admin → AI interviews → Settings → Connect Google Calendar**.

Events are created when an interview is scheduled, moved on reschedule and
cancelled on cancel; the candidate is a guest, so Google sends them the
invitation. The event ID is stored on the session and the schedule model.
Without Google, the invitation email carries an `.ics` calendar file.

### WhatsApp
1. Meta Business → WhatsApp → API setup: a permanent token and the phone number ID.
2. Create and get approval for the message templates named in Settings (invite, reminder, rescheduled, cancelled, completed, and `ai_interview_update` for a new deadline).
3. Webhook: `<API_URL>/whatsapp/webhook`, verify token = `WHATSAPP_VERIFY_TOKEN`, subscribe to `messages` (delivery receipts).
4. Candidates get WhatsApp only when they ticked the WhatsApp consent on the form.

## 4. HR REST API

Same login as the admin panel (the session cookie). Admins, and team members with
the **AI interviews** section. Writes must come from the panel's own origin.
Responses are `{ "ok": true, "data": … }` or `{ "ok": false, "error": "…" }`.
Signed out: `401`; without the section: `403`. Link tokens, their hashes and the
device key are never returned.

| Method | Path | What it does |
|---|---|---|
| GET | `/admin/api/ai-interviews` | list; `status, position, experienceType, recommendation, minScore, q, from, to, sort=schedule\|score\|created, page, pageSize` |
| POST | `/admin/api/ai-interviews` | `{ applicationId, startsAt?, mode? }`: create (and schedule) an interview |
| GET | `/admin/api/ai-interviews/dashboard` | cards (total, scheduled, pending, completed, cancelled, no-show, average score, recommended), completion rate, charts data, upcoming, recent activity |
| GET | `/admin/api/ai-interviews/compare?position=…` | candidates for one job ranked; `sort=overall\|technical\|communication\|problem_solving\|test\|experience, experienceType, completedOnly=1, minScore`; without `position`: the positions |
| GET | `/admin/api/ai-interviews/notifications` | notification log; `interviewId, channel, status, page` |
| GET | `/admin/api/ai-interviews/calendar` | Google Calendar connection status |
| GET | `/admin/api/ai-interviews/{id}` | the session plus every linked model (`?models=0` for the session only) |
| GET | `/admin/api/ai-interviews/{id}/evaluation` | scores, evidence, AI and final recommendation, integrity flags |
| GET | `/admin/api/ai-interviews/{id}/transcript` | transcript with timestamps |
| GET | `/admin/api/ai-interviews/{id}/questions` | questions and answers with per-question scores |
| GET | `/admin/api/ai-interviews/{id}/recordings` | segments with HR-only playback and download URLs |
| GET | `/admin/api/ai-interviews/{id}/audit` | audit trail |
| PUT | `/admin/api/ai-interviews/{id}/reschedule` | `{ startsAt: "2026-11-24T11:00:00+05:30" }`: new time, new link (old one stops working), calendar and reminders updated, candidate told |
| PUT | `/admin/api/ai-interviews/{id}/cancel` | `{ reason? }`: cancels, tells the candidate, cancels the calendar event |
| PUT | `/admin/api/ai-interviews/{id}/decision` | `{ decision: shortlist\|reject\|next_round\|move_stage\|reassess\|comment, note?, stage? }` and/or `{ override: <recommendation>\|null, reason }` |
| POST | `/admin/api/ai-interviews/{id}/evaluate` | queue an (re-)evaluation |
| POST | `/admin/api/ai-interviews/{id}/reminder` | send a reminder now |
| GET | `/admin/api/ai-interviews/{id}/link` | the candidate's link, to pass on another way (logged as `link_viewed`) |
| POST | `/admin/api/ai-interviews/{id}/resend` | send the invitation again with the current link |
| POST | `/admin/api/ai-interviews/{id}/auto-schedule` | schedule at the next free working time |
| POST | `/admin/api/ai-interviews/{id}/resume` | allow one more resume after the candidate used them up |
| POST | `/admin/api/ai-interviews/{id}/regenerate` | write new questions (only before anything is answered) |
| POST | `/admin/api/ai-interviews/{id}/message` | `{ subject, body }`: HR's own email to the candidate (in the notification log) |
| PUT | `/admin/api/ai-interviews/{id}/extend` | `{ hours: 2|6|24|48|72 }`: keep the link open longer; reopens a missed or expired interview |
| POST | `/admin/api/ai-interviews/bulk` | `{ ids: [≤100], action, reason? }`: `remind`, `resend_invite`, `auto_schedule`, `extend_24h`, `evaluate`, `shortlist`, `reject` or `cancel` on many at once; answers `{ done, skipped: [{ id, name, reason }] }` |

The list also takes `queue=awaiting_decision|accommodation|evaluation_failed|unfinished|missed|unscheduled` (the dashboard's *Needs attention* lists).

Recording playback: `GET /admin/ai-interviews/{id}/recording/{segment}` (add
`?download=1` to download; downloads are logged in the audit trail). It answers
byte ranges (`Range: bytes=…` → `206`), so the player can seek, and only the
chunks a range needs are decrypted. CSV export: `GET /admin/ai-interviews/export`
with the Schedule list's filters, or `?ids=a,b,c` (logged as `exported_csv`).

### HR tools in the admin

- **Needs attention** (dashboard): interviews waiting for HR (awaiting a decision, accommodation requests, failed evaluations, unfinished, missed, not scheduled), each opening the Schedule list filtered to it.
- **Schedule → select → action**: the bulk actions above, and *Export CSV* (these filters or the selected rows).
- **Quick actions** (an interview's page): copy the candidate's link, send the invitation again, next free time, allow one more resume, new questions, email the candidate, keep the link open longer.
- **Play from here**: each answer in the transcript jumps the recording to where it starts.
- **Must-ask questions** (Settings, and per job): asked word for word, in place of AI questions in their section (`behavioral: …`; no section = job-specific). Marked “HR's question” in the transcript.
- **Candidate picks a time** (Settings: *Candidate may pick a new time*, default once): before starting, or after missing it, the interview page offers working-hour times at least two hours away; choosing one issues a new link (emailed, and the page opens it). Only a time the page offered is accepted.
- **No-show follow-up**: when the link closes unused and the candidate may still pick a time, they get the *Missed interview: pick a new time* email (email only; template in Settings).
- **Evaluation history**: *Evaluate again* keeps the earlier results (last 5) under *Earlier evaluations*, with the change in score. Only one evaluation is queued or running at a time.
- **Failed background jobs** (Notifications page): question writing, evaluations, calendar updates and link closing that stopped after their retries, with *Run again*.

### Rules worth knowing (checked by `scripts/qa/16-ai-interviews.mjs`)

- *Auto-schedule* (one or bulk) only applies to interviews that are unscheduled, missed or expired: a scheduled candidate's link is never replaced by it.
- An open accommodation request must be answered (written interview or keep video) before the interview can get a new time. Answering it after the link closed marks the interview missed/unfinished, ready for a new time.
- *Evaluate* never closes an interview the candidate is taking right now.
- A test that was part of the interview but never taken counts as 0 (noted under *Things to keep in mind*).
- Compare shows each applicant once: their latest evaluated attempt.
- The candidate portal: a reload with nothing new answered never uses up a resume; the interview completes by itself with the last answer (or the test), and a reload with everything answered completes it at once; an interview already under way keeps a grace period past the link's close time (its length + the test + 30 minutes); if the page is closed with everything answered, the interview is completed and evaluated when the link closes. Typed answers and test choices are kept in the browser across reloads, and the test's automatic submit retries while offline. Consent must cover the current mode (switching written → video asks again).
- Deleting a recording stops further uploads for that interview.

How the spec's proposed routes map to these: `/api/interviews/*` and
`/api/hr/interviews/*` → `/admin/api/ai-interviews/*`; `/api/calendar/connect` →
the OAuth flow in Settings; `/api/calendar/events/*` → done by
reschedule/cancel (events are never edited on their own, so they can't
drift from the interview); `/api/notifications/send` → `…/{id}/reminder`
(other notifications are sent by the lifecycle itself); `/api/applications` →
the existing careers form (`POST /careers/apply`). The candidate's own calls
(`start`, `answer`, `test_start`, `test_submit`, `finish`, `recording`, `flag`…)
are `POST /interview/<token>/api/<action>`, authorised by the link token and the
browser it was started in.

## 5. Security and privacy

- Links: random 256-bit tokens; only a hash is stored for lookups (plus an encrypted copy for reminders). Valid from `earlyJoinMinutes` before the start until `joinWindowHours` after it; a reschedule issues a new link and revokes the old one.
- Once started, an interview is bound to that browser (httpOnly cookie); HR can release it.
- Reloading or reopening the page mid-interview pauses it (status *interrupted*) and the candidate continues where they stopped. Starts are counted strictly, as on GrowthValley: a break of more than 15 minutes since the last activity (`INTERRUPTION_MS`; answers, test clicks, recording uploads and the page's keep-alive while visible count as activity) uses one of the **Starts allowed** (`maxStarts`, `starts.ts`; the first start counts), also when nothing new was answered. Quick reloads and short drops are free. This is checked on *Start / Continue* and on every room request (`checkResume` in `portal.ts`: `state`, `answer`, `test_start`, `test_choice`, `test_submit`). With no start left those requests (and `start`, `segment`) are refused with 429 and GrowthValley's text "You have used every start allowed…", the page shows *Interview paused*, and HR is emailed once. An interview can't be rescheduled while it is running (a new time means a new link).
- Recordings are deleted after the retention period however the interview ends: completed, cancelled, expired or missed. A reschedule clears the deletion date while the interview continues.
- Consent (audio, video, transcription, AI analysis, storage) is required before anything is recorded, and is stored with time, IP and browser. Candidates who can't use a camera or microphone can ask for an alternative (written interview) and are never rejected for it.
- Recordings are encrypted per chunk, never public, played only through the admin, and deleted after the retention period (Settings), or on request.
- Google OAuth refresh tokens are encrypted at rest. API keys exist only on the server.
- The evaluation is told to use job-related evidence only, never appearance, voice, accent, age, gender or other protected characteristics, and technical problems (camera/mic lost, offline, resumed) are passed as context so they never count against the answers.
- Integrity flags (tab switch, leaving the window, paste, more than one face or no face where the browser supports face detection, connection lost) are warnings for HR only: never sent to the AI and never an automatic rejection.
- Rate limits on the portal API and the careers form; same-origin checks on every write.

## 6. Testing

```bash
npm test     # unit tests: scoring, weights, scheduling, time zones, templates, calendar file, data models
npm run lint
npx tsc --noEmit
```

`scripts/qa/17-api-keys.mjs` checks the API keys page: validation, encrypted
storage, masking, replace and remove, history, the recording-key lock, and that
a value saved there is used at once (run it before 16 without
`AI_INTERVIEW_PROVIDER` set: 17 switches test mode on from the admin).

End to end (real browser, fake camera/microphone, mock AI, throwaway local
database, fake SMTP; its collections are emptied at the end, QA_DROP=1 drops the database):

```bash
mongod --dbpath <empty folder> --port 27099
npm run build      # or NEXT_DIST_DIR=.next-build npx next build --webpack
NEXT_DIST_DIR=.next-build MONGODB_URI=mongodb://127.0.0.1:27099 MONGODB_DB=ukvalley_ai_qa \
  AI_INTERVIEW_PROVIDER=mock SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_SECURITY=none \
  SMTP_USER=qa@example.com SMTP_PASS=qa MAIL_FROM=qa@example.com npx next start -p 3100
node scripts/qa/16-ai-interviews.mjs
```

`scripts/qa/18-hr-panel-demo.mjs` (same server setup) is the A-to-Z demo: a
candidate applies, HR moves the interview to now, the candidate takes it in
Chrome (a reload mid-answer keeps the draft and uses no resume; a reload on the
last screen goes straight to Submit), HR opens every HR page on desktop and
phone width (no errors, nothing cut off), comments, shortlists and exports, and
an HR team member can open the HR sections and nothing else. It saves a
screenshot of every screen to `QA_SHOTS` (default `./qa-shots`).

Settings for the test server: `QA_ALLOW_LOCAL_SMTP=1` lets the suites' fake
mail server on 127.0.0.1 be saved in the admin (refused otherwise, as a private
address); for a server *without* email (suite 14), set the `SMTP_*` variables to
a single space so `.env.local`'s real mail server isn't picked up. Run the
suites with `QA_MONGODB_URI=mongodb://127.0.0.1:27099`, so their own database
checks use the same local throwaway database as the server, never the
`.env.local` cluster.

It applies through the careers form, checks the invitation, reschedules through
the API, takes the whole interview in Chrome (consent, device check, questions,
timed test, submit), waits for the evaluation, checks every model collection and
its validator, plays the recording as HR, records a decision and an override,
and checks access control (signed out, cross-site).

Manual checklist with real services: connect Google Calendar and confirm the
event appears, moves on reschedule and disappears on cancel; send a WhatsApp
template to a test number; take one interview with `ANTHROPIC_API_KEY` set and
read the evaluation; deny camera permission and confirm the portal explains how
to allow it.

## 7. Deployment

1. On the host (Render: Environment) set the database, `AUTH_SECRET` and the owner login. Then add the service keys in **Admin → Site settings → API keys** (or as environment variables): at minimum the Anthropic API key, plus a recording encryption key before the first interview. Set the HR mail server in Site settings.
2. Deploy as usual (`npm run build`, `npm start`). The job worker starts with the server; run **one** instance, or several: jobs are claimed with a lease, so they never run twice.
3. MongoDB: no migration. Collections, validators and indexes are created on first use. The database user needs `createCollection`, `createIndex` and (for validator updates) `collMod`. Atlas "readWrite" plus "dbAdmin" on the database covers this.
4. Recordings are about 3 MB per minute (≈ 60–90 MB for a 25-minute interview at 350 kbit/s video + 48 kbit/s audio). In MongoDB that fills an Atlas tier quickly: for more than a handful of interviews choose Amazon S3 or Cloudflare R2 (Settings → File storage, and the Recordings keys in Site settings → API keys; private bucket, server-side encryption on) and keep the retention period short.
5. Register the Google redirect URI and the WhatsApp webhook on the production address (section 3).
6. In **Admin → AI interviews → Settings**: switch AI interviews on, set duration, question count, weights, passing score, templates and reminders, and per-job settings where a role needs its own.
7. Give HR staff a team-member account with **Use HR team access** (Admin → Users).

## 8. GrowthValley parity additions (Nov 2026)

- **Interview templates** (`/admin/ai-interviews/templates`, collection `aiInterviewTemplates`): named sets of the interview settings (duration, questions, follow-ups, section and evaluation weights, question plans, must-ask questions, test, language). Three built-in presets (Fresher – technical, Experienced – technical, Sales / non-technical) are created when missing and are read-only (*Save a copy*). *Apply to jobs* writes the template into each chosen job's own settings (its on/off switch stays); *Save a job's settings as a template*. Code: `interview-templates.ts` (pure), `interview-templates-store.ts`.
- **PDF report**: `GET /admin/ai-interviews/<id>/report.pdf`, or several from Schedule → select → *Download report (PDF)* (`/admin/ai-interviews/export/pdf?ids=…`, up to 30). Built without a dependency (`pdf.ts`, `report-pdf.ts`; built-in Helvetica, so non-Latin letters print as "?"). Downloads are in the audit trail.
- **Share with a hiring manager** (interview page): a read-only link valid 24 h – 30 days, optionally with the recording, shown once (only its hash is stored in `shares`), revocable, views counted and logged. Public page `/interview/shared/<token>` (+ `/report.pdf`, `/recording/<n>`), no email, phone, resume, notes or HR decision; 60 requests per IP in 15 minutes. Code: `sharing.ts`, `sharing-view.ts`.
- **Ask AI about this candidate** (interview page): answers only from the transcript, test and evaluation, citing questions (Q1…); 30 an hour per user; last 50 kept (`askLog`). Code: `ask.ts`, `askAboutInterview()` in `ai.ts`.
- **Delete my note**: HR can delete their own comments.
- **Settings**: *Practice question first* (portal, nothing saved), *Face check* on/off, *Hard time limit* + grace minutes (the interview ends with what was answered; "Ended by the time limit"), *Daily digest email to HR* at an hour (India time; `digest.ts`, run by the job worker once a day, claimed atomically), *Automation*: shortlist at or above a score, "Needs review" below one (once per interview, never rejects).
- **Claude key fallback**: `ask()` in `ai.ts` and `hr-ai.ts` retry once with each further saved key on an invalid key, rate limit or 402 (`src/lib/claude-fallback.ts`, keys from `claudeKeyCandidates()`).

## 9. Candidate room: GrowthValley parity (30 Nov 2026)

The candidate side now works like GrowthValley's portal (`src/app/interview/[token]/`: `portal.tsx` steps, `room.tsx` interview room and test, `use-speech.ts`, `voice-bus.ts`, `use-recorder.ts`, `use-fair-play.ts`, `use-face-check.ts`, `client-api.ts`).

- **Steps**: Welcome (language, length, deadline, "You need", sections) → Consent (per item; `face_check` when the face check is on) → Device check (saved on the server with `device_check`; `start` refuses a video interview without a passed check) → Ready (rules + "I have read the rules…", practice question in the interview language, full screen). A reload mid-interview with the camera still allowed shows "Welcome back".
- **Start** no longer waits for the AI: the page shows *Preparing your interview…* and polls `state`; the questions are written in the background (`preparePlanInBackground`), retried after 30 s on failure, and HR is emailed once (`plan.hrEmailedAt`).
- **Questions**: greeting and closing come with the plan (`greeting`, `closing`); the AI's own order is kept and HR's must-ask questions stay inside the question count; the test has exactly 4 options per question. Prompts carry the interview language: `language` = a BCP-47 tag or `hinglish` (`languageOf()`: en | hi | hinglish).
- **Answers**: the candidate presses *Start speaking* (no auto-listen); Deepgram or the browser's recognition (8 silent restarts at most). Skip asks for confirmation. The page sends `source` (speech | typed | mixed) and `spoken`; the server keeps `spoken`/`typedShare` and adds an `answer_rewritten` flag by GrowthValley's rules (`answer-check.ts`).
- **Follow-ups** (`rules.ts`): at most one per main question, at most half the main questions (and never more than *maxFollowUps*), only within 85% of the duration, answers of 3+ characters. While the AI decides, `followUpPendingAt` is set and a reload waits ("Preparing the next question…").
- **AI voice**: with a Deepgram key the questions are spoken by Deepgram Aura (`GET /interview/<token>/voice/<n>`, `synthesize()` in `speech.ts`) and mixed into the recording; otherwise, or on failure, the browser's voice (`ai_voice_browser` flag). Env: `DEEPGRAM_VOICE_MODEL` (default `aura-2-thalia-en`, `off` = browser voice), `DEEPGRAM_VOICE_MODEL_HI` (none = browser voice for Hindi). Controls: Hear again, Mute / Turn voice on (muted by default in a written interview), Speak slower / Normal speed.
- **Completion**: automatic after the last answer or the test (`completeIfDone`); `finish` stays as a fallback. The page then shows *Saving your interview…* (recording upload), *Your interview answers are saved* after 3 minutes without progress, and *Interview completed* with the AI's closing words. Recording chunks are accepted for 6 hours after completion.
- **Test**: each click is saved (`test_choice`, newest click wins, retried); submit retries; 60 s grace; the countdown follows the server clock (`serverNow`). The job worker closes tests left open (deadline + 60 s) and completes the interview (`runRoomChecks`).
- **Hard time limit**: counted from the first question asked; the pill turns amber at 5 minutes and red at 1 minute, a non-empty draft is submitted at 30 s / 5 s, and the interview ends at 0:00 even with no answers (also by the job worker).
- **Fair play** (warnings for HR only): copy / cut / right-click / drop blocked (`copy`, `paste`), paste blocked, `text_inserted` (40+ characters at once), `second_screen`, full-screen banner, `tab_hidden` (with its duration) and `focus_lost` (3 s or more), camera / microphone lost (pause card; turning it back on starts a new recording part via `segment`), `reconnected`, the MediaPipe face check (`no_face`, `multiple_faces`, `looking_away`, `reading_pattern`, `face_check_off`; files in `public/interview/face/`, copied from @mediapipe/tasks-vision 0.10.x). At most 300 flags; flags up to 2 minutes after completion are kept.
- **Integrity rating** (`integrity.ts`, `integrityOf(flags)`): clean / minor / serious from points per warning (long absences count double). Shown on the interview page next to the session notes. With *serious* the automation never shortlists (it marks *Needs review* instead).
- **Automation**: the auto-shortlist now records the decision *Next round* (so the Round 2 booking link can go out); the application moves to Shortlisted only from New / Under review. Every decision that moves the application also updates an open Round 2 booking (`syncFromApplication`).
- **Withdraw consent** (`withdraw`, any time, also after the interview): the interview is cancelled (`withdrawnAt`), its recording, answers, test, warnings, AI report and shared links are deleted, and HR is emailed. *I can use a camera and microphone after all* takes back an accommodation request (`accommodation_cancel`); a request needs 5+ characters.
- **Shared report**: Print button, score per question, "Not enough answers to score", the test card, warnings counted per kind, "None noted.", views, and the page title with the candidate's name.

## 10. HR workflow second pass (30 Nov 2026)

- **Company time zone** (Settings → `timeZone`, default Asia/Kolkata) replaces hard-coded India time for: "Days to complete" deadlines (11:59 pm in that zone), automatic working-hour slots, HR's "Change the deadline" day, datetime-local times typed in the panel, the audit trail, Excel/CSV/PDF exports, the `{{interviewDateIst}}` placeholder ("Our time") and the daily digest hour. Helpers in `types.ts`: `companyZone`, `endOfDayAfter(from, days, tz)`, `endOfZoneDay`, `parseZoneLocal`, `nextWorkingSlot({ …, timeZone })`, `zoneDay`, `zoneHour`. Round 2 keeps its own time zone setting; manual interviews stay in India time (as GrowthValley).
- **Deadline reminders** (GrowthValley's `reminders.hoursBefore`): an interview sent with "Days to complete" gets a reminder `reminderHoursBeforeDeadline` hours before the deadline (default `[24, 1]`, whole hours 1–168), only if the invitation came at least max(1.25 × h, h + 2) hours before the deadline, and only while it isn't started. They move with "Change the deadline". Scheduled interviews keep their start-time reminders (`reminders`).
- **Continue your interview** (GrowthValley's `continue` email, template *Continue your interview* in Message templates; WhatsApp uses the reminder template): sent once (`continueSentAt`) to a candidate who started and has been inactive for `inactiveMinutes` (default 30, 15–1440) while the link is open; with no starts left it is not sent and the audit trail says so. Switch: `continueReminder` (default on). Checked by the job worker about once a minute (`runContinueReminders` in `lifecycle.ts`).
- **Fixed question set**: when a job has an approved fixed set, the planner doesn't ask the AI for questions (only greeting, closing and the test).
- **Link opened**: HR views use `linkOpenedAt` (set by the interview page on first open), else the earliest of consent, device check, accommodation request or start.
- Templates and job overrides may also carry `selfExtendDays`, `reminderHoursBeforeDeadline`, `continueReminder` and `inactiveMinutes`.

## 11. Candidate portal: strict starts and "I need more time" (30 Nov 2026)

- **Strict start counting** (GrowthValley's `startSession` / `checkResume`): `resumeCounts()` in `rules.ts` no longer needs an answer since the last start; a break of more than 15 minutes is a new start for an interrupted interview (*Continue*) and for a running one (the next room request). `startsLeft()` in `lifecycle.ts` (the *Continue your interview* reminder) is now simply "a start left". The audit trail uses GrowthValley's notes: "Attempt 1 of N", "Back after M minutes away · attempt X of N", "Candidate opened the interview again".
- **Starts allowed**: the room reads `startsAllowedOf()` / `startsUsedOf()` / `outOfStarts()` from `starts.ts` (re-exported by `rules.ts`; `startsLeftOf` = `startsRemaining`).
- **No starts left**: the room answers 429 with `startsUsed: true` and the new state; `client-api.ts` never retries it and tells the portal (`onStartsUsed`), which shows *Interview paused*. Opening the page in that state also emails HR once (`alertNoStartsLeft`).
- **I need more time** (GrowthValley's `extendInfo` / `extendSelf`): allowed once, before the deadline, for any open interview (scheduled, in progress, interrupted, waiting for an accommodation) and any deadline type (days to complete or a booked slot). Refusals use GrowthValley's texts, and for a closed interview its `CLOSED_TEXT` per status (`closedText()` in `rules.ts`). As on GrowthValley the button is offered on the Welcome and Ready screens before the first start.
- Ukvalley extras kept: the booked-slot option with its too-early page and *Pick another time*, and the one-browser lock.

## 12. HR side: GrowthValley parity (30 Nov 2026)

- **Starts allowed** (Settings → General, `maxStarts`, 1–3, default 2; GrowthValley's `maxAttempts`) replaces *Resumes after interruption*. It counts the first start; coming back after more than 15 minutes away uses a start, quick reloads are free, and a new deadline gives fresh starts (`changeDeadline` resets `resumes` and `resumeAlertAt`). Saved settings are migrated on read (`migrateStarts`: `maxResumes + 1`, kept within 1–3), and `maxResumes` is still written as `maxStarts - 1`. Interviews created earlier keep what they were promised (`startsAllowedOf(config)`). Helpers in `starts.ts`: `startsAllowedOf`, `startsUsedOf`, `startsRemaining`, `openingUsesStart`, `outOfStarts`, `startsText`, `freshStarts`. HR's *Allow one more start* (a Ukvalley extra) stays.
- **Fixed question set: one shared test.** The first interview of a job with an approved fixed set writes the multiple-choice test; every later one with the same set version (its approval time), language and test size reuses it (`sharedFixedTest` in `lifecycle.ts`, `reusableTest` in `fixed-test.ts`), and the AI writes only the greeting and closing. Each interview stores `plan.fixedSet`, `plan.mcqReused`, `plan.language`, `plan.generatedAt`, and `plan.difficulty` / `plan.difficultyReason` (after the salary rule). The interview page shows the difficulty under *Settings used*, a *Questions* row for a fixed set ("Same multiple-choice test as other candidates of this job") and a *Fixed set* badge on those questions.
- **Play from here** jumps by the time the question was asked (`seekFor` / `partStarts` in `hr-detail.ts`, GrowthValley's `seekTo`).
- **Written interview requests**: *Allow text-only interview* (emails the candidate) or *Arrange another way myself* (keeps video, sends nothing: HR contacts the candidate). Allowing a written interview is refused once the link has closed, with GrowthValley's message.
- **Deadline changes** update the calendar: the Google Calendar event (or the email's `.ics`, same UID, higher sequence) carries the new deadline, and the deadline email also goes out on WhatsApp with the approved template `ai_interview_update`.
- **Message templates**: a message of 10 to 3000 characters (GrowthValley).
- **Scoring retries**: a scoring run the system started (the interview ended) is tried up to 3 times; the page then says "It is tried again automatically in a few minutes." (`evaluation.trigger` / `evaluation.retry`). HR's *Score again* runs once.
- **List on phones**: one card per interview below the `md` breakpoint, and *Rows per page* (10, 25, 50, 100; `?per=`, kept when a filter changes; also on *Awaiting decision*).
- **Starts allowed per job and in templates**: the job settings and the interview template editor have *Starts allowed* too (`maxStarts`, with `maxResumes` kept in step); applying a template sets it on the job.
- **Interview page on phones**: below `xl` the two columns become one list in GrowthValley's order (`order-N` classes; the columns use `display: contents`): request card, at a glance, schedule, candidate, recording, AI score, quick actions, things to check, HR review, Ask AI, sharing, team notes, transcript, test, notifications, history. From `xl` it is the two-column layout.
- **Resume read**: `plan.resumeUsed` is stored when the questions are written; the page says "Prepared by AI for this candidate (from the job and their resume)" or "(from the job and the application)"; interviews prepared before have the neutral wording.

## 13. File storage, backups, clean-up and recording keys (30 Nov 2026)

All in **Settings** (`/admin/account`, the page both the admin panel and the HR panel open), as on
GrowthValley:

- **File storage** (`storage-section.tsx`, `src/lib/storage-usage.ts`): where NEW résumés and NEW
  recordings are saved: MongoDB Atlas, the server disk, Amazon S3 or Cloudflare R2, per kind. Default:
  résumés in MongoDB, recordings as `RECORDING_STORAGE`. Ukvalley never defaults to the disk: on Render
  it is wiped on every deploy and restart unless a persistent disk is attached (the page says so
  wherever the disk can be chosen). Every file remembers its place (`resume.storage` / `resume.r2Set`,
  chunk `storage` / `ref` / `r2Set`); reading looks in the other places when a file is not where
  expected. An R2 set that still holds files can't be removed.
- **Move existing files** (`src/lib/storage-move.ts`): copies each file to the chosen place, checks it
  byte for byte, records the new place, then deletes the old copy; runs in the job queue and shows its
  progress. In production, files not in the chosen place are moved there every 10 minutes (never into
  the database). Moving into the database is refused when it would fill it.
- **Server disk folder** (`src/lib/disk-folder.ts`, `files-dir.ts`): Change folder checks the folder
  (outside the app, not public, not temporary, writable, enough space), switches new files to it, keeps
  reading the old folder and copies the files over in the background. Nothing is deleted.
- **Check all files** and **Download a backup** (`src/lib/file-check.ts`, `src/lib/file-backup.ts`,
  route `/admin/account/backup`): a .zip of the résumés or recordings (optionally for a date range), the
  **database records (all data)** — every collection as MongoDB Extended JSON without password hashes
  and reset codes, with a README — or a **full backup** of everything. The database records and the
  full backup are for admins only. Links are signed and valid for 15 minutes. When files are kept on
  the server disk, a note reminds HR to download a full backup every 7 days, and a sample of the disk
  files is checked every 6 hours (red note when files are missing).
- **Automatic file clean-up** (`cleanup-section.tsx`, `src/lib/file-cleanup.ts`): rules such as
  "Rejected → delete the résumé and the recordings 30 days later". **OFF by default** (as on
  GrowthValley): nothing is deleted until HR adds rules, switches it on and saves. Runs every 6 hours
  in the job queue (up to 200 files per rule and run) or with "Run now". Only files are deleted: the
  application shows "The resume (…) was deleted automatically on …" with the rule, the interview
  "Deleted …: Automatic clean-up: …". Never runs on a developer PC that uses the live database.
- **Recording encryption keys** (`recording-keys-section.tsx`, `src/lib/recording-keys.ts`): a key
  ring. New chunks are sealed with the newest key and carry its id ("UKR2" header, `recording-seal.ts`;
  the chunk document also keeps `kid`); older keys stay so older recordings keep playing. Chunks from
  before the ring use the original key "env" (AUTH_SECRET + RECORDING_ENCRYPTION_KEY). A key can be
  removed only when no stored recording needs it.
