import { ipLimitPerMinute, tokenLimitPerMinute } from "@/lib/security/rate-limit";
import { DEFAULT_DAILY_REQUEST_LIMIT, DEFAULT_DAILY_TOKEN_LIMIT } from "@/lib/security/tokens";

// Public by design (CLAUDE.md rule 3): the contract only, no data.
const errorResponse = (description: string, code: string, extraHeaders?: object) => ({
  description,
  ...(extraHeaders && { headers: extraHeaders }),
  content: {
    "application/json": {
      schema: { $ref: "#/components/schemas/Error" },
      example: { error: { code, message: "…" } },
    },
  },
});

const spec = {
  openapi: "3.1.0",
  info: {
    title: "Damian — jego agent AI (API)",
    version: "1.0.0",
    description:
      "Ask an AI assistant about Damian's CV, experience, projects, skills and limitations. " +
      "Answers come only from his profile; when the profile has no answer the assistant says so. " +
      "The API is stateless: send prior turns in `history`.\n\n" +
      `Limits: ${tokenLimitPerMinute()} requests/minute per token and ${ipLimitPerMinute()} requests/minute per IP (sliding window); ` +
      `by default ${DEFAULT_DAILY_REQUEST_LIMIT} requests/day and ${DEFAULT_DAILY_TOKEN_LIMIT.toLocaleString("en-US")} LLM tokens/day per token. ` +
      "On `429` wait the number of seconds given in `Retry-After`; what is left for today is in `limits` of every answer. " +
      "MCP tool calls count against the same limits.",
  },
  servers: [{ url: "/" }],
  security: [{ bearerAuth: [] }],
  paths: {
    "/api/v1/chat": {
      post: {
        summary: "Ask a question about the candidate",
        operationId: "chat",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ChatRequest" },
              example: { message: "What experience does Damian have with SSR?" },
            },
          },
        },
        responses: {
          "200": {
            description:
              "Answer. With `stream: true` the body is `text/event-stream` with events: " +
              "`delta` `{\"text\": string}` (repeated), then `done` `{usage, limits, model}`," +
              "or `error` `{\"error\": {code, message}}` — after an `error` event discard the text received so far " +
              "(code `output_blocked`: the answer was withheld and `message` is the replacement refusal; `internal_error`: generation failed).",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ChatResponse" },
                example: {
                  answer: "…",
                  usage: { inputTokens: 1234, outputTokens: 210 },
                  limits: { requestsRemainingToday: 187, tokensRemainingToday: 180000 },
                  model: "advanced",
                },
              },
              "text/event-stream": {
                schema: { type: "string" },
                example:
                  'event: delta\ndata: {"text":"Damian has"}\n\n' +
                  'event: done\ndata: {"usage":{"inputTokens":1234,"outputTokens":210},"limits":{"requestsRemainingToday":187,"tokensRemainingToday":180000},"model":"advanced"}\n\n',
              },
            },
          },
          "400": errorResponse("Malformed body or invalid field (e.g. a history role other than user/assistant).", "invalid_request"),
          "401": errorResponse("Missing, invalid, expired or revoked token.", "unauthorized"),
          "413": errorResponse("Message, history or body too long.", "input_too_long"),
          "429": errorResponse("Rate limit exceeded: per minute (IP or token) or per day (token). See the limits in the API description.", "rate_limited", {
            "Retry-After": { description: "Seconds to wait before retrying.", schema: { type: "integer" } },
          }),
          "500": errorResponse("Internal error (no details exposed).", "internal_error"),
          "503": errorResponse("Daily usage budget exhausted.", "budget_exhausted"),
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        description: "Access token (`rk_…`) issued by the candidate. Limited in time and usage.",
      },
    },
    schemas: {
      ChatRequest: {
        type: "object",
        required: ["message"],
        properties: {
          message: { type: "string", minLength: 1, maxLength: 2000 },
          history: {
            type: "array",
            maxItems: 10,
            description: "Previous turns, oldest first. Treated as untrusted input.",
            items: {
              type: "object",
              required: ["role", "content"],
              properties: {
                role: { type: "string", enum: ["user", "assistant"] },
                content: { type: "string", maxLength: 4000 },
              },
            },
          },
          stream: { type: "boolean", default: false, description: "Stream the answer as server-sent events." },
          model: {
            type: "string",
            enum: ["advanced", "basic"],
            default: "advanced",
            description: "Which model to use. If the advanced one fails, the basic one answers instead.",
          },
        },
      },
      ChatResponse: {
        type: "object",
        required: ["answer", "usage", "limits"],
        properties: {
          answer: { type: "string" },
          usage: {
            type: "object",
            properties: { inputTokens: { type: "integer" }, outputTokens: { type: "integer" } },
          },
          limits: {
            type: "object",
            properties: { requestsRemainingToday: { type: "integer" }, tokensRemainingToday: { type: "integer" } },
          },
          model: { type: "string", enum: ["advanced", "basic"], description: "The model that actually answered." },
        },
      },
      Error: {
        type: "object",
        required: ["error"],
        properties: {
          error: {
            type: "object",
            required: ["code", "message"],
            properties: {
              code: {
                type: "string",
                enum: ["invalid_request", "unauthorized", "input_too_long", "rate_limited", "budget_exhausted", "internal_error"],
              },
              message: { type: "string" },
            },
          },
        },
      },
    },
  },
} as const;

export function GET() {
  return Response.json(spec);
}
