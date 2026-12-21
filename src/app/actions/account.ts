"use server";

import { cookies } from "next/headers";
import { requireUser } from "@/lib/auth/guard";
import { SESSION_COOKIE } from "@/lib/auth/constants";
import { changePassword } from "@/lib/auth/service";

export type AccountFormState = { error: string | null; message: string | null };

export async function changePasswordAction(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  await requireUser();
  const next = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (next !== confirm) return { error: "Those passwords do not match.", message: null };
  const jar = await cookies();
  const result = await changePassword({
    sessionToken: jar.get(SESSION_COOKIE)?.value ?? null,
    currentPassword: String(formData.get("current") ?? ""),
    nextPassword: next,
    now: Date.now(),
  });
  if (!result.ok) return { error: result.error, message: null };
  return { error: null, message: "Password updated. Other sessions were signed out." };
}
