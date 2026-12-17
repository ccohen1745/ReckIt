-- Each user's MRI source code (SRC): written on the upload files they export
-- and used to show "Entries posted in MRI" under that code.
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS src text NOT NULL DEFAULT 'CC';
