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

`vercel.json` schedules two crons (UTC):

| Time | Route | Does |
|---|---|---|
| 11:00 | `/api/refresh-gl` | Reads the newest email whose subject contains `GL_EMAIL_SUBJECT` in `GRAPH_MAILBOX`, parses the xlsx attachment, and replaces the ledger in one transaction. A sanity gate refuses a bad parse. |
| 11:30 | `/api/plaid/sync` | Pulls new bank transactions and stores balances. |

Both need `CRON_SECRET`. Vercel sends it automatically. Signed-in users can
also run both from the app (**Refresh GL** / **Upload GL file**, **Sync now**).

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

### 2. Microsoft Graph (GL mailbox)
In Entra, create an app registration with **Application** permission
`Mail.Read` and grant admin consent. Scope it to the GL mailbox with an
application access policy if you can. Set the `GRAPH_*` variables.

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
from the same migrations. With no Supabase URL, sign-in is off. With no Graph
credentials, **Refresh GL** reads the newest file in `GL_LOCAL_DIR`.
