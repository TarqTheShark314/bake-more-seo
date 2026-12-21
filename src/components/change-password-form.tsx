"use client";

import { useActionState } from "react";
import { changePasswordAction, type AccountFormState } from "@/app/actions/account";
import { PasswordField } from "@/components/password-field";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/auth/constants";

const initial: AccountFormState = { error: null, message: null };

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState(changePasswordAction, initial);
  const invalid = Boolean(state.error);
  return (
    <form action={action} className="auth-form">
      <PasswordField id="current" name="current" label="Current password" autoComplete="current-password" invalid={invalid} />
      <PasswordField
        id="password"
        name="password"
        label="New password"
        autoComplete="new-password"
        invalid={invalid}
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
      />
      <PasswordField
        id="confirm"
        name="confirm"
        label="Confirm new password"
        autoComplete="new-password"
        invalid={invalid}
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
      />
      {state.error ? (
        <p className="alert alert-error" role="alert">
          {state.error}
        </p>
      ) : null}
      {state.message ? (
        <p className="alert alert-info" role="status">
          {state.message}
        </p>
      ) : null}
      <button className="btn btn-primary" type="submit" disabled={pending}>
        {pending ? "Saving…" : "Update password"}
      </button>
    </form>
  );
}
