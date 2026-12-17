import "server-only";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

// Browser uploads of the GL export go to a private Supabase Storage bucket,
// because the ~20 MB file is far over Vercel's ~4.5 MB request-body limit.
// The browser uploads with a one-time signed URL; ReckIt then reads the file
// with the secret key and deletes it. Needs SUPABASE_SECRET_KEY (server only).

const BUCKET = "gl-uploads";

export function storageEnabled(): boolean {
  return !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SECRET_KEY);
}

function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function ensureBucket() {
  const s = admin().storage;
  const { data } = await s.getBucket(BUCKET);
  if (data) return;
  const { error } = await s.createBucket(BUCKET, { public: false });
  if (error && !/already exists/i.test(error.message)) throw new Error(`storage: ${error.message}`);
}

/** A one-time signed upload slot for a GL file. */
export async function glUploadSlot(fileName: string): Promise<{ bucket: string; path: string; token: string }> {
  await ensureBucket();
  const safe = fileName.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80) || "gl.xlsx";
  const path = `${new Date().toISOString().slice(0, 10)}/${randomUUID()}-${safe}`;
  const { data, error } = await admin().storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new Error(`storage: ${error?.message ?? "no upload URL"}`);
  return { bucket: BUCKET, path: data.path, token: data.token };
}

/** Read an uploaded GL file and delete it. */
export async function takeGlUpload(path: string): Promise<Buffer> {
  if (!/^\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}-[A-Za-z0-9._-]+$/.test(path)) {
    throw new Error("bad storage path");
  }
  const bucket = admin().storage.from(BUCKET);
  const { data, error } = await bucket.download(path);
  if (error || !data) throw new Error(`storage: ${error?.message ?? "file not found"}`);
  const buf = Buffer.from(await data.arrayBuffer());
  await bucket.remove([path]);
  return buf;
}
