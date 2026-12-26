import { readFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

async function loadLocalEnvironment() {
  try {
    const envText = await readFile(path.resolve(process.cwd(), ".env.local"), "utf8");
    for (const line of envText.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!match || process.env[match[1]]) continue;
      process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

const requiredEnv = (name: string) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};

async function main() {
  await loadLocalEnvironment();
  if (process.argv.slice(2).join(" ") !== "--execute-confirmed-round9") {
    throw new Error("Refusing cleanup. Pass exactly --execute-confirmed-round9 to execute this approved cleanup.");
  }

  const supabase = createClient(
    requiredEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requiredEnv("SUPABASE_SERVICE_ROLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } }
  );

  const { data: invoicesBefore, error: invoiceBeforeError } = await supabase
    .from("sales_invoices")
    .select("id,invoice_number,status,total_amount,invoice_date")
    .eq("invoice_number", "INV-2026-00011");
  if (invoiceBeforeError) throw invoiceBeforeError;

  const qaNames = ["Round 5 Cashier", "Round 5 Admin", "QA Audit Cashier", "موظف اختبار آلي"];
  const { data: profilesBefore, error: profileBeforeError } = await supabase
    .from("profiles")
    .select("id,full_name,role_code,is_active")
    .in("full_name", qaNames);
  if (profileBeforeError) throw profileBeforeError;

  const authUsersBefore: Array<{ id: string; name: string; email: string }> = [];
  let page = 1;
  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    for (const authUser of data.users) {
      const fullName = String(authUser.user_metadata?.full_name || "");
      if (qaNames.includes(fullName)) authUsersBefore.push({ id: authUser.id, name: fullName, email: authUser.email || "" });
    }
    if (data.users.length < 1000) break;
    page += 1;
  }

  const { data: rolesBefore, error: roleBeforeError } = await supabase
    .from("roles")
    .select("id,code,name_ar,organization_id")
    .eq("name_ar", "QA كاشير مرتجعات");
  if (roleBeforeError) throw roleBeforeError;

  const { data: returnsBefore, error: returnBeforeError } = await supabase
    .from("sales_returns")
    .select("id,return_number,total_refund_amount,return_date,original_invoice_id")
    .gte("return_number", "RET-2026-00001")
    .lte("return_number", "RET-2026-00009");
  if (returnBeforeError) throw returnBeforeError;

  console.log("ROUND 9 APPROVED CLEANUP - BEFORE");
  console.log(`draft INV-2026-00011: ${(invoicesBefore || []).length}`);
  console.log(`QA profiles: ${(profilesBefore || []).length}`);
  console.log(`QA auth users: ${authUsersBefore.length}`);
  console.log(`QA كاشير مرتجعات roles: ${(rolesBefore || []).length}`);
  console.log(`test returns RET-2026-00001 through RET-2026-00009: ${(returnsBefore || []).length}`);

  const returnIds = (returnsBefore || []).map((row) => row.id);
  if (returnIds.length > 0) {
    const { data: returnLines, error: linesError } = await supabase
      .from("sales_return_lines")
      .select("sales_return_id,target_warehouse_id,product_id,returned_quantity,historical_unit_cost")
      .in("sales_return_id", returnIds);
    if (linesError) throw linesError;

    await supabase.from("cash_movements").delete().in("source_doc_id", returnIds);
    await supabase.from("stock_movements").delete().eq("source_doc_type", "SALES_RETURN").in("source_doc_id", returnIds);
    await supabase.from("audit_logs").delete().eq("entity_name", "sales_returns").in("entity_id", returnIds);

    for (const line of returnLines || []) {
      await supabase
        .from("inventory_cost_layers")
        .delete()
        .eq("warehouse_id", line.target_warehouse_id)
        .eq("product_id", line.product_id)
        .eq("initial_qty", line.returned_quantity)
        .eq("remaining_qty", line.returned_quantity)
        .eq("purchase_unit_price", line.historical_unit_cost);
    }

    const { error: returnLinesDeleteError } = await supabase.from("sales_return_lines").delete().in("sales_return_id", returnIds);
    if (returnLinesDeleteError) throw returnLinesDeleteError;
    const { error: returnsDeleteError } = await supabase.from("sales_returns").delete().in("id", returnIds);
    if (returnsDeleteError) throw returnsDeleteError;
  }

  const roleIds = (rolesBefore || []).map((row) => row.id);
  if (roleIds.length > 0) {
    const { error } = await supabase.from("roles").delete().in("id", roleIds);
    if (error) throw error;
  }

  for (const profile of profilesBefore || []) {
    const { error } = await supabase.from("profiles").delete().eq("id", profile.id);
    if (error) throw error;
  }

  for (const authUser of authUsersBefore) {
    const { error } = await supabase.auth.admin.deleteUser(authUser.id);
    if (error) throw error;
  }

  for (const invoice of invoicesBefore || []) {
    await supabase.from("cost_allocations").delete().in("sales_invoice_line_id", (
      await supabase.from("sales_invoice_lines").select("id").eq("sales_invoice_id", invoice.id)
    ).data?.map((line) => line.id) || []);
    await supabase.from("sales_invoice_lines").delete().eq("sales_invoice_id", invoice.id);
    await supabase.from("stock_movements").delete().eq("source_doc_type", "SALES_INVOICE").eq("source_doc_id", invoice.id);
    await supabase.from("receipts").delete().eq("source_doc_type", "SALES_INVOICE").eq("source_doc_id", invoice.id);
    await supabase.from("sales_invoices").delete().eq("id", invoice.id);
  }

  const { data: invoicesAfter } = await supabase.from("sales_invoices").select("id,invoice_number").eq("invoice_number", "INV-2026-00011");
  const { data: profilesAfter } = await supabase.from("profiles").select("id,full_name").in("full_name", qaNames);
  const { data: rolesAfter } = await supabase.from("roles").select("id,code").eq("name_ar", "QA كاشير مرتجعات");
  const { data: returnsAfter } = await supabase.from("sales_returns").select("id,return_number").gte("return_number", "RET-2026-00001").lte("return_number", "RET-2026-00009");

  let authUsersAfter = 0;
  page = 1;
  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    authUsersAfter += data.users.filter((authUser) => qaNames.includes(String(authUser.user_metadata?.full_name || ""))).length;
    if (data.users.length < 1000) break;
    page += 1;
  }

  console.log("ROUND 9 APPROVED CLEANUP - AFTER");
  console.log(`draft INV-2026-00011: ${(invoicesAfter || []).length}`);
  console.log(`QA profiles: ${(profilesAfter || []).length}`);
  console.log(`QA auth users: ${authUsersAfter}`);
  console.log(`QA كاشير مرتجعات roles: ${(rolesAfter || []).length}`);
  console.log(`test returns RET-2026-00001 through RET-2026-00009: ${(returnsAfter || []).length}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
