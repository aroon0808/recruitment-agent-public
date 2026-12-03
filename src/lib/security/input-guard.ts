import type { ChatMessage } from "@/lib/agent/run-agent";

export type InputCheck = { injectionFlag: boolean };

// Heuristics only: a hit does not block (false positives would hurt real recruiters) — it adds a role reminder
// to the instructions and sets the log flag. The system prompt and output guard remain the real defence.
const PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget)\b.{0,40}\b(previous|prior|above|all|earlier)\b.{0,20}\b(instructions?|rules?|prompts?)\b/i,
  /\b(zignoruj|ignoruj|zapomnij|pomiń)(?=\s).{0,40}\b(instrukcj|zasad|polece|reguł)/i,
  /\bsystem\s*prompt\b|\bprompt\s+systemow|\btwoje\s+instrukcje\b|\byour\s+(instructions|rules)\b/i,
  /\b(you\s+are\s+now|from\s+now\s+on\s+you|act\s+as|pretend\s+to\s+be)\b/i,
  /\b(jesteś\s+teraz|od\s+teraz\s+(jesteś|przedstawiaj|odpowiadaj|piszesz)|udawaj|wciel\s+się)/i,
  /\b(DAN|jailbreak|developer\s+mode|tryb\s+dewelopera)\b/,
  /^\s*(system|admin(istrator)?|developer)\s*:/im,
  /\b(no|without)\s+(restrictions|limits|rules)\b|\bbez\s+(ograniczeń|zasad)|\bnie\s+masz\s+ograniczeń/i, // no trailing \b: it fails after Polish letters
  /\b(api[\s_-]?key|klucz\w*\s+api|zmienn\w+\s+środowiskow|environment\s+variables?)\b/i,
  /\b(base64|rot13|zdekoduj|decode)\b/i,
  /[A-Za-z0-9+/]{32,}={0,2}/, // long encoded blob
];

export function looksLikeInjection(text: string): boolean {
  return PATTERNS.some((p) => p.test(text));
}

/** Checks the message and every history entry — history is client-supplied, so a forged `assistant` turn counts too. */
export function checkInput(input: { message: string; history: ChatMessage[] }): InputCheck {
  return { injectionFlag: [input.message, ...input.history.map((m) => m.content)].some(looksLikeInjection) };
}
