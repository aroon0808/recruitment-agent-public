import { connection } from "next/server";
import { LoginForm } from "./login-form";

export default async function Page() {
  await connection(); // render per request so the CSP nonce can be applied
  return <LoginForm />;
}
