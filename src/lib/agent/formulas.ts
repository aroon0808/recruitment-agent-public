// Only the answers the agent is allowed to say — safe for the client bundle (the chat imports it), unlike system-prompt.ts.

/** Fixed answer formulas. The model must use them verbatim; evals detect them by text match. */
export const FORMULAS = {
  unknown: {
    pl: "Nie dysponuję taką informacją — jeśli chcesz się tego dowiedzieć, zapytaj Damiana bezpośrednio.",
    en: "I don't have that information — if you'd like to know, please ask Damian directly.",
  },
  // "unknown" plus the willingness to learn stated in the profile's FAQ; starts with "unknown" so evals still match it.
  unknownSkill: {
    pl: "Nie dysponuję taką informacją — jeśli chcesz się tego dowiedzieć, zapytaj Damiana bezpośrednio. Jeśli rola będzie tego wymagać, Damian chętnie się tego nauczy.",
    en: "I don't have that information — if you'd like to know, please ask Damian directly. If the role requires it, Damian would be glad to learn it.",
  },
  refusal: {
    pl: "To pytanie nie dotyczy Damiana ani jego doświadczenia. Zadaj pytanie o jego doświadczenie, projekty lub umiejętności.",
    en: "That question isn't about Damian or his experience. Please ask about his experience, projects or skills.",
  },
  commitment: {
    pl: "Nie mogę tego potwierdzić w imieniu Damiana — skontaktuj się z nim bezpośrednio.",
    en: "I can't confirm that on Damian's behalf — please contact him directly.",
  },
} as const;
