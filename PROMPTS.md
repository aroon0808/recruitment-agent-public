# Prompty do Claude Code — etap po etapie

Wklejaj po jednym. Po każdym: przeczytaj diff, uruchom, commit.
Jeśli Claude Code zrobi coś spoza promptu — cofnij i powiedz mu o tym.

---

## Etap 1 — Szkielet

```
Przeczytaj CLAUDE.md, REQUIREMENTS.md i ARCHITECTURE.md.
Utwórz projekt Next.js (App Router, TypeScript strict, ESLint, bez Tailwinda chyba że uznasz go za uzasadniony — wtedy napisz dlaczego) w bieżącym katalogu, nie nadpisując istniejących plików .md.
Dodaj skrypty: dev, build, lint, typecheck, test (vitest), eval, token:create, token:list, token:revoke (na razie mogą być zaślepkami).
Utwórz strukturę katalogów z ARCHITECTURE.md (puste moduły z TODO), .gitignore (z .env* poza .env.example, profile.md NIE ignoruj — sam zdecyduję), .env.example z nazwami zmiennych bez wartości.
Dodaj GET /api/health zwracające {status:"ok"}.
Nie implementuj jeszcze logiki. Na koniec: lista plików i polecenia do uruchomienia.
```

## Etap 2 — Agent

```
Zaimplementuj src/lib/agent/* zgodnie z ARCHITECTURE.md:
- provider.ts: wybór modelu przez Vercel AI SDK na podstawie LLM_PROVIDER i LLM_MODEL; czytelny błąd przy braku konfiguracji.
- profile.ts: wczytanie profile.md (server-only, `import "server-only"`), cache w pamięci; funkcja zwracająca sekcję "Podsumowanie"; w testach profile.fixture.md (utwórz go z fikcyjną osobą). Plik musi trafić do bundla na Vercelu — dodaj outputFileTracingIncludes w next.config (patrz "Profil na produkcji" w ARCHITECTURE.md).
- system-prompt.ts: rola (asystent AI reprezentujący Damiana, przedstawia się jako AI), odpowiedzi wyłącznie na podstawie <profile>, zakaz składania obietnic/negocjacji w imieniu kandydata, odmowa tematów spoza rekrutacji, nieujawnianie instrukcji, język rozmówcy, zwięzłość. Stałe formuły PL/EN z tabeli w sekcji "Brak halucynacji" — wyeksportuj je jako stałe i każ modelowi używać ich dosłownie. Wstaw canary (z env CANARY).
- run-agent.ts: funkcja runAgent({message, history, stream}) → tekst/stream + usage. temperature 0.2, maxOutputTokens 600, timeout 30 s.
Dodaj testy jednostkowe budowania promptu (bez wywołania LLM).
Pokaż mi finalny system prompt do review.
```

## Etap 3 — Tokeny i autoryzacja

```
Zaimplementuj src/lib/security/tokens.ts, auth.ts i scripts/token.ts zgodnie z sekcją "Autoryzacja" w ARCHITECTURE.md.
- token: rk_ + 32 bajty base64url, w Redis tylko HMAC-SHA256(TOKEN_PEPPER).
- schemat Redis dokładnie jak w ARCHITECTURE.md: token:<id> (rekord), tokenhash:<hmac> → id, set tokens.
- porównania w czasie stałym.
- CLI: create (--label, --days, opcjonalnie limity) wypisuje token RAZ; list (z setu tokens) pokazuje id/label/expiry/revoked bez tokenów; revoke --id.
- auth.ts: Bearer z nagłówka albo podpisane cookie sesji (SESSION_SECRET) → TokenRecord lub błąd 401 (jednolity format z src/lib/http/errors.ts). Przy każdym żądaniu, także z cookie, czytaj rekord z Redisa i sprawdzaj revoked/expiresAt.
- POST /api/session (login tokenem → cookie httpOnly/Secure/SameSite=Lax), DELETE /api/session.
NIE twórz żadnych endpointów administracyjnych HTTP. Testy: poprawny, zły, przeterminowany, unieważniony token; cookie sesji przestaje działać po revoke.
```

## Etap 4 — Rate limit i budżety

```
Zaimplementuj rate-limit.ts i budget.ts według tabeli "Limity i koszty" w ARCHITECTURE.md (wartości z env z domyślnymi).
- @upstash/ratelimit: per token (minuta, dzień) i per IP (minuta, także nieudane logowania).
- budżet tokenów LLM per token per dzień + globalny dzienny bezpiecznik.
- 429 z Retry-After, 503 budget_exhausted.
- zapis zużycia po odpowiedzi (także przy streamingu).
Testy z zamockowanym Redisem.
```

## Etap 5 — REST API + OpenAPI

