"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { authConfig } from "@/lib/auth/config";
import { clientIp, cookieSecure, sameOriginPost, sessionCookie } from "@/lib/auth/cookie";
import { canonicalRedirectForHeaders } from "@/lib/auth/policy";
import { claimPassword, signInWithPassword } from "@/lib/auth/service";

export type AuthFormState = { error: string | null; email: string };

function submittedEmail(formData: FormData): string {
  const value = formData.get("email");
  return typeof value === "string" ? value : "";
}

async function begin(pathname: "/sign-in" | "/sign-up"): Promise<{ error: string } | { headerStore: Awaited<ReturnType<typeof headers>> }> {
  const headerStore = await headers();
  const config = authConfig(process.env);
  if (config.ok) {
    const dest = canonicalRedirectForHeaders({ pathname, headerStore, authUrl: config.url });
    if (dest) redirect(dest);
  }
  if (!sameOriginPost(headerStore, config.ok ? config.url : null)) return { error: "Sign-in could not be completed." };
  return { headerStore };
}

async function finish(headerStore: Awaited<ReturnType<typeof headers>>, sessionToken: string): Promise<never> {
  const config = authConfig(process.env);
  const secure = cookieSecure(`${headerStore.get("x-forwarded-proto") ?? "https"}://placeholder.invalid`, config.ok ? config.url : null);
  const cookie = sessionCookie(sessionToken, secure);
  const jar = await cookies();
  jar.set(cookie.name, cookie.value, cookie.options);
  redirect("/");
}

export async function signInWithPasswordAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = submittedEmail(formData);
  const started = await begin("/sign-in");
  if ("error" in started) return { error: started.error, email };
  const result = await signInWithPassword({
    email,
    password: String(formData.get("password") ?? ""),
    ip: clientIp(started.headerStore),
    now: Date.now(),
  });
  if (!result.ok) return { error: result.error, email };
  return finish(started.headerStore, result.sessionToken);
}

export async function createAccountAction(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = submittedEmail(formData);
  const started = await begin("/sign-up");
  if ("error" in started) return { error: started.error, email };
  const result = await claimPassword({
    email,
    password: String(formData.get("password") ?? ""),
    confirm: String(formData.get("confirm") ?? ""),
    ip: clientIp(started.headerStore),
    now: Date.now(),
  });
  if (!result.ok) return { error: result.error, email };
  return finish(started.headerStore, result.sessionToken);
}
