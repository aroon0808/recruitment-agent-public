/** One metadata line per request. Never conversation content (privacy, see CLAUDE.md rule 7). */
export function logRequest(entry: {
  endpoint: string;
  status: number;
  ms: number;
  tokenId?: string;
  inputTokens?: number;
  outputTokens?: number;
  injectionFlag?: boolean;
  streamError?: string;
  /** Which model answered: "advanced" or "basic" (metadata only). */
  model?: string;
}): void {
  console.log(JSON.stringify({ at: new Date().toISOString(), ...entry }));
}
