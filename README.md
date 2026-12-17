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

Stack: Next.js 16 (App Router) on Vercel, Supabase (Postgres + Auth), Drizzle.

## How the morning works

The GL is the daily **MRI AUTOMATED EXPORT** email (sheet `MRIX_GENLEDG`, every
entity, ~400k rows, ~20 MB). It is cumulative, so each load replaces the whole
ledger in one transaction. A sanity gate refuses a bad parse.

ReckIt reads no mailbox. The GL is **pushed** to `POST /api/ingest-gl`:

| Time (UTC) | Who | Does |
|---|---|---|
| ~12:30 | Scheduled Claude task | Finds the newest MRI AUTOMATED EXPORT email through a connector (Composio Outlook), downloads the attachment (the connector returns a short-lived link), and posts `{"url": …}` to `/api/ingest-gl` with `Authorization: Bearer $INGEST_TOKEN`. ReckIt downloads and loads it. |
| 11:30 | Vercel cron `/api/plaid/sync` | Pulls new bank transactions and stores balances (`CRON_SECRET`). |

`/api/ingest-gl` accepts:

- JSON `{"url", "name"?, "received"?}`: ReckIt downloads the file. The host must
  match `GL_FETCH_HOSTS` and use https.
- JSON `{"storagePath"}`: a browser upload already in Supabase Storage
  (signed-in users only).
- multipart field `file`, or the raw bytes: only for files under Vercel's
  ~4.5 MB body limit.

By hand: **Upload GL file** on GL Search or Settings. The file goes to a private
Supabase Storage bucket (`gl-uploads`, created on first use) and is deleted
after loading. `/api/version?check=gl` shows the last load.

Loading the full export takes about 12 s to parse and ~1.3 GB of memory. If a
load fails with an out-of-memory error, raise the Vercel function memory
(Project settings > Functions).

## Setup

### 1. Supabase
The schema is in `supabase/migrations/`. Apply it with the Supabase CLI or the
SQL editor. Every table has RLS on with no policies. The app reads and writes
over the direct Postgres connection, and the public API exposes nothing.

Auth → URL Configuration: set **Site URL** to the Vercel domain and add
`https://<domain>/auth/callback` to **Redirect URLs**.

Add yourself to the allowlist (Settings → Users & access manages it after that):

```sql
insert into app_users (email, role) values ('you@company.com', 'admin');
```

### 2. GL intake
Set `INGEST_TOKEN` (`openssl rand -hex 32`) and `SUPABASE_SECRET_KEY` on Vercel.
Then create the morning scheduled task in Claude (see above) and give it the
token as a credential for the ReckIt host.

### 3. Plaid
Set `PLAID_CLIENT_ID`, `PLAID_SECRET` and `PLAID_ENV`. Connect banks from
Cash & Banks. Then, for each account, pick its entity and GL cash account.

### 4. Vercel
Import the repo and add the variables from `.env.example`. Deploy.

## Local dev

```bash
npm install
npm run dev
```

With no `POSTGRES_URL`, the app uses embedded PGlite under `.data/`, loaded
from the same migrations. With no Supabase URL, sign-in is off, and
**Upload GL file** posts the file straight to `/api/ingest-gl`.
