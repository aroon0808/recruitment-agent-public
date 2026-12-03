import { ApiError } from "./errors";

/**
 * Reads a JSON body with a size cap: too large → 413 (checked on Content-Length first, so a huge body is not read),
 * not JSON → 400. The cap counts characters, a close enough proxy for bytes here.
 */
export async function readJson(req: Request, maxChars: number): Promise<unknown> {
  if (Number(req.headers.get("content-length")) > maxChars * 4) throw new ApiError("input_too_long");
  const raw = await req.text();
  if (raw.length > maxChars) throw new ApiError("input_too_long");
  try {
    return JSON.parse(raw);
  } catch {
    throw new ApiError("invalid_request");
  }
}
