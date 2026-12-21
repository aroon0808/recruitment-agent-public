import { FORMULAS } from "@/lib/agent/formulas";

/** Language of an "unknown" answer (model may swap ’ for '), or null for any other answer. */
export function unknownLanguage(answer: string): "pl" | "en" | null {
  const text = answer.toLowerCase().replace(/[‘’ʼ]/g, "'");
  const says = (formula: string) => text.includes(formula.split(/ — |\. /)[0].toLowerCase());
  const { unknown, unknownSkill } = FORMULAS;
  if (says(unknown.pl) || says(unknownSkill.pl)) return "pl";
  if (says(unknown.en) || says(unknownSkill.en)) return "en";
  return null;
}

/** Opens the visitor's mail app with the question pre-filled; nothing is stored by the server. */
export function mailtoLink(email: string, question: string, lang: "pl" | "en"): string {
  const subject = lang === "pl" ? "Pytanie od rekrutera (agent AI)" : "Question from a recruiter (AI agent)";
  const body =
    lang === "pl"
      ? `Cześć Damian,\n\nTwój agent AI nie znał odpowiedzi na moje pytanie:\n\n„${question}”\n\n`
      : `Hi Damian,\n\nyour AI agent didn't know the answer to my question:\n\n"${question}"\n\n`;
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
