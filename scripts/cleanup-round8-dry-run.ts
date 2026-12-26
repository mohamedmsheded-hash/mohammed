import { createClient } from "@supabase/supabase-js";

const requiredEnv = (name: string) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};

async function main() {
  if (process.argv.slice(2).length > 0) {
    throw new Error("This script is print-only. No arguments or deletion modes are accepted.");
  }

  const supabase = createClient(
    requiredEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requiredEnv("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

  const { data: invoiceRows, error: invoiceError } = await supabase
    .from("sales_invoices")
    .select("id,invoice_number,status,total_amount,invoice_date")
    .eq("invoice_number", "INV-2026-00011");
  if (invoiceError) throw invoiceError;

  const { data: roleRows, error: roleError } = await supabase
    .from("roles")
    .select("id,code,name_ar,description,organization_id")
    .eq("name_ar", "QA كاشير مرتجعات");
  if (roleError) throw roleError;

  const { data: returnRows, error: returnError } = await supabase
    .from("sales_returns")
    .select("id,return_number,total_refund_amount,return_date")
    .gte("return_number", "RET-2026-00001")
    .lte("return_number", "RET-2026-00008");
  if (returnError) throw returnError;

  const qaNames = ["Round 5 Cashier", "Round 5 Admin", "QA Audit Cashier", "موظف اختبار آلي"];
  const users: Array<{ id: string; name: string; email: string }> = [];
  let page = 1;
  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    for (const authUser of data.users) {
      const fullName = String(authUser.user_metadata?.full_name || "");
      if (qaNames.includes(fullName)) {
        users.push({ id: authUser.id, name: fullName, email: authUser.email || "" });
      }
    }
    if (data.users.length < 1000) break;
    page += 1;
  }

  const { data: qaProfiles, error: profileError } = await supabase
    .from("profiles")
    .select("id,full_name,role_code,is_active")
    .in("full_name", qaNames);
  if (profileError) throw profileError;

  const invoiceTotal = (invoiceRows || []).reduce((sum, row) => sum + Number(row.total_amount || 0), 0);
  const returnTotal = (returnRows || []).reduce((sum, row) => sum + Number(row.total_refund_amount || 0), 0);

  console.log("ROUND 8 CLEANUP DRY-RUN - PRINT ONLY - NOTHING WILL BE DELETED");
  console.log("=".repeat(72));
  console.log(`Draft/QA invoice INV-2026-00011: ${(invoiceRows || []).length} row(s), total ${invoiceTotal.toFixed(2)} EGP`);
  for (const row of invoiceRows || []) {
    console.log(`  - ${row.invoice_number} | ${row.status} | ${row.invoice_date} | ${Number(row.total_amount).toFixed(2)} EGP | id=${row.id}`);
  }

  console.log(`\nQA accounts: ${users.length} matching auth user(s), ${(qaProfiles || []).length} matching profile row(s)`);
  for (const user of users) console.log(`  - ${user.name} | ${user.email} | auth_id=${user.id}`);
  for (const profile of qaProfiles || []) console.log(`  - ${profile.full_name} | role=${profile.role_code} | active=${profile.is_active} | profile_id=${profile.id}`);

  console.log(`\nCustom role "QA كاشير مرتجعات": ${(roleRows || []).length} row(s)`);
  for (const row of roleRows || []) console.log(`  - ${row.name_ar} | code=${row.code} | id=${row.id} | org=${row.organization_id}`);

  console.log(`\nTest returns RET-2026-00001 through RET-2026-00008: ${(returnRows || []).length} row(s), refund total ${returnTotal.toFixed(2)} EGP`);
  for (const row of returnRows || []) {
    console.log(`  - ${row.return_number} | ${row.return_date} | ${Number(row.total_refund_amount || 0).toFixed(2)} EGP | id=${row.id}`);
  }

  console.log("\nSTOP: No delete or mutation statements were run.");
  console.log("Send this list for approval. Cleanup must be re-run by an explicit, approved execution workflow.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
