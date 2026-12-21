import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth-screen";
import { FORGOT_PASSWORD_NOTE } from "@/lib/auth/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPasswordPage() {
  return (
    <AuthScreen title="Forgot password?" footer={<a href="/sign-in">Back to sign in</a>}>
      <p className="auth-quiet">{FORGOT_PASSWORD_NOTE}</p>
    </AuthScreen>
  );
}
