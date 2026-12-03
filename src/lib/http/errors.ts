export const ERROR_CODES = {
  invalid_request: { status: 400, message: "Invalid request." },
  unauthorized: { status: 401, message: "Missing, invalid, expired or revoked access token." },
  input_too_long: { status: 413, message: "Input is too long." },
  rate_limited: { status: 429, message: "Too many requests. Try again later." },
  budget_exhausted: { status: 503, message: "Usage budget exhausted. Try again later." },
  internal_error: { status: 500, message: "Internal error." },
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

/** Thrown inside handlers; turned into a uniform JSON response by errorResponse(). */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly headers?: Record<string, string>,
  ) {
    super(code);
  }
}

/** Uniform `{ error: { code, message } }` body. Unknown errors become 500 without details. */
export function errorResponse(err: unknown): Response {
  const apiError = err instanceof ApiError ? err : new ApiError("internal_error");
  if (!(err instanceof ApiError)) console.error("unhandled error:", err instanceof Error ? err.name : typeof err);
  const { status, message } = ERROR_CODES[apiError.code];
  return Response.json({ error: { code: apiError.code, message } }, { status, headers: apiError.headers });
}
