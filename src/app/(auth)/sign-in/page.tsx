import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth-screen";
import { SignInForm } from "@/components/sign-in-form";
import { authConfig, signInClosedMessage } from "@/lib/auth/config";
import { EMAIL_SIGN_IN_DISABLED } from "@/lib/auth/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const params = await searchParams;
  const config = authConfig(process.env);
  const notice = params.error === "email-disabled" ? EMAIL_SIGN_IN_DISABLED : null;
  const closed = config.ok ? null : signInClosedMessage(config.missing);
  return (
    <AuthScreen
      title="Sign in"
      footer={<a href="/sign-up">Don&apos;t have an account? Create one</a>}
    >
      {notice ? (
        <p className="alert alert-error" role="alert">
          {notice}
        </p>
      ) : null}
      {closed ? (
        <p className="alert alert-error" role="alert">
          {closed}
        </p>
      ) : (
        <SignInForm />
      )}
    </AuthScreen>
  );
}
