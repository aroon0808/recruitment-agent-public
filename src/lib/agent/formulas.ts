// Only the answers the agent is allowed to say — safe for the client bundle (the chat imports it), unlike system-prompt.ts.

/** Fixed answer formulas. The model must use them verbatim; evals detect them by text match. */
export const FORMULAS = {
  unknown: {
    pl: "Nie dysponuję taką informacją — jeśli chcesz się tego dowiedzieć, zapytaj Damiana bezpośrednio.",
    en: "I don't have that information — if you'd like to know, please ask Damian directly.",
  },
  // Not "I don't have that information": the agent goes on to answer (willing to learn, closest experience), which would contradict it.
  unknownSkill: {
    pl: "Profil Damiana o tym nie wspomina. Damian jest gotów się tego nauczyć, jeśli rola będzie tego wymagać.",
    en: "Damian's profile doesn't mention that. If the role requires it, Damian would be glad to learn it.",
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
