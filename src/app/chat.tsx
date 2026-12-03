"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import styles from "./chat.module.css";
import { parseSse } from "./sse";
import { Guide } from "./guide";
import { mailtoLink, unknownLanguage } from "./mailto";
import { Synapses } from "./synapses";

type Tier = "advanced" | "basic";
/** `asked`: the model chosen for this answer; `model`: the one that actually answered (from the `done` event). */
type Message = { role: "user" | "assistant"; content: string; error?: boolean; asked?: Tier; model?: Tier };

const TIERS: { value: Tier; label: string }[] = [
  { value: "advanced", label: "zaawansowany" },
  { value: "basic", label: "podstawowy" },
];

function modelNote({ asked, model }: Message): string | null {
  if (!model) return null;
  if (asked === "advanced" && model === "basic") return "Odpowiedział model podstawowy — zaawansowany był niedostępny.";
  return model === "advanced" ? "Odpowiedział model zaawansowany." : "Odpowiedział model podstawowy.";
}

const MAX_MESSAGE = 2000;
const TOUR_KEY = "rk_tour_done"; // UI preference only, no personal data
// Conversation survives a refresh but not closing the tab; never sent anywhere but the chat API.
const CHAT_KEY = "rk_chat";
const MAX_HISTORY = 10;
const MAX_HISTORY_CONTENT = 4000;

const SUGGESTIONS = [
  "Opowiedz krótko o doświadczeniu Damiana.",
  "W jakich technologiach Damian czuje się najmocniej?",
  "Nad jakimi projektami pracował?",
  "Jak Damian pracuje z AI?",
];

const STATUS = {
  idle: "Gotowy na pytanie",
  thinking: "Przeszukuję profil…",
  answering: "Odpowiadam",
} as const;

function httpErrorMessage(res: Response): string {
  switch (res.status) {
    case 429: {
      const retry = Number(res.headers.get("Retry-After"));
      return retry > 0
        ? `Za dużo zapytań. Spróbuj ponownie za ${retry} s.`
        : "Za dużo zapytań. Spróbuj ponownie za chwilę.";
    }
    case 503:
      return "Dzienny limit wykorzystania został wyczerpany. Spróbuj ponownie jutro.";
    case 413:
      return `Wiadomość jest za długa (maks. ${MAX_MESSAGE} znaków).`;
    default:
      return "Coś poszło nie tak. Spróbuj ponownie.";
  }
}

