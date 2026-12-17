import { redirect } from "next/navigation";

// Cash is the home page: the morning starts with what the banks did.
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; e?: string }>;
}) {
  const sp = await searchParams;
  const qs = new URLSearchParams();
  if (sp.p) qs.set("p", sp.p);
  if (sp.e) qs.set("e", sp.e);
  const q = qs.toString();
  redirect(q ? `/cash?${q}` : "/cash");
}
