"use client";

import { useActionState } from "react";
import { createAccountAction, type AuthFormState } from "@/app/actions/auth";
import { PasswordField } from "@/components/password-field";
import { AGENCY_EMAIL_DOMAINS } from "@/lib/auth/allowlist";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/auth/constants";

const initial: AuthFormState = { error: null, email: "" };
const RULES_ID = "password-rules";
const DOMAIN_HINT_ID = "email-domain";
const domains = AGENCY_EMAIL_DOMAINS.map((domain) => `@${domain}`).join(" or ");

export function SignUpForm() {
  const [state, action, pending] = useActionState(createAccountAction, initial);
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
          aria-describedby={DOMAIN_HINT_ID}
          aria-invalid={state.error ? true : undefined}
        />
        <p id={DOMAIN_HINT_ID} className="hint">
          Use your {domains} email.
        </p>
      </div>
      <PasswordField
        id="password"
        name="password"
        label="Password"
        autoComplete="new-password"
        describedBy={RULES_ID}
        invalid={Boolean(state.error)}
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
      />
      <PasswordField
        id="confirm"
        name="confirm"
        label="Confirm password"
        autoComplete="new-password"
        describedBy={RULES_ID}
        invalid={Boolean(state.error)}
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
      />
      <p id={RULES_ID} className="auth-quiet">
        Use 12 to 128 characters. The password is normalized before it is saved, and common passwords are rejected.
      </p>
      {state.error ? (
        <p className="alert alert-error" role="alert">
          {state.error}
        </p>
      ) : null}
      <button className="btn btn-primary" type="submit" disabled={pending}>
        {pending ? "Creating account…" : "Create account"}
      </button>
    </form>
  );
}
