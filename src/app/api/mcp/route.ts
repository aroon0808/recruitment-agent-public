import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { getSummary } from "@/lib/agent/profile";
import { ApiError, errorResponse, ERROR_CODES } from "@/lib/http/errors";
import { readJson } from "@/lib/http/body";
import { logRequest } from "@/lib/http/log";
import { askAgent } from "@/lib/pipeline";
import { authenticate } from "@/lib/security/auth";
import { limitIp, limitToken } from "@/lib/security/rate-limit";
import type { TokenRecord } from "@/lib/security/tokens";

export const runtime = "nodejs";
export const maxDuration = 60;

const ENDPOINT = "POST /api/mcp";
const MAX_BODY = 20_000;

/** Tool calls count against the token's rate limits; handshake/listing messages only against the IP limit. */
function isToolCall(body: unknown): boolean {
  return (body as { method?: unknown } | null)?.method === "tools/call";
}

function toolError(err: unknown) {
  const code = err instanceof ApiError ? err.code : "internal_error";
  if (!(err instanceof ApiError)) console.error("mcp tool error:", err instanceof Error ? err.name : typeof err);
  return { isError: true, content: [{ type: "text" as const, text: `${code}: ${ERROR_CODES[code].message}` }] };
}

function buildServer(record: TokenRecord, requestsRemainingToday: number, onUsage: (u: object) => void) {
  const server = new McpServer({ name: "damian-recruitment-agent", version: "1.0.0" });

  server.registerTool(
    "ask_candidate",
    {
      title: "Ask about the candidate",
      description:
        "Ask a question about Damian (frontend developer): CV, experience, projects, skills, limitations. " +
        "Answers come only from his profile; if the profile has no answer, the assistant says so.",
      inputSchema: { question: z.string().min(1).max(2000).describe("Question in Polish or English") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ question }) => {
      try {
        const result = await askAgent(record, { message: question, history: [] }, requestsRemainingToday);
        onUsage({ ...result.usage, injectionFlag: result.injectionFlag });
        return { content: [{ type: "text", text: result.answer }] };
      } catch (err) {
        return toolError(err);
      }
    },
  );

  server.registerTool(
    "get_candidate_summary",
    {
      title: "Candidate summary",
      description: "Short bio of Damian from his profile (no LLM call).",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        return { content: [{ type: "text", text: await getSummary() }] };
      } catch (err) {
        return toolError(err);
      }
    },
  );

  return server;
}

/** Stateless Streamable HTTP: a fresh server + transport per request, JSON responses (no session, no SSE). */
export async function POST(req: Request) {
  const started = Date.now();
  let tokenId: string | undefined;
  let usage: object = {};
  try {
    await limitIp(req); // first, so failed auth counts too
    const body = await readJson(req, MAX_BODY);
    // MCP dropped JSON-RPC batches in 2025-06-18; a batch would run many tool calls for one rate-limit charge.
    if (Array.isArray(body)) throw new ApiError("invalid_request");

    const record = await authenticate(req);
    tokenId = record.id;
    // A client sends ~3 handshake/listing messages per session; only tool calls consume the token's request limits.
    const { requestsRemainingToday } = isToolCall(body)
      ? await limitToken(record)
      : { requestsRemainingToday: record.dailyRequestLimit };

    const server = buildServer(record, requestsRemainingToday, (u) => (usage = u));
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    const res = await transport.handleRequest(req, { parsedBody: body });
    void server.close();
    logRequest({ endpoint: ENDPOINT, status: res.status, ms: Date.now() - started, tokenId, ...usage });
    return res;
  } catch (err) {
    const res = errorResponse(err);
    logRequest({ endpoint: ENDPOINT, status: res.status, ms: Date.now() - started, tokenId });
    return res;
  }
}
