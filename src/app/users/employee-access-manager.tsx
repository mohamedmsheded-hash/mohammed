"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { KeyRound, Pencil, Plus, Power, Printer, QrCode, Search, ShieldCheck, Trash2, Users, Wallet, Warehouse, X } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { NumericInput } from "@/components/ui/numeric-input";
import { QrCodeSvg } from "@/components/ui/qr-code";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency, formatDate, roundMoney } from "@/lib/utils";
import { formatEmployeeDisplayName } from "@/lib/arabic";
import { useRealtimeRefresh } from "@/lib/supabase/realtime";
import {
  recordEmployeeLedgerAction,
  updateEmployeeCompensationAction,
} from "@/server/actions/employees";
import {
  checkEmployeeDeletionStatus,
  createUserProfile,
  deleteEmployeeAccount,
  deleteRoleDefinition,
  getEmployeeManagementData,
  saveRoleDefinition,
  setEmployeeActive,
  updateEmployeeDetails,
  updateEmployeePassword,
  updateEmployeePermissions,
  type EmployeeDeletionCheck,
} from "@/server/actions/users";
import { permissionDefinitions } from "@/lib/auth/permissions";

type PermissionMap = Record<string, boolean>;
type Role = {
  id: string;
  code: string;
  name_ar: string;
  description: string | null;
  is_system: boolean;
  permissions_json: PermissionMap;
};
type Employee = {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  national_id: string | null;
  branch_id: string | null;
  branch_name: string;
  role_code: string;
  max_discount_pct: number;
  base_salary?: number;
  commission_rate?: number;
  current_balance?: number;
  job_title?: string | null;
  is_active: boolean;
  permissions_json: PermissionMap;
  effective_permissions_json: PermissionMap;
  warehouses: Array<{ id: string; name: string }>;
};
type Option = { id: string; name_ar: string };

const allPermissions = (): PermissionMap => Object.fromEntries(permissionDefinitions.map(({ code }) => [code, false]));
const groupedPermissions = permissionDefinitions.reduce<Record<string, typeof permissionDefinitions>>((groups, permission) => {
  (groups[permission.group] ||= []).push(permission);
  return groups;
}, {});

