# ReckIt

Daily GL, cash and bookings, reconciled. ReckIt loads the MRI general ledger
every morning and gives you, per entity:

- **Cash & Banks**: Plaid-connected bank accounts and balances, and every bank
  transaction tagged *in GL* / *drafted* / *to book*. Matching is on the mapped
  GL cash account, the exact amount, and a near date.
- **Bookings**: book a bank line in one click. Offsets are suggested from how the
  same payee or amount was booked before. Entries go Draft → Approve → Export as
  the 16-column MRI upload CSV. Nothing posts to MRI from the app.
- **From history**: any past GL batch (GL Search) can be **copied as a new
  entry** or **reversed**.
- **Trial Balance** with drill-down: account → period entries → the full batch.
- **GL Search**: by ref, amount, description, account, job, source or period.
  Results come back as whole batches.
- **Entity switcher**: in the sidebar. Entities are discovered from each GL
  load and named on Settings.

Stack: Next.js 16 (App Router) and Postgres on Railway, Supabase Auth for sign-in,
Drizzle.

## How the morning works

The GL is the daily **MRI AUTOMATED EXPORT** email (sheet `MRIX_GENLEDG`, every
entity, ~400k rows, ~20 MB). It is cumulative, so each load replaces the whole
ledger in one transaction. A sanity gate refuses a bad parse.

ReckIt reads no mailbox. The GL is **pushed** to `POST /api/ingest-gl`:

| Time (UTC) | Who | Does |
|---|---|---|
| ~12:30 | Scheduled Claude task | Finds the newest MRI AUTOMATED EXPORT email through a connector (Composio Outlook), downloads the attachment (the connector returns a short-lived link), and posts `{"url": …}` to `/api/ingest-gl` with `Authorization: Bearer $INGEST_TOKEN`. ReckIt downloads and loads it. |
| 11:30 | The app itself (`PLAID_SYNC_UTC`) | Pulls new bank transactions and stores balances. Railway keeps the server running, so a small in-process scheduler (`src/instrumentation.ts`) does this; no cron service needed. |

`/api/ingest-gl` accepts:

- JSON `{"url", "name"?, "received"?}`: ReckIt downloads the file. The host must
  match `GL_FETCH_HOSTS` and use https.
- multipart field `file` (the **Upload GL file** button on GL Search and
  Settings), or the raw bytes.
- JSON `{"storagePath"}`: only on serverless hosts with a request-body cap
  (Vercel's ~4.5 MB). Set `SUPABASE_SECRET_KEY` and browser uploads go
  through a private Supabase Storage bucket instead. Not needed on Railway.

`/api/version?check=gl` shows the last load. A full load of the export takes
~20 s against Postgres and peaks around 1.3 GB of memory; the ledger table is
~210 MB.

## Setup

### 1. Railway (app + database)
Create a project with a **Postgres** database and a service from this repo.
`railway.json` sets the build, the start command, the health check, and the
pre-deploy `npm run migrate`, which applies `db/migrations/*.sql` once each.

On the service set `DATABASE_URL=${{Postgres.DATABASE_URL}}` (private
network), plus the variables in `.env.example`. Generate a public domain.

### 1b. Public address on Vercel (optional)
People use **https://reckit.vercel.app**: a Vercel project (`reckit`, team
ccohen1745's projects) whose only file is a `vercel.json` rewrite of every path
to the Railway app. Set `APP_BASE_URL` on Railway to that address: redirects
are built from it, and its host is allowed for Server Actions (Vercel forwards
the Railway host, so without it every form action would be refused). The
morning GL task posts straight to the Railway address, which avoids Vercel's
~4.5 MB body cap; browser uploads through Vercel need `SUPABASE_SECRET_KEY`.

### 2. Supabase (sign-in only)
Supabase holds no app data: only Auth. Set `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. In Auth > URL Configuration, set
**Site URL** to the public address (`APP_BASE_URL`) and add
`https://<address>/auth/callback` to **Redirect URLs**.

The allowlist (`app_users`) lives in the Railway database. Set
`AUTH_ADMIN_EMAIL` to your email for the first sign-in, then add people on
Settings > Users & access.

### 3. GL intake
Set `INGEST_TOKEN` (`openssl rand -hex 32`). Then create the morning scheduled
task in Claude (see above) and give it the token as a credential for the
ReckIt host.

### 4. Plaid
Set `PLAID_CLIENT_ID`, `PLAID_SECRET` and `PLAID_ENV`. Connect banks from
Cash & Banks. Then, for each account, pick its entity and GL cash account.

## Local dev

```bash
npm install
npm run dev
```

With no `POSTGRES_URL`, the app uses embedded PGlite under `.data/`, loaded
from the same migrations. With no Supabase URL, sign-in is off, and
**Upload GL file** posts the file straight to `/api/ingest-gl`.

### Sign-in (Supabase Auth, email + password)

- There is no public sign-up. An admin adds people in **Settings → Users**. ReckIt
  creates the account with a temporary password, shows it once, and the person must
  replace it at first sign-in. **Reset password** works the same way.
- This needs `SUPABASE_SECRET_KEY` on the ReckIt service (Railway). In Supabase, turn
  off **Authentication → Sign In / Providers → Allow new users to sign up**.
- **Forgot password?** on the login page emails a reset link through Supabase's
  built-in mailer (a few per hour, which is enough for occasional resets). To make the link
  safe from mail scanners (Outlook Safe Links), set the **Reset Password**
  template's link to
  `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery`.
- `AUTH_ADMIN_EMAIL` is always an admin, even if it is missing from the list (lockout recovery).
