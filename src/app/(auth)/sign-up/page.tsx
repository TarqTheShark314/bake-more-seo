import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth-screen";
import { SignUpForm } from "@/components/sign-up-form";
import { authConfig, signInClosedMessage } from "@/lib/auth/config";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Create account" };

export default function SignUpPage() {
  const config = authConfig(process.env);
  const closed = config.ok ? null : signInClosedMessage(config.missing);
  return (
    <AuthScreen title="Create account" footer={<a href="/sign-in">Already have an account? Sign in</a>}>
      {closed ? (
        <p className="alert alert-error" role="alert">
          {closed}
        </p>
      ) : (
        <SignUpForm />
      )}
    </AuthScreen>
  );
}
