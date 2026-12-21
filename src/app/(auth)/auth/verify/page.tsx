import type { Metadata } from "next";
import { EMAIL_SIGN_IN_DISABLED } from "@/lib/auth/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Email sign-in is disabled", referrer: "no-referrer" };

export default function VerifyPage() {
  return (
    <section className="card auth-card">
      <h1>Email sign-in is disabled</h1>
      <p className="auth-quiet">{EMAIL_SIGN_IN_DISABLED}</p>
      <p className="auth-quiet auth-switch">
        <a href="/sign-in">Go to sign in</a>
      </p>
    </section>
  );
}