export default function EmployeeAccessManager() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [branches, setBranches] = useState<Option[]>([]);
  const [warehouses, setWarehouses] = useState<Option[]>([]);
  const [organizationId, setOrganizationId] = useState("");
  const [adminDisplayName, setAdminDisplayName] = useState("");
  const [branchDefault, setBranchDefault] = useState("");
  const [actingRoleCode, setActingRoleCode] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"employees" | "roles">("employees");
  const [employeeTarget, setEmployeeTarget] = useState<Employee | null | "new">(null);
  const [employeeQrSelection, setEmployeeQrSelection] = useState("");
  const [employeeQrTarget, setEmployeeQrTarget] = useState<Employee | null>(null);
  const [permissionTarget, setPermissionTarget] = useState<Employee | null>(null);
  const [employeePermissions, setEmployeePermissions] = useState<PermissionMap>({});
  const [roleTarget, setRoleTarget] = useState<Role | null | "new">(null);
  const [roleName, setRoleName] = useState("");
  const [roleDescription, setRoleDescription] = useState("");
  const [rolePermissions, setRolePermissions] = useState<PermissionMap>({});
  const [phoneFieldError, setPhoneFieldError] = useState("");
  const [deleteCheckingId, setDeleteCheckingId] = useState<string | null>(null);
  const [deleteDialog, setDeleteDialog] = useState<{ employee: Employee; check: EmployeeDeletionCheck } | null>(null);
  const [accountTarget, setAccountTarget] = useState<Employee | null>(null);
  const [accountEntries, setAccountEntries] = useState<any[]>([]);
  const [accountCashboxes, setAccountCashboxes] = useState<Array<{ id: string; name_ar: string; current_balance: number }>>([]);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState("");
  const [compSalary, setCompSalary] = useState(0);
  const [compCommission, setCompCommission] = useState(0);
  const [compJobTitle, setCompJobTitle] = useState("");
  const [ledgerType, setLedgerType] = useState<"SALARY" | "ADVANCE" | "COMMISSION" | "DEDUCTION" | "SETTLEMENT">("SALARY");
  const [ledgerAmount, setLedgerAmount] = useState(0);
  const [ledgerDate, setLedgerDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [ledgerCashboxId, setLedgerCashboxId] = useState("");
  const [ledgerNotes, setLedgerNotes] = useState("");
  const [form, setForm] = useState({
    full_name: "", email: "", password: "", phone: "", national_id: "", branch_id: "",
    role_code: "", max_discount_pct: 0, warehouse_ids: [] as string[],
  });

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await getEmployeeManagementData();
      setOrganizationId(data.organizationId);
      setAdminDisplayName(data.adminDisplayName || "");
      setActingRoleCode(data.actingRoleCode);
      setBranches(data.branches);
      setWarehouses(data.warehouses);
      setBranchDefault(data.defaultBranchId || data.branches[0]?.id || "");
      const supabase = createClient();
      const [{ data: finProfiles }, { data: boxes }] = await Promise.all([
        supabase.from("profiles").select("id,job_title,base_salary,commission_rate,current_balance").eq("organization_id", data.organizationId),
        supabase.from("cashboxes").select("id,name_ar,current_balance").eq("organization_id", data.organizationId).eq("is_active", true).order("name_ar"),
      ]);
      const finMap = new Map((finProfiles || []).map((p: any) => [p.id, p]));
      setEmployees((data.users as Employee[]).map((u) => {
        const fp = finMap.get(u.id);
        return {
          ...u,
          job_title: fp?.job_title || null,
          base_salary: Number(fp?.base_salary || 0),
          commission_rate: Number(fp?.commission_rate || 0),
          current_balance: Number(fp?.current_balance || 0),
        };
      }));
      setAccountCashboxes((boxes || []) as any[]);
      if (boxes?.[0] && !ledgerCashboxId) setLedgerCashboxId(boxes[0].id);
      setRoles(data.roles as Role[]);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذر تحميل بيانات الإدارة");
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useRealtimeRefresh(
    ["profiles", "roles", "permissions", "role_permissions", "user_roles", "user_warehouse_access", "branches", "warehouses"],
    () => load(true),
    () => !employeeTarget && !permissionTarget && !roleTarget && !saving
  );

  useEffect(() => { void load(); }, []);

  const displayEmp = (employee: Pick<Employee, "full_name" | "role_code" | "job_title">) =>
    formatEmployeeDisplayName({
      fullName: employee.full_name,
      roleCode: employee.role_code,
      jobTitle: employee.job_title,
      fallbackArabicName: adminDisplayName,
      includeHandleHint: true,
    });

  const visibleEmployees = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return employees.filter((employee) => !term || [employee.full_name, employee.phone || "", employee.role_code, displayEmp(employee).primary].some((value) => value.toLocaleLowerCase().includes(term)));
  }, [employees, query, adminDisplayName]);

  const openEmployeeAccount = async (employee: Employee) => {
    setAccountTarget(employee);
    setAccountError("");
    setCompJobTitle(employee.job_title || "");
    setCompSalary(roundMoney(employee.base_salary));
    setCompCommission(roundMoney(employee.commission_rate));
    setLedgerType("SALARY");
    setLedgerAmount(0);
    setLedgerNotes("");
    setAccountLoading(true);
    const supabase = createClient();
    const { data, error: ledgerErr } = await supabase
      .from("employee_ledger_entries")
      .select("*, cashbox:cashboxes(name_ar)")
      .eq("employee_id", employee.id)
      .order("entry_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(100);
    setAccountLoading(false);
    if (ledgerErr) setAccountError("تعذر تحميل كشف حساب الموظف.");
    setAccountEntries(data || []);
  };

  const openNewEmployee = () => {
    setEmployeeTarget("new");
    setPhoneFieldError("");
    setForm({ full_name: "", email: "", password: "", phone: "", national_id: "", branch_id: branchDefault, role_code: roles.find((role) => role.code === "CASHIER")?.code || roles[0]?.code || "", max_discount_pct: 0, warehouse_ids: [] });
  };

  const openEmployee = (employee: Employee) => {
    setEmployeeTarget(employee);
    setPhoneFieldError("");
    setForm({ full_name: employee.full_name, email: employee.email, password: "", phone: employee.phone || "", national_id: employee.national_id || "", branch_id: employee.branch_id || "", role_code: employee.role_code, max_discount_pct: Number(employee.max_discount_pct || 0), warehouse_ids: employee.warehouses.map((warehouse) => warehouse.id) });
  };

  const saveEmployee = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      if (employeeTarget && employeeTarget !== "new") {
        await updateEmployeeDetails({ user_id: employeeTarget.id, full_name: form.full_name, phone: form.phone, national_id: form.national_id || null, branch_id: form.branch_id || null, role_code: form.role_code, max_discount_pct: Number(form.max_discount_pct), warehouse_ids: form.warehouse_ids });
        if (form.password) await updateEmployeePassword(employeeTarget.id, form.password);
        setNotice("تم حفظ بيانات الموظف");
      } else {
        await createUserProfile({ organization_id: organizationId, branch_id: form.branch_id || null, email: form.email, password: form.password, full_name: form.full_name, phone: form.phone, national_id: form.national_id || null, role_code: form.role_code, max_discount_pct: Number(form.max_discount_pct), warehouse_ids: form.warehouse_ids, permissions_json: {} });
        setNotice("تم إنشاء حساب الموظف");
      }
      setEmployeeTarget(null);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذر حفظ الموظف");
    } finally {
      setSaving(false);
    }
  };

  const requestDeleteEmployee = async (employee: Employee) => {
    setDeleteCheckingId(employee.id);
    setError("");
    setNotice("");
    try {
      const check = await checkEmployeeDeletionStatus(employee.id);
      setDeleteDialog({ employee, check });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذر فحص إمكانية حذف حساب الموظف");
    } finally {
      setDeleteCheckingId(null);
    }
  };

  const confirmDeleteEmployee = async () => {
    if (!deleteDialog || !deleteDialog.check.canDelete) return;
    const employee = deleteDialog.employee;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const result = await deleteEmployeeAccount(employee.id);
      if (!result.success) {
        const refreshedCheck = await checkEmployeeDeletionStatus(employee.id);
        if (!refreshedCheck.canDelete) {
          setDeleteDialog({ employee, check: refreshedCheck });
        } else {
          setDeleteDialog(null);
          setError(result.error);
        }
        return;
      }
      setDeleteDialog(null);
      if (employeeTarget && employeeTarget !== "new" && employeeTarget.id === employee.id) {
        setEmployeeTarget(null);
      }
      setNotice(result.message);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذر حذف حساب الموظف");
    } finally {
      setSaving(false);
    }
  };

  const disableEmployeeFromDialog = async () => {
    if (!deleteDialog) return;
    const employee = deleteDialog.employee;
    const label = displayEmp(employee).primary || employee.full_name;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await setEmployeeActive(employee.id, false);
      setDeleteDialog(null);
      if (employeeTarget && employeeTarget !== "new" && employeeTarget.id === employee.id) {
        setEmployeeTarget(null);
      }
      setNotice(`تم تعطيل حساب الموظف «${label}» مع الاحتفاظ بجميع مستنداته وسجلاته.`);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذر تعطيل الحساب");
    } finally {
      setSaving(false);
    }
  };

  const editEmployeePermissions = (employee: Employee) => {
    setPermissionTarget(employee);
    setEmployeePermissions({ ...allPermissions(), ...(employee.effective_permissions_json || employee.permissions_json || {}) });
  };

  const openRole = (role: Role | null) => {
    setRoleTarget(role || "new");
    setRoleName(role?.name_ar || "");
    setRoleDescription(role?.description || "");
    setRolePermissions({ ...allPermissions(), ...(role?.permissions_json || {}) });
  };

  const saveRole = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const code = roleTarget && roleTarget !== "new" ? roleTarget.code : `CUSTOM_${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      await saveRoleDefinition({ code, name_ar: roleName, description: roleDescription || null, permissions_json: rolePermissions });
      setRoleTarget(null);
      setNotice("تم حفظ الوظيفة وصلاحياتها");
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذر حفظ الوظيفة");
    } finally {
      setSaving(false);
    }
  };

  const printEmployeeQr = () => {
    document.body.classList.add("employee-qr-printing");
    window.addEventListener("afterprint", () => document.body.classList.remove("employee-qr-printing"), { once: true });
    window.print();
  };

  const permissionEditor = (permissions: PermissionMap, update: (next: PermissionMap) => void) => (
    <div className="space-y-5">
      {Object.entries(groupedPermissions).map(([group, items]) => (
        <fieldset key={group} className="border-t border-gray-100 pt-4">
          <legend className="px-1 text-sm font-bold text-gray-900">{group}</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {items.map((item) => <label key={item.code} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-gray-200 px-3 py-2 text-sm hover:bg-gray-50"><input type="checkbox" checked={permissions[item.code] === true} onChange={(event) => update({ ...permissions, [item.code]: event.target.checked })} className="mt-0.5 h-4 w-4 shrink-0 accent-orange-600" /><span><span className="block font-bold text-gray-900">{item.label}</span><span className="mt-0.5 block text-xs leading-5 text-gray-600">{item.description}</span></span></label>)}
          </div>
        </fieldset>
      ))}
    </div>
  );

  return <AppShell breadcrumbs={[{ label: "الرئيسية", href: "/" }, { label: "الموظفون والصلاحيات" }]}>
    <div className="space-y-5">
      <header className="flex flex-col gap-4 border-b border-gray-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div><div className="flex items-center gap-2 text-orange-700"><ShieldCheck className="h-6 w-6" /><span className="text-xs font-bold">إدارة الوصول</span></div><h1 className="mt-2 text-2xl font-extrabold text-gray-950">الموظفون والوظائف</h1><p className="mt-1 text-sm text-gray-600">أنشئ الحسابات وحدد كلمات المرور وتحكم في صلاحيات كل وظيفة وموظف.</p></div>
        <Button onClick={() => tab === "employees" ? openNewEmployee() : openRole(null)}><Plus className="ml-2 h-4 w-4" />{tab === "employees" ? "إضافة موظف" : "إضافة وظيفة"}</Button>
      </header>
      {(error || notice) && <div role="status" className={`flex justify-between rounded-lg border px-4 py-3 text-sm ${error ? "border-rose-200 bg-rose-50 text-rose-800" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}><span>{error || notice}</span><button type="button" onClick={() => { setError(""); setNotice(""); }} aria-label="إغلاق"><X className="h-4 w-4" /></button></div>}
      <div className="flex gap-2 border-b border-gray-200" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "employees"} onClick={() => setTab("employees")} className={`border-b-2 px-4 py-3 text-sm font-bold ${tab === "employees" ? "border-orange-600 text-orange-700" : "border-transparent text-gray-500"}`}><Users className="ml-2 inline h-4 w-4" />الموظفون ({employees.length})</button>
        <button type="button" role="tab" aria-selected={tab === "roles"} onClick={() => setTab("roles")} className={`border-b-2 px-4 py-3 text-sm font-bold ${tab === "roles" ? "border-orange-600 text-orange-700" : "border-transparent text-gray-500"}`}><ShieldCheck className="ml-2 inline h-4 w-4" />الوظائف والصلاحيات ({roles.length})</button>
      </div>

      {tab === "employees" ? <section>
        <div className="mb-4 flex flex-col gap-2 border-b border-gray-200 pb-4 sm:flex-row sm:items-end">
          <label htmlFor="employee-qr-select" className="text-xs font-bold text-gray-700">QR الموظف</label>
          <select id="employee-qr-select" value={employeeQrSelection} onChange={(event) => setEmployeeQrSelection(event.target.value)} className="min-h-10 rounded-lg border border-gray-300 bg-white px-3 text-sm sm:w-72">
            <option value="">اختر موظفاً لعرض رمزه</option>
            {employees.map((employee) => {
              const label = displayEmp(employee);
              return <option key={employee.id} value={employee.id}>{label.primary}{label.secondary ? ` (${label.secondary})` : ""}</option>;
            })}
          </select>
          <Button type="button" variant="outline" disabled={!employeeQrSelection} onClick={() => setEmployeeQrTarget(employees.find((employee) => employee.id === employeeQrSelection) || null)}><QrCode className="ml-2 h-4 w-4" />عرض وطباعة QR</Button>
        </div>
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div className="relative w-full sm:max-w-sm"><Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ابحث بالاسم أو البريد أو الوظيفة" className="w-full rounded-lg border border-gray-300 py-2.5 pr-9 pl-3 text-sm outline-none focus:border-orange-500" /></div><div className="flex gap-4 text-xs text-gray-600"><span>الحسابات: <strong>{employees.length}</strong></span><span>النشطة: <strong className="text-emerald-700">{employees.filter((employee) => employee.is_active).length}</strong></span></div></div>
        <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
          <div className="divide-y divide-gray-100 md:hidden">
            {loading ? <p className="p-8 text-center text-xs text-gray-500">جارٍ تحميل الحسابات...</p> : visibleEmployees.length === 0 ? <p className="p-8 text-center text-xs text-gray-500">لا توجد حسابات مطابقة.</p> : visibleEmployees.map((employee) => {
              const empLabel = displayEmp(employee);
              return (
              <article key={employee.id} className="p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="font-bold text-gray-900 text-sm truncate">{empLabel.primary}</h2>
                    <p dir="ltr" className="text-[11px] text-gray-500 truncate text-right">{employee.phone || empLabel.secondary || "—"}</p>
                    <p className="mt-1 text-[11px] font-semibold text-gray-700">{roles.find((role) => role.code === employee.role_code)?.name_ar || (employee.role_code === "ADMIN" ? "مالك النظام" : employee.role_code)} · {employee.branch_name}</p>
                  </div>
                  <span className={`shrink-0 text-[11px] font-bold ${employee.is_active ? "text-emerald-700" : "text-gray-500"}`}>{employee.is_active ? "● نشط" : "● موقوف"}</span>
                </div>
                <div className="grid grid-cols-2 gap-2 rounded-lg bg-gray-50 p-2.5">
                  <div>
                    <span className="block text-[10px] text-gray-500">الرصيد</span>
                    <strong className="font-extrabold text-gray-900">{formatCurrency(Number(employee.current_balance || 0))}</strong>
                  </div>
                  <div>
                    <span className="block text-[10px] text-gray-500">الراتب</span>
                    <strong className="font-bold text-gray-800">{formatCurrency(Number(employee.base_salary || 0))}</strong>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {employee.role_code === "ADMIN" ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800">جميع الصلاحيات</span>
                  ) : (
                    <button type="button" onClick={() => editEmployeePermissions(employee)} className="inline-flex items-center gap-1 rounded-md border border-orange-200 bg-orange-50 px-2.5 py-1 text-[11px] font-bold text-orange-800"><KeyRound className="h-3.5 w-3.5" />{Object.values(employee.effective_permissions_json || employee.permissions_json || {}).filter(Boolean).length} صلاحية</button>
                  )}
                  <button type="button" onClick={() => void openEmployeeAccount(employee)} className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700"><Wallet className="h-3.5 w-3.5" /><span>الحساب المالي</span></button>
                  <button type="button" onClick={() => openEmployee(employee)} className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-bold text-blue-700"><Pencil className="h-3.5 w-3.5" /><span>تعديل</span></button>
                  <button type="button" onClick={async () => { try { await setEmployeeActive(employee.id, !employee.is_active); setNotice(employee.is_active ? "تم تعطيل الحساب" : "تم تفعيل الحساب"); await load(); } catch (reason) { setError(reason instanceof Error ? reason.message : "تعذر تعديل الحالة"); } }} className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800"><Power className="h-3.5 w-3.5" /><span>{employee.is_active ? "تعطيل" : "تفعيل"}</span></button>
                  <button type="button" disabled={saving || deleteCheckingId === employee.id} onClick={() => void requestDeleteEmployee(employee)} className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" /><span>{deleteCheckingId === employee.id ? "جارٍ الفحص..." : "حذف"}</span></button>
                </div>
              </article>
              );
            })}
          </div>
          <div className="hidden md:block overflow-x-auto"><table className="w-full min-w-[820px] text-right text-sm"><thead className="bg-gray-50 text-xs font-bold text-gray-600"><tr><th className="px-4 py-3">الموظف</th><th className="px-4 py-3">الوظيفة والفرع</th><th className="px-4 py-3">الحساب والرصيد</th><th className="px-4 py-3">المخازن</th><th className="px-4 py-3">الصلاحيات</th><th className="px-4 py-3">الحالة</th><th className="px-4 py-3 text-center">إدارة</th></tr></thead><tbody className="divide-y divide-gray-100">
          {loading ? <tr><td colSpan={7} className="p-8 text-center text-gray-500">جارٍ تحميل الحسابات...</td></tr> : visibleEmployees.length === 0 ? <tr><td colSpan={7} className="p-8 text-center text-gray-500">لا توجد حسابات مطابقة.</td></tr> : visibleEmployees.map((employee) => {
            const empLabel = displayEmp(employee);
            return <tr key={employee.id} className="hover:bg-gray-50/70"><td className="px-4 py-3"><div className="font-bold text-gray-900">{empLabel.primary}</div><div dir="ltr" className="mt-0.5 text-right text-xs text-gray-500">{employee.phone || (empLabel.secondary ? `@${empLabel.secondary}` : "—")}</div></td><td className="px-4 py-3"><div className="font-semibold">{roles.find((role) => role.code === employee.role_code)?.name_ar || (employee.role_code === "ADMIN" ? "مالك النظام" : employee.role_code)}</div><div className="mt-0.5 text-xs text-gray-500">{employee.branch_name}</div></td><td className="px-4 py-3 text-xs"><div className="font-extrabold text-gray-900">{formatCurrency(Number(employee.current_balance || 0))}</div><div className="text-[11px] text-gray-500">راتب: {formatCurrency(Number(employee.base_salary || 0))}</div></td><td className="px-4 py-3 text-xs text-gray-600">{employee.warehouses.length ? employee.warehouses.map((warehouse) => warehouse.name).join("، ") : "غير محدد"}</td><td className="px-4 py-3">{employee.role_code === "ADMIN" ? <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800">جميع الصلاحيات</span> : <button type="button" onClick={() => editEmployeePermissions(employee)} className="inline-flex items-center gap-1.5 rounded-md border border-orange-200 bg-orange-50 px-2.5 py-1.5 text-xs font-bold text-orange-800"><KeyRound className="h-3.5 w-3.5" />{Object.values(employee.effective_permissions_json || employee.permissions_json || {}).filter(Boolean).length} صلاحية</button>}</td><td className="px-4 py-3"><span className={`text-xs font-bold ${employee.is_active ? "text-emerald-700" : "text-gray-500"}`}>{employee.is_active ? "● نشط" : "● موقوف"}</span></td><td className="px-4 py-3"><div className="flex flex-wrap justify-center gap-1.5"><button type="button" title="الحساب المالي (راتب / سلف / عمولات)" onClick={() => void openEmployeeAccount(employee)} className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100"><Wallet className="h-3.5 w-3.5" /><span>الحساب المالي</span></button><button type="button" title="تعديل الموظف" onClick={() => openEmployee(employee)} className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-bold text-blue-700 hover:bg-blue-100"><Pencil className="h-3.5 w-3.5" /><span>تعديل</span></button><button type="button" title={employee.is_active ? "تعطيل الحساب" : "تفعيل الحساب"} onClick={async () => { try { await setEmployeeActive(employee.id, !employee.is_active); setNotice(employee.is_active ? "تم تعطيل الحساب" : "تم تفعيل الحساب"); await load(); } catch (reason) { setError(reason instanceof Error ? reason.message : "تعذر تعديل الحالة"); } }} className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100"><Power className="h-3.5 w-3.5" /><span>{employee.is_active ? "تعطيل" : "تفعيل"}</span></button><button type="button" title="حذف حساب الموظف" disabled={saving || deleteCheckingId === employee.id} onClick={() => void requestDeleteEmployee(employee)} className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" /><span>{deleteCheckingId === employee.id ? "جارٍ الفحص..." : "حذف"}</span></button></div></td></tr>;
          })}
        </tbody></table></div></div>
      </section> : <section className="overflow-hidden rounded-lg border border-gray-200 bg-white"><div className="grid divide-y divide-gray-100 md:grid-cols-2 md:divide-y-0 md:divide-x md:divide-x-reverse">{loading ? <p className="p-8 text-sm text-gray-500">جارٍ تحميل الوظائف...</p> : roles.map((role) => <article key={role.id} className="flex min-h-36 items-start gap-4 p-5"><div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-orange-50 text-orange-700"><Users className="h-5 w-5" /></div><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><h2 className="font-bold text-gray-900">{role.name_ar}</h2>{role.is_system && <span className="rounded border px-1.5 py-0.5 text-[10px] text-gray-500">أساسية</span>}</div><p className="mt-1 text-xs text-gray-500">{role.description || "بدون وصف"}</p><div className="mt-3 flex gap-4 text-xs text-gray-600"><span>{role.code === "ADMIN" ? "جميع الصلاحيات" : `${Object.values(role.permissions_json || {}).filter(Boolean).length} صلاحية`}</span><span>{employees.filter((employee) => employee.role_code === role.code).length} موظف</span></div></div><button type="button" title="تعديل الوظيفة" onClick={() => openRole(role)} className="rounded-md p-2 text-blue-700 hover:bg-blue-50"><Pencil className="h-4 w-4" /></button>{!role.is_system && <button type="button" title="حذف الوظيفة" onClick={async () => { if (!window.confirm(`حذف وظيفة «${role.name_ar}»؟`)) return; try { await deleteRoleDefinition(role.code); setNotice("تم حذف الوظيفة"); await load(); } catch (reason) { setError(reason instanceof Error ? reason.message : "تعذر حذف الوظيفة"); } }} className="rounded-md p-2 text-rose-700 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>}</article>)}</div></section>}
    </div>

    {accountTarget && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/50 p-4">
        <section role="dialog" aria-modal="true" className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
          <header className="flex items-center justify-between border-b px-5 py-4">
            <div>
              <h2 className="font-bold text-base">الحساب المالي للموظف: {accountTarget.full_name}</h2>
              <p className="mt-1 text-xs text-gray-600">
                الرصيد المستحق الحالي: <strong className={Number(accountTarget.current_balance || 0) >= 0 ? "text-emerald-700" : "text-rose-700"}>{formatCurrency(Number(accountTarget.current_balance || 0))}</strong>
                {Number(accountTarget.current_balance || 0) < 0 ? " (مديون بسلفة على الموظف)" : " (مستحق للموظف)"}
              </p>
            </div>
            <button type="button" onClick={() => setAccountTarget(null)} aria-label="إغلاق"><X className="h-5 w-5" /></button>
          </header>
          <div className="space-y-4 overflow-y-auto p-5 text-xs">
            {accountError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 font-bold text-rose-800">{accountError}</p>}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setSaving(true);
                setAccountError("");
                const res = await updateEmployeeCompensationAction({
                  employee_id: accountTarget.id,
                  job_title: compJobTitle,
                  base_salary: compSalary,
                  commission_rate: compCommission,
                });
                setSaving(false);
                if (!res.success) { setAccountError(res.message); return; }
                await load(true);
                setNotice("تم تحديث بيانات الراتب والعمولة.");
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-3 rounded-xl border bg-gray-50 p-3 items-end"
            >
              <label className="font-bold">المسمى الوظيفي<input value={compJobTitle} onChange={(e) => setCompJobTitle(e.target.value)} className="mt-1 h-9 w-full rounded-lg border bg-white px-2 font-normal" placeholder="سائق / محمل / مبيعات" /></label>
              <label className="font-bold">الراتب الأساسي (ج.م)<NumericInput min="0" step="0.01" value={roundMoney(compSalary)} onChange={(e) => setCompSalary(roundMoney(e.target.value))} className="mt-1 h-9 w-full rounded-lg border bg-white px-2 font-bold" /></label>
              <label className="font-bold">معدل العمولة / الوحدة<NumericInput min="0" step="0.01" value={roundMoney(compCommission)} onChange={(e) => setCompCommission(roundMoney(e.target.value))} className="mt-1 h-9 w-full rounded-lg border bg-white px-2 font-bold" /></label>
              <Button type="submit" disabled={saving} className="h-9">حفظ الراتب والعمولة</Button>
            </form>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setSaving(true);
                setAccountError("");
                const res = await recordEmployeeLedgerAction({
                  employee_id: accountTarget.id,
                  entry_date: ledgerDate,
                  entry_type: ledgerType,
                  amount: ledgerAmount,
                  cashbox_id: (ledgerType === "ADVANCE" || ledgerType === "SETTLEMENT") ? ledgerCashboxId || null : null,
                  notes: ledgerNotes,
                });
                setSaving(false);
                if (!res.success) { setAccountError(res.message); return; }
                const updatedEmp = { ...accountTarget, current_balance: res.new_balance };
                setAccountTarget(updatedEmp);
                await load(true);
                await openEmployeeAccount(updatedEmp);
              }}
              className="grid grid-cols-1 sm:grid-cols-5 gap-3 rounded-xl border p-3 items-end"
            >
              <label className="font-bold">نوع الحركة
                <select value={ledgerType} onChange={(e) => setLedgerType(e.target.value as any)} className="mt-1 h-9 w-full rounded-lg border bg-white px-2 font-bold">
                  <option value="SALARY">استحقاق راتب شهري (+)</option>
                  <option value="COMMISSION">إضافة عمولة / مكافأة (+)</option>
                  <option value="ADVANCE">صرف سلفة للموظف (- من الخزينة)</option>
                  <option value="DEDUCTION">خصم إداري (-)</option>
                  <option value="SETTLEMENT">صرف وتصفية مستحقات (- من الخزينة)</option>
                </select>
              </label>
              <label className="font-bold">المبلغ (ج.م)<NumericInput min="0.01" step="0.01" required value={roundMoney(ledgerAmount)} onChange={(e) => setLedgerAmount(roundMoney(e.target.value))} className="mt-1 h-9 w-full rounded-lg border bg-white px-2 font-bold" /></label>
              <label className="font-bold">التاريخ<input type="date" required value={ledgerDate} onChange={(e) => setLedgerDate(e.target.value)} className="mt-1 h-9 w-full rounded-lg border bg-white px-2 font-bold" /></label>
              {(ledgerType === "ADVANCE" || ledgerType === "SETTLEMENT") ? (
                <label className="font-bold">الخزينة / البنك
                  <select value={ledgerCashboxId} onChange={(e) => setLedgerCashboxId(e.target.value)} className="mt-1 h-9 w-full rounded-lg border bg-white px-2 font-bold">
                    {accountCashboxes.map((b) => {
                      const bal = Number(b.current_balance || 0);
                      const disabled = bal <= 0;
                      return (
                        <option key={b.id} value={b.id} disabled={disabled}>
                          {b.name_ar} ({formatCurrency(bal)}){disabled ? " — غير متاح للصرف" : ""}
                        </option>
                      );
                    })}
                  </select>
                </label>
              ) : (
                <label className="font-bold">البيان<input value={ledgerNotes} onChange={(e) => setLedgerNotes(e.target.value)} className="mt-1 h-9 w-full rounded-lg border bg-white px-2" placeholder="تفاصيل الحركة..." /></label>
              )}
              <Button
                type="submit"
                disabled={
                  saving ||
                  ((ledgerType === "ADVANCE" || ledgerType === "SETTLEMENT") &&
                    (() => {
                      const box = accountCashboxes.find((b) => b.id === ledgerCashboxId);
                      const avail = Number(box?.current_balance || 0);
                      return !box || avail <= 0 || ledgerAmount > avail;
                    })())
                }
              >
                {saving ? "جارٍ الترحيل..." : "ترحيل لحساب الموظف"}
              </Button>
              {(ledgerType === "ADVANCE" || ledgerType === "SETTLEMENT") && (
                <>
                  {(() => {
                    const box = accountCashboxes.find((b) => b.id === ledgerCashboxId);
                    const avail = Number(box?.current_balance || 0);
                    if (!box || (avail > 0 && ledgerAmount <= avail)) return null;
                    return (
                      <p role="alert" className="sm:col-span-5 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-[11px] font-bold text-rose-800">
                        رصيد «{box.name_ar}» المتاح ({formatCurrency(avail)}) لا يكفي لصرف مبلغ {formatCurrency(ledgerAmount)}.
                      </p>
                    );
                  })()}
                  <label className="sm:col-span-5 font-bold">البيان<input value={ledgerNotes} onChange={(e) => setLedgerNotes(e.target.value)} className="mt-1 h-9 w-full rounded-lg border bg-white px-2" placeholder="سبب السلفة أو التسوية..." /></label>
                </>
              )}
            </form>

            <div>
              <h3 className="font-bold text-sm mb-2">سجل حركات الحساب الجاري ({accountEntries.length})</h3>
              <table className="w-full text-right border text-xs">
                <thead className="bg-gray-100">
                  <tr>
                    <th className="p-2">التاريخ</th>
                    <th className="p-2">نوع الحركة</th>
                    <th className="p-2">الملاحظات والخزينة</th>
                    <th className="p-2 text-left">الأثر على الرصيد</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {accountLoading ? (
                    <tr><td colSpan={4} className="p-4 text-center">جارٍ التحميل...</td></tr>
                  ) : accountEntries.length === 0 ? (
                    <tr><td colSpan={4} className="p-4 text-center text-gray-500">لا توجد حركات مالية مسجلة لهذا الموظف بعد.</td></tr>
                  ) : accountEntries.map((entry) => {
                    const labels: Record<string, string> = { SALARY: "استحقاق راتب", ADVANCE: "سلفة نقدية", COMMISSION: "عمولة / مكافأة", DEDUCTION: "خصم", SETTLEMENT: "صرف مستحقات" };
                    return (
                      <tr key={entry.id}>
                        <td className="p-2">{formatDate(entry.entry_date)}</td>
                        <td className="p-2 font-bold">{labels[entry.entry_type] || entry.entry_type}</td>
                        <td className="p-2">{entry.notes || "-"}{entry.cashbox?.name_ar ? ` (${entry.cashbox.name_ar})` : ""}</td>
                        <td className={`p-2 text-left font-black ${Number(entry.signed_amount) >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                          {Number(entry.signed_amount) >= 0 ? "+" : "-"}{formatCurrency(Math.abs(Number(entry.signed_amount)))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>
    )}

    {employeeTarget && <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/50 p-4"><section role="dialog" aria-modal="true" aria-labelledby="employee-dialog-title" className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border bg-white shadow-2xl"><header className="flex items-center justify-between border-b px-5 py-4"><div><h2 id="employee-dialog-title" className="font-bold">{employeeTarget === "new" ? "إنشاء حساب موظف" : "تعديل حساب الموظف"}</h2><p className="mt-1 text-xs text-gray-500">تسجيل الدخول باستخدام البريد وكلمة المرور.</p></div><button type="button" aria-label="إغلاق" onClick={() => setEmployeeTarget(null)}><X className="h-5 w-5" /></button></header><form onSubmit={saveEmployee} className="space-y-4 overflow-y-auto p-5"><div className="grid gap-4 sm:grid-cols-2">
      <label className="text-xs font-bold">الاسم<input required minLength={3} value={form.full_name} onChange={(event) => setForm({ ...form, full_name: event.target.value })} className="mt-1.5 w-full rounded-lg border px-3 py-2.5 text-sm font-normal" /></label>
      <label className="text-xs font-bold">بريد تسجيل الدخول<input required type="email" disabled={employeeTarget !== "new"} dir="ltr" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} className="mt-1.5 w-full rounded-lg border px-3 py-2.5 text-left text-sm font-normal disabled:bg-gray-100" /></label>
      <label className="text-xs font-bold">{employeeTarget === "new" ? "كلمة المرور" : "تعيين كلمة مرور جديدة (اختياري)"}<input required={employeeTarget === "new"} type="password" minLength={8} autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} className="mt-1.5 w-full rounded-lg border px-3 py-2.5 text-sm font-normal" /></label>
      <label className="text-xs font-bold">رقم الهاتف<input required minLength={8} dir="ltr" value={form.phone} aria-invalid={Boolean(phoneFieldError)} aria-describedby={phoneFieldError ? "employee-phone-error" : undefined} onInvalid={(event) => { event.preventDefault(); setPhoneFieldError(event.currentTarget.validity.valueMissing ? "رقم الهاتف مطلوب" : "رقم الهاتف يجب ألا يقل عن 8 أرقام"); }} onChange={(event) => { setPhoneFieldError(""); setForm({ ...form, phone: event.target.value }); }} className={`mt-1.5 w-full rounded-lg border px-3 py-2.5 text-left text-sm font-normal ${phoneFieldError ? "border-rose-500" : ""}`} />{phoneFieldError && <span id="employee-phone-error" role="alert" className="mt-1 block text-xs font-bold text-rose-700">{phoneFieldError}</span>}</label>
      <label className="text-xs font-bold">الوظيفة<select required value={form.role_code} onChange={(event) => setForm({ ...form, role_code: event.target.value })} className="mt-1.5 w-full rounded-lg border bg-white px-3 py-2.5 text-sm font-normal">{roles.filter((role) => role.code !== "ADMIN").map((role) => <option key={role.code} value={role.code}>{role.name_ar}</option>)}{actingRoleCode === "ADMIN" && <option value="ADMIN">مالك / مدير النظام</option>}</select></label>
      <label className="text-xs font-bold">الفرع<select value={form.branch_id} onChange={(event) => setForm({ ...form, branch_id: event.target.value })} className="mt-1.5 w-full rounded-lg border bg-white px-3 py-2.5 text-sm font-normal"><option value="">بدون فرع</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name_ar}</option>)}</select></label>
      <label className="text-xs font-bold">حد الخصم (%)<NumericInput min="0" max="100" step="0.5" value={form.max_discount_pct} onChange={(event) => setForm({ ...form, max_discount_pct: Number(event.target.value) })} className="mt-1.5 w-full rounded-lg border px-3 py-2.5 text-sm font-normal" /></label>
      <label className="text-xs font-bold">الرقم القومي<input dir="ltr" value={form.national_id} onChange={(event) => setForm({ ...form, national_id: event.target.value })} className="mt-1.5 w-full rounded-lg border px-3 py-2.5 text-left text-sm font-normal" /></label></div>
      <fieldset><legend className="text-xs font-bold">المخازن المسموح بها</legend><div className="mt-2 grid gap-2 sm:grid-cols-2">{warehouses.map((warehouse) => <label key={warehouse.id} className="flex items-center gap-2 rounded-md border px-3 py-2 text-xs"><input type="checkbox" checked={form.warehouse_ids.includes(warehouse.id)} onChange={(event) => setForm({ ...form, warehouse_ids: event.target.checked ? [...form.warehouse_ids, warehouse.id] : form.warehouse_ids.filter((id) => id !== warehouse.id) })} className="h-4 w-4 accent-orange-600" /><Warehouse className="h-3.5 w-3.5 text-gray-400" />{warehouse.name_ar}</label>)}</div></fieldset>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        <div>
          {employeeTarget !== "new" && (
            <Button type="button" variant="destructive" disabled={saving || deleteCheckingId === employeeTarget.id} onClick={() => void requestDeleteEmployee(employeeTarget)}>
              <Trash2 className="ml-1.5 h-4 w-4" />
              {deleteCheckingId === employeeTarget.id ? "جارٍ فحص المستندات..." : "حذف الحساب"}
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => setEmployeeTarget(null)}>إلغاء</Button>
          <Button type="submit" disabled={saving}>{saving ? "جارٍ الحفظ..." : "حفظ الحساب"}</Button>
        </div>
      </div></form></section></div>}

    {permissionTarget && <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/50 p-4"><section role="dialog" aria-modal="true" className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl"><header className="flex items-center justify-between border-b px-5 py-4"><div><h2 className="font-bold">صلاحيات {permissionTarget.full_name}</h2><p className="mt-1 text-xs text-gray-500">تخصيص لا يغيّر صلاحيات بقية أعضاء الوظيفة.</p></div><button type="button" onClick={() => setPermissionTarget(null)} aria-label="إغلاق"><X className="h-5 w-5" /></button></header><div className="overflow-y-auto px-5">{permissionEditor(employeePermissions, setEmployeePermissions)}</div><footer className="flex justify-end gap-2 border-t p-4"><Button type="button" variant="outline" onClick={() => { const role = roles.find((item) => item.code === permissionTarget.role_code); setEmployeePermissions({ ...allPermissions(), ...(role?.permissions_json || {}) }); }}>استعادة صلاحيات الوظيفة</Button><Button type="button" disabled={saving} onClick={async () => {
      setSaving(true);
      setError("");
      try {
        const result = await updateEmployeePermissions(permissionTarget.id, employeePermissions);
        if (!result.success) {
          setError(result.error);
          return;
        }
        setPermissionTarget(null);
        setNotice("تم حفظ الصلاحيات الفردية");
        await load();
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "تعذر حفظ الصلاحيات");
      } finally {
        setSaving(false);
      }
    }}>حفظ التخصيص</Button></footer></section></div>}

    {roleTarget && <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/50 p-4"><section role="dialog" aria-modal="true" className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl"><header className="flex items-center justify-between border-b px-5 py-4"><div><h2 className="font-bold">{roleTarget === "new" ? "إضافة وظيفة" : `تعديل وظيفة: ${roleTarget.name_ar}`}</h2><p className="mt-1 text-xs text-gray-500">حدد الصفحات الظاهرة والعمليات المسموح بها.</p></div><button type="button" onClick={() => setRoleTarget(null)} aria-label="إغلاق"><X className="h-5 w-5" /></button></header><form onSubmit={saveRole} className="flex min-h-0 flex-1 flex-col"><div className="grid gap-4 border-b p-5 sm:grid-cols-2"><label className="text-xs font-bold">اسم الوظيفة<input required minLength={2} maxLength={100} value={roleName} onChange={(event) => setRoleName(event.target.value)} className="mt-1.5 w-full rounded-lg border px-3 py-2.5 text-sm font-normal" /></label><label className="text-xs font-bold">وصف<input maxLength={500} value={roleDescription} onChange={(event) => setRoleDescription(event.target.value)} className="mt-1.5 w-full rounded-lg border px-3 py-2.5 text-sm font-normal" /></label></div><div className="overflow-y-auto px-5">{permissionEditor(rolePermissions, setRolePermissions)}</div><footer className="flex justify-end gap-2 border-t p-4"><Button type="button" variant="outline" onClick={() => setRoleTarget(null)}>إلغاء</Button><Button type="submit" disabled={saving}>{saving ? "جارٍ الحفظ..." : "حفظ الوظيفة"}</Button></footer></form></section></div>}
    {employeeQrTarget && <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/50 p-4" onClick={() => setEmployeeQrTarget(null)}><section role="dialog" aria-modal="true" aria-labelledby="employee-qr-title" className="employee-qr-print-card w-full max-w-sm rounded-xl border border-gray-200 bg-white p-6 text-center shadow-2xl" onClick={(event) => event.stopPropagation()}><header className="flex items-center justify-between"><span className="text-xs font-bold text-orange-700">بطاقة تعريف الموظف</span><button type="button" aria-label="إغلاق" onClick={() => setEmployeeQrTarget(null)} className="employee-qr-print-actions rounded-md p-1 text-gray-500 hover:bg-gray-100"><X className="h-5 w-5" /></button></header><h2 id="employee-qr-title" className="mt-3 text-lg font-extrabold text-gray-950">{employeeQrTarget.full_name}</h2><p className="mt-1 text-sm text-gray-600">{employeeQrTarget.branch_name}</p><div className="mx-auto mt-5 grid w-fit place-items-center border border-gray-200 p-3"><QrCodeSvg value={`SHADEED-EMPLOYEE:${employeeQrTarget.id}`} size={220} title={`QR ثابت للموظف ${employeeQrTarget.full_name}`} /></div><p className="mt-4 text-xs text-gray-500">رمز تعريفي ثابت مرتبط بحساب الموظف.</p><div className="employee-qr-print-actions mt-5 flex justify-center gap-2"><Button variant="outline" onClick={() => setEmployeeQrTarget(null)}>إغلاق</Button><Button onClick={printEmployeeQr}><Printer className="ml-2 h-4 w-4" />طباعة البطاقة</Button></div></section></div>}
    {deleteDialog && (() => {
      const targetLabel = displayEmp(deleteDialog.employee).primary || deleteDialog.employee.full_name;
      const { check } = deleteDialog;
      return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-gray-950/60 p-4" onClick={() => { if (!saving) setDeleteDialog(null); }}>
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="employee-delete-dialog-title"
            className="w-full max-w-lg rounded-xl border border-gray-200 bg-white p-6 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="flex items-start justify-between gap-3">
              <div>
                <h2 id="employee-delete-dialog-title" className={`text-base font-extrabold ${check.canDelete ? "text-rose-700" : "text-amber-800"}`}>
                  {check.canDelete ? "تأكيد حذف حساب الموظف نهائياً" : "لا يمكن حذف حساب الموظف"}
                </h2>
                <p className="mt-1 text-xs font-semibold text-gray-600">الموظف: {targetLabel}</p>
              </div>
              <button type="button" aria-label="إغلاق" disabled={saving} onClick={() => setDeleteDialog(null)} className="rounded-md p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-50">
                <X className="h-5 w-5" />
              </button>
            </header>

            {check.canDelete ? (
              <div className="mt-4 space-y-3 text-sm text-gray-700">
                <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold leading-6 text-emerald-900">
                  تم فحص السجلات: لا توجد فواتير أو سندات أو سجلات حضور أو مستندات أخرى مرتبطة بهذا الموظف.
                </p>
                <p className="leading-6">
                  سيتم حذف حساب الموظف «{targetLabel}» وبيانات الدخول الخاصة به نهائياً، ولا يمكن التراجع عن هذا الإجراء.
                </p>
              </div>
            ) : (
              <div className="mt-4 space-y-3 text-sm text-gray-700">
                <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs font-bold leading-6 text-amber-950">
                  {check.reason}
                </p>
                {check.blockers.length > 0 && (
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                    <p className="mb-2 text-xs font-bold text-gray-800">
                      المستندات المانعة للحذف (الإجمالي: {check.totalDocuments}):
                    </p>
                    <ul className="space-y-1 text-xs text-gray-700">
                      {check.blockers.map((blocker) => (
                        <li key={blocker.label} className="flex items-center justify-between gap-2 border-b border-gray-100 pb-1 last:border-b-0 last:pb-0">
                          <span>{blocker.label}</span>
                          <span className="rounded bg-white px-2 py-0.5 font-extrabold text-rose-700 border border-rose-200">{blocker.count}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <footer className="mt-5 flex flex-wrap justify-end gap-2 border-t border-gray-100 pt-4">
              <Button type="button" variant="outline" disabled={saving} onClick={() => setDeleteDialog(null)}>
                {check.canDelete ? "إلغاء" : "إغلاق"}
              </Button>
              {check.canDelete ? (
                <Button type="button" variant="destructive" disabled={saving} onClick={() => void confirmDeleteEmployee()}>
                  <Trash2 className="ml-1.5 h-4 w-4" />
                  {saving ? "جارٍ الحذف..." : "تأكيد الحذف النهائي"}
                </Button>
              ) : (
                check.canDisableInstead && (
                  <Button type="button" disabled={saving} onClick={() => void disableEmployeeFromDialog()}>
                    <Power className="ml-1.5 h-4 w-4" />
                    {saving ? "جارٍ التعطيل..." : "تعطيل الحساب بدلاً من الحذف"}
                  </Button>
                )
              )}
            </footer>
          </section>
        </div>
      );
    })()}
  </AppShell>;
}