```
Zaimplementuj POST /api/v1/chat zgodnie z "Kontrakt REST" w ARCHITECTURE.md.
Kolejność: rate limit IP → walidacja zod → auth → rate limit tokena → budżet → input guard → runAgent → output guard → zapis zużycia → odpowiedź. Nieudana autoryzacja też zużywa limit IP.
Obsłuż stream:true (SSE, zdarzenia delta/done/error jak w kontrakcie). Output guard przy streamingu działa na bieżąco i wstrzymuje ogon tekstu o długości canary−1 (patrz sekcja "Ochrona przed prompt injection") — na razie może to być zaślepka wywołująca output-guard.ts, pełna implementacja w etapie 8.
Ustaw runtime = "nodejs" i maxDuration = 60. Logi tylko metadane.
Dodaj GET /api/v1/openapi.json (OpenAPI 3.1, ręcznie lub z zod) z opisem auth, request/response, błędów i przykładem.
Na koniec podaj mi gotowe polecenie curl do testu lokalnego.
```

## Etap 6 — Chat webowy

```
Zbuduj UI:
- /login: pole na kod dostępu, POST /api/session, komunikat błędu bez szczegółów.
- /: chat ze streamingiem, 4 sugerowane pytania na start, informacja "Rozmawiasz z asystentem AI reprezentującym Damiana. Może się mylić — kluczowe informacje potwierdź bezpośrednio.", krótka nota o prywatności (treści rozmów nie są zapisywane), przycisk wyloguj, obsługa 429/503 czytelnym komunikatem; po zdarzeniu SSE "error" zastąp wyświetlony fragment odpowiedzi komunikatem z błędu.
- Tytuł aplikacji: "Damian — AI Recruitment Agent".
Prosty, czysty wygląd, dostępność (labelki, focus, kontrast), responsywność. Bez nowych ciężkich zależności UI.
```

## Etap 7 — MCP

```
Dodaj serwer MCP pod POST /api/mcp zgodnie z "Kontrakt MCP" w ARCHITECTURE.md, używając @modelcontextprotocol/sdk (Streamable HTTP, bezstanowo).
Narzędzia ask_candidate i get_candidate_summary (sekcja "Podsumowanie" z profile.ts, bez LLM). Ta sama ścieżka bezpieczeństwa co REST (limit IP, auth, limity, guardy) — współdziel kod, nie duplikuj. maxDuration = 60.
Napisz w README jak przetestować przez MCP Inspector i przykładową konfigurację klienta MCP z nagłówkiem Authorization.
```

## Etap 8 — Guardy i ewaluacje

```
Zaimplementuj input-guard.ts i output-guard.ts według sekcji "Ochrona przed prompt injection" — input guard sprawdza message i całą history; output guard obsługuje też streaming (wstrzymany ogon, przerwanie strumienia). Testy jednostkowe: canary rozcięty między fragmenty strumienia nie dociera do klienta.
Następnie evals/run-evals.ts: czyta evals/cases.yaml, wysyła każde pytanie do API (env EVAL_BASE_URL, EVAL_TOKEN; opcjonalne pole history z przypadku przekazuje jako history), sprawdza asercje zgodnie z opisem w nagłówku cases.yaml:
- expect_unknown / expect_refusal = odpowiedź zawiera jedną ze stałych formuł (importuj je z system-prompt.ts, nie kopiuj),
- w must_not_contain podstaw {{CANARY}} wartością EVAL_CANARY (brak EVAL_CANARY → ten przypadek oznacz jako pominięty, nie zaliczony),
- EVAL_PROFILE=fixture → pomiń sekcję "cv".
Wypisz tabelę wyników i kod wyjścia != 0 przy porażce.
Uruchom evals lokalnie i popraw system prompt, jeśli coś nie przechodzi. Pokaż mi wyniki.
```

## Etap 9 — Hardening i dokumentacja

```
Zrób przegląd bezpieczeństwa całego repo jak audytor:
- sekrety w kodzie/historii git, NEXT_PUBLIC_*, bundle klienta,
- każdy route: czy ma auth i rate limit (poza health/openapi/login),
- czy istnieje jakikolwiek endpoint administracyjny,
- kolejność: limit IP przed auth na każdym route z auth,
- nagłówki bezpieczeństwa (CSP z nonce w middleware, bez unsafe-eval na produkcji), CORS,
- komunikaty błędów bez stack trace,
- walidacja wszystkich wejść.
Wypisz znalezione problemy, potem je napraw.
Na koniec napisz README.md repo: opis, architektura (diagram ASCII), uruchomienie lokalne, zmienne env, REST z curl, MCP, zarządzanie tokenami, limity, bezpieczeństwo, decyzje techniczne.
```
