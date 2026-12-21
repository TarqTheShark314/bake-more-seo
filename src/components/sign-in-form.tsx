"use client";

import { useActionState } from "react";
import { signInWithPasswordAction, type AuthFormState } from "@/app/actions/auth";
import { PasswordField } from "@/components/password-field";

const initial: AuthFormState = { error: null, email: "" };

export function SignInForm() {
  const [state, action, pending] = useActionState(signInWithPasswordAction, initial);
  return (
    <form action={action} className="auth-form">
      <div>
        <label className="label" htmlFor="email">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          defaultValue={state.email}
          className="input"
          aria-invalid={state.error ? true : undefined}
        />
      </div>
      <PasswordField id="password" name="password" label="Password" autoComplete="current-password" invalid={Boolean(state.error)} />
      <p className="auth-forgot">
        <a href="/forgot-password">Forgot password?</a>
      </p>
      {state.error ? (
        <p className="alert alert-error" role="alert">
          {state.error}
        </p>
      ) : null}
      <button className="btn btn-primary" type="submit" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
