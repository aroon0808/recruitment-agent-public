"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Synapses } from "../synapses";
import styles from "./login.module.css";

const OPENING_MS = 1150; // keep in sync with the iris animation in login.module.css

const MESSAGES: Record<number, string> = {
  401: "Kod dostępu jest nieprawidłowy lub nieaktywny.",
  429: "Za dużo prób. Spróbuj ponownie za chwilę.",
};

export function LoginForm() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [signal, setSignal] = useState(0); // each keystroke fires a burst in the network
  const [opening, setOpening] = useState(false);
  const [shake, setShake] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.trim() }),
      });
      if (res.ok) {
        const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
        setOpening(true);
        setTimeout(() => router.replace("/"), reduce ? 0 : OPENING_MS);
        return;
      }
      setError(MESSAGES[res.status] ?? "Nie udało się zalogować. Spróbuj ponownie.");
    } catch {
      setError("Brak połączenia. Spróbuj ponownie.");
    }
    setShake(true);
    setBusy(false);
  }

  return (
    <main className={`${styles.main} ${opening ? styles.opening : ""}`}>
      <Synapses active={busy} signal={signal} opening={opening} className={styles.canvas} />
      <div className={styles.iris} aria-hidden="true" />
      <form
        className={`${styles.card} ${shake ? styles.shake : ""}`}
        onSubmit={onSubmit}
        onAnimationEnd={() => setShake(false)}
        noValidate
      >
        <h1 className="wordmark">
          <span className="wordmark-main">Damian</span> <span className="wordmark-sub">— jego agent AI</span>
        </h1>
        <p className={styles.lead}>Wpisz kod dostępu otrzymany od Damiana, aby mieć dostęp do jego doświadczenia.</p>
        <div className={styles.fields}>
          <label className={styles.label} htmlFor="token">
            Kod dostępu
          </label>
          <input
            id="token"
            className={`field ${styles.input}`}
            type="password"
            autoComplete="off"
            spellCheck={false}
            required
            value={token}
            onChange={(e) => {
              if (e.target.value.length > token.length) setSignal((n) => n + 1);
              setToken(e.target.value);
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "login-error" : undefined}
          />
          {error && (
            <p id="login-error" className="error" role="alert">
              {error}
            </p>
          )}
          <button className={`btn ${styles.submit}`} type="submit" disabled={busy || !token.trim()}>
            {opening ? "Otwieram…" : busy ? "Logowanie…" : "Zaloguj"}
          </button>
        </div>
      </form>
    </main>
  );
}
