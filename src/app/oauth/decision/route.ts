import { sessionEmail } from "@/auth";
import { config } from "@/lib/config";
import { baseUrl, checkAuthorizeRequest, createAuthCode, DEV_EMAIL, OAuthError } from "@/lib/mcp/oauth";
import { isAllowed } from "@/lib/users";

// POST /oauth/decision — the consent screen's form target. Behind the
// proxy's sign-in, so it only ever runs with a Supabase browser session.
//
// Trusts nothing from the form: the client, redirect and PKCE challenge are
// re-validated against what the client registered, and the user is whoever
// the SESSION says — never a field. A plain form post (not a server action)
// because the answer is a 303 to another origin, or to a native app's
// loopback/custom-scheme address.
export async function POST(req: Request) {
  // The Supabase cookies are SameSite=Lax, so a cross-site POST arrives
  // without them; this origin check is the second lock on the same door.
  const origin = req.headers.get("origin");
  if (origin && origin !== baseUrl(req)) {
    return new Response("Cross-site request refused.", { status: 403 });
  }

  const form = await req.formData();
  const field = (k: string) => String(form.get(k) ?? "");

  let params;
  try {
    ({ params } = await checkAuthorizeRequest({
      response_type: "code",
      client_id: field("client_id"),
      redirect_uri: field("redirect_uri"),
      code_challenge: field("code_challenge"),
      code_challenge_method: "S256",
      state: field("state"),
    }));
  } catch (e) {
    // Untrusted client or redirect — say so here; never bounce to it.
    return new Response(e instanceof OAuthError ? e.message : "Bad request.", { status: 400 });
  }

  const back = new URL(params.redirectUri);
  if (params.state) back.searchParams.set("state", params.state);
  back.searchParams.set("iss", baseUrl(req));

  const email = config.authEnabled ? await sessionEmail() : DEV_EMAIL;
  if (field("decision") !== "allow" || !email || (config.authEnabled && !(await isAllowed(email)))) {
    back.searchParams.set("error", "access_denied");
    return redirect303(back);
  }

  back.searchParams.set("code", await createAuthCode(params, email));
  return redirect303(back);
}

function redirect303(to: URL): Response {
  return new Response(null, { status: 303, headers: { Location: to.toString(), "Cache-Control": "no-store" } });
}
