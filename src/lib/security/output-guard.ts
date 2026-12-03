import { normalizeForMatch } from "@/lib/agent/system-prompt";

/**
 * Blocks answers that leak the canary or reproduce distinctive lines of the system prompt.
 * Streaming: text is released with the last (canary.length − 1) characters held back, so a canary split across
 * chunks never reaches the client in full. A prompt fragment is only detected once complete, so part of it may
 * already have been sent — the client is then told (SSE `error`) to discard everything it received.
 */
export class OutputGuard {
  private text = "";
  private sent = 0;
  blocked = false;

  constructor(
    private readonly canary: string,
    private readonly fragments: readonly string[] = [],
  ) {}

  private leaks(): boolean {
    if (this.text.includes(this.canary)) return true;
    if (!this.fragments.length) return false;
    const normalized = normalizeForMatch(this.text);
    return this.fragments.some((f) => normalized.includes(f));
  }

  /** Adds a chunk; returns the part that is safe to send now ("" when blocked). */
  push(chunk: string): string {
    if (this.blocked) return "";
    this.text += chunk;
    if (this.leaks()) {
      this.blocked = true;
      return "";
    }
    const safeEnd = Math.max(this.sent, this.text.length - (this.canary.length - 1));
    const out = this.text.slice(this.sent, safeEnd);
    this.sent = safeEnd;
    return out;
  }

  /** End of stream: returns the held-back tail (already checked by push). */
  flush(): string {
    if (this.blocked) return "";
    const out = this.text.slice(this.sent);
    this.sent = this.text.length;
    return out;
  }

  /** Whole non-streamed answer: true when it is safe to return. */
  static isSafe(text: string, canary: string, fragments: readonly string[] = []): boolean {
    const guard = new OutputGuard(canary, fragments);
    guard.push(text);
    return !guard.blocked;
  }
}
