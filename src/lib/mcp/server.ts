import "server-only";
import { z } from "zod";
import { recordAudit, type McpIdentity } from "./oauth";
import { ctxFor, TOOL_BY_NAME, ToolError, TOOLS, type ToolDef } from "./tools";

// The MCP server, as a pure function from one JSON-RPC message to its reply.
//
// Transport is Streamable HTTP in its simplest legal form: stateless, one
// JSON response per POST, no server-initiated stream. Every request stands on
// its own (the bearer token says who is calling), which is exactly what a
// serverless function wants — no session to pin to an instance that may be
// frozen or gone by the next call.

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS = `ReckIt reconciles a property portfolio's cash and general ledger. You are acting as the signed-in user, with the same access they have in the app.

How the books work here:
- MRI is the general ledger. ReckIt READS a daily MRI GL export and never posts to MRI. Ledger tools (get_trial_balance, search_gl, get_account_entries) report what MRI had posted as of the last export — get_overview says how current that is.
- There are many entities (MRI ENTITYIDs, e.g. L0605). Name one by code or a unique part of its name; use list_entities to find it. Periods are months written YYYY-MM; omitting one means the active close month (the prior calendar month until the 16th).
- Amounts are numbers in US dollars, GL-signed: debit positive, credit negative. Bank transactions use the same sign from the cash account's view: positive = cash in, negative = cash out.
- The bank feed (Cash & Banks) pulls transactions from connected banks. Each bank account is mapped to an entity and a GL cash account; each transaction is matched to the GL: open (needs booking), drafted, booked (found in the GL), cleared (manually marked as already booked) or unmapped.
- Bookings made here go Draft → Approved → Exported. book_bank_transaction only creates a DRAFT. A person approves it in ReckIt and exports it as an MRI upload file; uploading that file to MRI is what POSTS it. Keep these verbs distinct — never say you posted, approved or exported something. This connector cannot approve, export or delete.

Working rules:
- Read before you write: look at the transaction (list_bank_transactions) and how similar money was booked before (suggest_booking) before drafting.
- Booking money is the user's decision: propose the offset account(s), job and amounts and confirm with the user unless they already told you exactly what to book. When the account, entity or amount is ambiguous, ask rather than guess.
- Every change made through this connector is logged with the user's email.`;

type Json = Record<string, unknown>;

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Json;
}

const rpcResult = (id: RpcRequest["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const rpcError = (id: RpcRequest["id"], code: number, message: string) => ({
  jsonrpc: "2.0",
  id: id ?? null,
  error: { code, message },
});

function describeTool(t: ToolDef) {
  return {
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: z.toJSONSchema(t.input, { io: "input" }),
    annotations: {
      title: t.title,
      readOnlyHint: !t.write,
      destructiveHint: false,
      idempotentHint: !t.write,
      openWorldHint: false,
    },
  };
}

// Schemas are static — build the listing once per instance.
let listing: ReturnType<typeof describeTool>[] | null = null;
const toolListing = () => (listing ??= TOOLS.map(describeTool));

const MAX_RESULT_CHARS = 900_000;

function textResult(value: unknown, isError = false) {
  let text = typeof value === "string" ? value : JSON.stringify(value);
  if (text === undefined) text = "null";
  if (text.length > MAX_RESULT_CHARS) {
    return {
      content: [
        {
          type: "text",
          text: `The result is too large to return (${text.length.toLocaleString()} characters). Narrow the request — a single entity, account, a shorter window or a smaller limit.`,
        },
      ],
      isError: true,
    };
  }
  return { content: [{ type: "text", text }], isError };
}

async function callTool(params: Json | undefined, who: McpIdentity) {
  const name = String(params?.name ?? "");
  const tool = TOOL_BY_NAME.get(name);
  if (!tool) return { rpcError: `Unknown tool: ${name}` } as const;

  const ctx = await ctxFor(who.email);

  const parsed = tool.input.safeParse(params?.arguments ?? {});
  if (!parsed.success) {
    // A result, not a protocol error: the model reads it and corrects the call.
    return { result: textResult(`Invalid arguments for ${name}:\n${z.prettifyError(parsed.error)}`, true) } as const;
  }

  let out: ReturnType<typeof textResult>;
  let ok = true;
  let message = "";
  try {
    const value = await tool.handler(parsed.data as never, ctx);
    out = textResult(value ?? { ok: true });
    if (value && typeof value === "object" && "message" in value) message = String((value as Json).message ?? "");
  } catch (e) {
    ok = false;
    message = e instanceof Error ? e.message : String(e);
    if (!(e instanceof ToolError)) console.error(`mcp tool ${name} failed:`, e instanceof Error ? e.stack : e);
    out = textResult(message, true);
  }

  if (tool.write) {
    // The log is the record of what was changed in someone's name; a failure
    // to write it must not turn a change that DID happen into a reported error.
    await recordAudit({
      email: who.email,
      clientId: who.clientId,
      tool: name,
      args: parsed.data,
      ok,
      message,
    }).catch((e) => console.error("mcp audit write failed:", e));
  }
  return { result: out } as const;
}

/** Handle one JSON-RPC message. Returns null for notifications/responses,
 *  which get no reply. */
export async function handleMessage(msg: RpcRequest, who: McpIdentity): Promise<object | null> {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") {
    return rpcError(null, -32600, "Invalid JSON-RPC message.");
  }
  if (typeof msg.method !== "string") return null; // a response to us — nothing to do
  if (msg.id === undefined) return null; // a notification (e.g. notifications/initialized)

  switch (msg.method) {
    case "initialize": {
      const wanted = String(msg.params?.protocolVersion ?? "");
      return rpcResult(msg.id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(wanted) ? wanted : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "reckit", title: "ReckIt", version: "1.0.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(msg.id, {});
    case "tools/list":
      return rpcResult(msg.id, { tools: toolListing() });
    case "tools/call": {
      const r = await callTool(msg.params, who);
      return "rpcError" in r ? rpcError(msg.id, -32602, r.rpcError ?? "Bad request") : rpcResult(msg.id, r.result);
    }
    default:
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}