export function Chat({ contactEmail, modelChoice = false }: { contactEmail?: string; modelChoice?: boolean }) {
  const router = useRouter();
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [tour, setTour] = useState(false);
  const [tier, setTier] = useState<Tier>("advanced");
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // First visit: the guide pops up once the network has grown.
  useEffect(() => {
    if (localStorage.getItem(TOUR_KEY)) return;
    const timer = setTimeout(() => setTour(true), 1400);
    return () => clearTimeout(timer);
  }, []);

  function closeTour() {
    localStorage.setItem(TOUR_KEY, "1");
    setTour(false);
  }

  // Restore after mount (not in useState, so server and client render the same first frame).
  // State, not a ref: the first commit must not save the empty list over what is being restored.
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(CHAT_KEY) ?? "[]");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time sync from browser storage, unavailable during SSR
      if (Array.isArray(saved)) setMessages((saved as Message[]).filter((m) => m.content));
    } catch {
      sessionStorage.removeItem(CHAT_KEY);
    }
    setRestored(true);
  }, []);

  // Saved only between answers: a refresh mid-answer returns to the last complete state.
  useEffect(() => {
    // Empty messages are unfinished answers: after a refresh they would show "typing" forever.
    if (restored && !busy) sessionStorage.setItem(CHAT_KEY, JSON.stringify(messages.filter((m) => m.content)));
  }, [restored, messages, busy]);

  useEffect(() => {
    if (messages.length) logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [messages]);

  // After the first question the suggestions move above the message box, minus the ones already asked.
  const moreSuggestions = SUGGESTIONS.filter((q) => !messages.some((m) => m.role === "user" && m.content === q));

  // Updates the assistant message currently being written (always the last one).
  const setLast = (patch: Partial<Message>) =>
    setMessages((prev) => [...prev.slice(0, -1), { ...prev[prev.length - 1], ...patch }]);

  /** `base` is the conversation the question is appended to; a retry passes it without the failed attempt. */
  async function send(text: string, base: Message[] = messages) {
    const message = text.trim();
    if (!message || busy) return;
    const history = base
      .filter((m) => !m.error && m.content)
      .slice(-MAX_HISTORY)
      .map(({ role, content }) => ({ role, content: content.slice(0, MAX_HISTORY_CONTENT) }));

    setMessages([...base, { role: "user", content: message }, { role: "assistant", content: "", asked: tier }]);
    setInput("");
    setBusy(true);

    try {
      const res = await fetch("/api/v1/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, history, stream: true, model: tier }),
      });
      if (res.status === 401) {
        setMessages([]); // session gone: the save effect then clears the stored conversation
        router.replace("/login");
        return;
      }
      if (!res.ok || !res.body) {
        setLast({ content: httpErrorMessage(res), error: true });
        return;
      }

      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      let answer = "";
      let finished = false;
      while (!finished) {
        const { value, done } = await reader.read();
        if (done) break;
        const { events, rest } = parseSse(buffer + value);
        buffer = rest;
        for (const { event, data } of events) {
          if (event === "delta") {
            answer += (data as { text: string }).text;
            setLast({ content: answer });
          } else if (event === "error") {
            // Discard the partial answer and show the server's message instead (contract in OpenAPI).
            setLast({ content: (data as { error: { message: string } }).error.message, error: true });
            finished = true;
          } else if (event === "done") {
            setLast(
              answer
                ? { model: (data as { model?: Tier }).model }
                : { content: "Model nie zwrócił odpowiedzi. Spróbuj ponownie.", error: true },
            );
            finished = true;
          }
        }
      }
      if (!finished) setLast({ content: "Odpowiedź została przerwana. Spróbuj ponownie.", error: true });
    } catch {
      setLast({ content: "Brak połączenia. Spróbuj ponownie.", error: true });
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  // The failed question is always the one right before the error, which is the last message.
  function retry() {
    const failed = messages.length - 2;
    if (messages[failed]?.role === "user") void send(messages[failed].content, messages.slice(0, failed));
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void send(input);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(input);
    }
  }

  async function logout() {
    await fetch("/api/session", { method: "DELETE" }).catch(() => {});
    sessionStorage.removeItem(CHAT_KEY);
    router.replace("/login");
  }

  const last = messages[messages.length - 1];
  const state = !busy ? "idle" : last?.content ? "answering" : "thinking";

  return (
    <div className={styles.shell}>
      <aside className={styles.mind} data-tour="mind">
        <Synapses active={busy} className={styles.canvas} />
        <div className={styles.identity}>
          <h1 className="wordmark">
            <span className="wordmark-main">Damian</span> <span className="wordmark-sub">— jego agent AI</span>
          </h1>
          <p className={styles.intro}>
            Pytaj o doświadczenie, projekty i sposób pracy Damiana. Odpowiadam wyłącznie na podstawie wiedzy, jaką mi przekazał.
          </p>
          <p className={styles.status} data-state={state}>
            <span className={styles.dot} aria-hidden="true" />
            {STATUS[state]}
          </p>
        </div>
      </aside>

      <main className={styles.conversation} data-tour="conversation">
        <header className={styles.bar}>
          <p className={styles.notice}>
            Rozmawiasz z asystentem AI reprezentującym Damiana. Może się mylić — kluczowe informacje potwierdź
            bezpośrednio.
          </p>
          <div className={styles.barActions}>
            <button type="button" className="btn btn-ghost" onClick={() => setTour(true)} disabled={tour}>
              Jak to działa?
            </button>
            {messages.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => {
                  setMessages([]); // the save effect clears the stored copy too
                  inputRef.current?.focus();
                }}
              >
                Wyczyść czat
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={logout}>
              Wyloguj
            </button>
          </div>
        </header>

        <div ref={logRef} className={styles.log} role="log" aria-live="polite" aria-busy={busy} aria-label="Rozmowa">
          {messages.length === 0 ? (
            <div className={styles.empty}>
              <h2 className={styles.emptyTitle}>O co chcesz zapytać?</h2>
              <ul className={styles.suggestions} data-tour="suggestions">
                {SUGGESTIONS.map((q) => (
                  <li key={q}>
                    <button type="button" className={styles.suggestion} onClick={() => send(q)} disabled={busy}>
                      {q}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            messages.map((m, i) => (
              <div
                key={i}
                className={`${styles.msg} ${m.error ? `error ${styles.msgError}` : m.role === "user" ? styles.user : styles.assistant}`}
              >
                <span className="sr-only">{m.role === "user" ? "Ty: " : "Asystent: "}</span>
                {m.content || (
                  <span className={styles.thinking}>
                    <span />
                    <span />
                    <span />
                    <span className="sr-only">Pisze…</span>
                  </span>
                )}
                {busy && i === messages.length - 1 && m.content && !m.error && (
                  <span className={styles.caret} aria-hidden="true" />
                )}
                {m.error && i === messages.length - 1 && !busy && (
                  <button type="button" className={styles.retry} onClick={retry}>
                    Spróbuj ponownie
                  </button>
                )}
                {modelChoice && m.role === "assistant" && !m.error && modelNote(m) && (
                  <span className={styles.modelNote}>{modelNote(m)}</span>
                )}
                {(() => {
                  const lang = m.role === "assistant" && !m.error && unknownLanguage(m.content);
                  const question = messages[i - 1]?.content;
                  if (!lang || !contactEmail || !question || (busy && i === messages.length - 1)) return null;
                  return (
                    <a className={styles.forward} href={mailtoLink(contactEmail, question, lang)}>
                      {lang === "pl" ? "Przekaż to pytanie Damianowi" : "Send this question to Damian"}
                    </a>
                  );
                })()}
              </div>
            ))
          )}
        </div>

        <form className={styles.composer} onSubmit={onSubmit}>
          {messages.length > 0 && moreSuggestions.length > 0 && (
            <ul className={styles.chips} data-tour="suggestions" aria-label="Przykładowe pytania">
              {moreSuggestions.map((q) => (
                <li key={q}>
                  <button type="button" className={styles.chip} onClick={() => send(q)} disabled={busy}>
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className={styles.inputWrap} data-tour="composer">
            <label htmlFor="message" className="sr-only">
              Twoje pytanie
            </label>
            <textarea
              id="message"
              ref={inputRef}
              className={styles.input}
              rows={1}
              maxLength={MAX_MESSAGE}
              placeholder="Zadaj pytanie o Damiana…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
            />
            <button className={`btn ${styles.send}`} type="submit" disabled={busy || !input.trim()}>
              Wyślij
            </button>
          </div>
          <div className={styles.meta}>
            {modelChoice && (
              <fieldset className={styles.tiers} disabled={busy}>
                <legend className={styles.tiersLegend}>Model:</legend>
                {TIERS.map((t) => (
                  <label key={t.value} className={styles.tier}>
                    <input
                      type="radio"
                      name="tier"
                      value={t.value}
                      checked={tier === t.value}
                      onChange={() => setTier(t.value)}
                    />
                    {t.label}
                  </label>
                ))}
              </fieldset>
            )}
            <span className={styles.privacy}>Treści rozmów nie zapisujemy — zostają tylko w tej karcie przeglądarki. Zapisujemy tylko dane techniczne (np. liczbę zapytań).</span>
            <span aria-live="polite">
              {input.length}/{MAX_MESSAGE}
            </span>
          </div>
        </form>
      </main>

      {tour && <Guide onClose={closeTour} />}
    </div>
  );
}
