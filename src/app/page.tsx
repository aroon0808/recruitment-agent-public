import { connection } from "next/server";
import { Chat } from "./chat";

export default async function Page() {
  await connection(); // render per request so the CSP nonce can be applied
  // Shown only to logged-in users (the proxy redirects others), for the "ask Damian by email" link.
  const email = process.env.CONTACT_EMAIL?.trim();
  // The model picker only makes sense when a second (basic) model is configured.
  const modelChoice = Boolean(process.env.LLM_FALLBACK_MODEL);
  return <Chat modelChoice={modelChoice} contactEmail={email && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email) ? email : undefined} />;
}
