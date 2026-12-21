import { ChangePasswordForm } from "@/components/change-password-form";
import { PageHeader } from "@/components/page-header";
import { getAuthStore } from "@/lib/auth/current";
import { requireUser } from "@/lib/auth/guard";
import { isAuthSchemaGap } from "@/lib/auth/schema-error";
import { PASSWORD_MIGRATION_ERROR } from "@/lib/auth/service";

export const dynamic = "force-dynamic";

export const metadata = { title: "Account" };

export default async function AccountPage() {
  const user = await requireUser();
  let hasPassword = false;
  let migrationError: string | null = null;
  try {
    const row = await getAuthStore().readUserForPassword(user.email);
    hasPassword = Boolean(row?.passwordHash);
  } catch (error) {
    if (!isAuthSchemaGap(error)) throw error;
    migrationError = PASSWORD_MIGRATION_ERROR;
  }
  return (
    <div className="space-y-4">
      <PageHeader title="Account" description={user.email} />
      {migrationError ? (
        <p className="alert alert-error" role="alert">
          {migrationError}
        </p>
      ) : hasPassword ? (
        <section className="card auth-card">
          <h2>Change password</h2>
          <p className="auth-quiet">Changing the password signs out every other session. This browser stays signed in.</p>
          <ChangePasswordForm />
        </section>
      ) : (
        <p className="auth-quiet">
          This account has no password yet. <a href="/sign-up">Create an account</a>.
        </p>
      )}
    </div>
  );
}
