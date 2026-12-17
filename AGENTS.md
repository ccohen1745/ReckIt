# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices. (Example: `middleware.ts` is now `proxy.ts`.)

# ReckIt conventions

- App data goes through `src/lib/db` (Drizzle over the Postgres pooler URL); Supabase JS is used for Auth only.
- Schema changes: add a new file in `supabase/migrations/` (never edit an applied one); keep `src/lib/db/schema.ts` in step.
- Entity is global URL state (`?e=`); pages resolve it with `resolveEntity()` and pass the list to client components.
- Every server action and API route re-checks the allowlist (`auth()` / `cronOrUser()`).
- Journal lines are signed (DR +, CR −) and must net to zero in exported cents before approval.
