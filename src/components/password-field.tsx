"use client";

import { useState } from "react";

export function PasswordField({
  id,
  name,
  label,
  autoComplete,
  describedBy,
  invalid,
  minLength,
  maxLength,
}: {
  id: string;
  name: string;
  label: string;
  autoComplete: "current-password" | "new-password";
  describedBy?: string;
  invalid?: boolean;
  minLength?: number;
  maxLength?: number;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <div className="password-field">
        <input
          id={id}
          name={name}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          required
          minLength={minLength}
          maxLength={maxLength}
          className="input"
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
        />
        <button type="button" className="btn btn-secondary password-toggle" aria-controls={id} onClick={() => setVisible((current) => !current)}>
          {visible ? "Hide" : "Show"}
        </button>
      </div>
    </div>
  );
}
