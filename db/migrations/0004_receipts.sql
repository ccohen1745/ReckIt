-- Receipts attached to bank transactions. The file bytes live here, in the
-- app's own Railway Postgres, so there is no second storage service to run
-- or secure; the list query never selects the data column.
CREATE TABLE IF NOT EXISTS receipts (
  id serial PRIMARY KEY,
  txn_id text NOT NULL,
  name text NOT NULL DEFAULT '',
  mime text NOT NULL,
  size integer NOT NULL,
  data bytea NOT NULL,
  uploaded_by text NOT NULL DEFAULT '',
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS receipts_txn ON receipts (txn_id);
