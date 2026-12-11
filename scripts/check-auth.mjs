// Read-only probe. Never creates users or sends email.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
if (!url || !key?.startsWith("sb_publishable_"))
  throw new Error(
    "Public Supabase configuration is missing. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to the current project.",
  );
let response;
try {
  response = await fetch(`${url}/auth/v1/settings`, {
    headers: { apikey: key },
    signal: AbortSignal.timeout(15000),
  });
} catch (error) {
  // A deleted or paused project has no DNS record. Keep the check fail-closed
  // and name the likely cause instead of reporting a bare fetch failure.
  const code =
    error?.cause?.code ?? error?.code ?? error?.cause?.errno ?? undefined;
  const reason =
    code === "ENOTFOUND" || code === "EAI_AGAIN"
      ? `DNS lookup failed (${code}). The Supabase project host does not resolve; it may be paused, deleted, or renamed. Set the repository variables NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to the current project.`
      : error?.name === "TimeoutError"
        ? "Supabase settings request timed out. Check the network and the project URL."
        : `Supabase settings request failed: ${error?.message ?? error}`;
  throw new Error(reason);
}
if (!response.ok)
  throw new Error(`Supabase settings request failed: HTTP ${response.status}`);
const settings = await response.json();
if (!settings.external?.email || settings.mailer_autoconfirm !== false)
  throw new Error("Email provider or Confirm Email is not enabled");
console.log(
  "Supabase accepted the publishable key; Email provider and Confirm Email are enabled.",
);
