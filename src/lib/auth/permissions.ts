export interface PermissionDefinition {
  code: string;
  label: string;
  description: string;
  group: string;
}

export const permissionDefinitions: PermissionDefinition[] = [
  { code: "page_dashboard_view", label: "عرض لوحة التحكم", description: "يفتح الصفحة الرئيسية ويعرض مؤشرات المبيعات والحجوزات والنقد والتنبيهات.", group: "الصفحات" },
  { code: "page_sales_view", label: "عرض المبيعات والفواتير", description: "يفتح سجل فواتير المبيعات وصفحات تفاصيل الفواتير وقائمة الفواتير.", group: "الصفحات" },
  { code: "page_returns_view", label: "عرض المرتجعات", description: "يفتح صفحة المرتجعات ويعرض سجلاتها والفواتير القابلة للإرجاع.", group: "الصفحات" },
  { code: "page_purchases_view", label: "عرض المشتريات والاستلام", description: "يفتح صفحات المشتريات واستلام البضائع والميزان.", group: "الصفحات" },
  { code: "page_products_view", label: "عرض المنتجات والتسعير", description: "يفتح صفحات المنتجات والفئات ووحدات القياس وأسعار البيع.", group: "الصفحات" },
  { code: "page_inventory_view", label: "عرض المخزون والجرد", description: "يفتح أرصدة المخزون وحركاته وعمليات التحويل والتسوية والجرد.", group: "الصفحات" },
  { code: "page_customers_view", label: "عرض العملاء", description: "يفتح بيانات العملاء واشتراطات الائتمان وكشوف حساباتهم.", group: "الصفحات" },
  { code: "page_contractors_view", label: "عرض المقاولين والعمولات", description: "يفتح صفحة المقاولين وإعداد العمولات ومتابعة المبيعات المرتبطة بهم.", group: "الصفحات" },
  { code: "page_delivery_view", label: "عرض التوصيل والنقل", description: "يفتح صفحة متابعة أوامر التوصيل ومناديب الشحن والتفريغ.", group: "الصفحات" },
  { code: "page_suppliers_view", label: "عرض الموردين", description: "يفتح بيانات الموردين وسجلات التعامل والمشتريات المرتبطة بهم.", group: "الصفحات" },
  { code: "page_finance_view", label: "عرض الخزنة والحسابات", description: "يفتح الخزائن والحركات المالية وسندات القبض والصرف والتحويلات.", group: "الصفحات" },
  { code: "page_expenses_view", label: "عرض المصروفات", description: "يفتح صفحة المصروفات وسجل البنود المدفوعة.", group: "الصفحات" },
  { code: "page_reports_view", label: "عرض التقارير", description: "يفتح التقويم والجرد والتقارير المالية وبيانات مديونيات العملاء.", group: "الصفحات" },
  { code: "page_excel_view", label: "عرض مركز Excel", description: "يفتح مركز استيراد وتصدير جداول Excel.", group: "الصفحات" },
  { code: "page_users_view", label: "عرض الموظفين والصلاحيات", description: "يفتح إدارة حسابات الموظفين والوظائف وتخصيص الصلاحيات.", group: "الصفحات" },
  { code: "page_activity_view", label: "عرض سجل النشاط", description: "يفتح سجل التدقيق لمعرفة من نفّذ كل عملية وتغييراتها.", group: "الصفحات" },
  { code: "page_branches_view", label: "عرض الفروع", description: "يفتح إدارة الفروع وبيانات التوزيع والاعتمادات المرتبطة بها.", group: "الصفحات" },
  { code: "page_settings_view", label: "عرض الإعدادات", description: "يفتح إعدادات الشركة والطباعة والنسخ الاحتياطي والنظام.", group: "الصفحات" },
  { code: "page_attendance_view", label: "عرض الحضور والانصراف", description: "يفتح صفحات الحضور والانصراف وأكواد QR الخاصة بالموظفين.", group: "الصفحات" },
  { code: "attendance_manage", label: "إدارة الحضور ورموز QR", description: "يسمح بإدارة سجلات الحضور وإصدار بطاقات QR للموظفين.", group: "إدارة النظام" },
  { code: "attendance_register", label: "تسجيل الحضور والانصراف", description: "يسمح للموظف بتسجيل دخول دوام وخروج دوام بالمسح أو الإجراء المتاح.", group: "الحضور والانصراف" },
  { code: "sales_create", label: "إنشاء فواتير بيع", description: "يسمح بإنشاء فواتير بيع وحجزات ومحددات دفع جديدة.", group: "المبيعات" },
  { code: "sales_approve", label: "اعتماد الفواتير", description: "يسمح لاعتماد الفواتير المسودة وتنفيذ الخصم من المخزون والتكلفة والمالية.", group: "المبيعات" },
  { code: "sales_edit", label: "تعديل الفواتير", description: "يسمح بتعديل الفواتير قبل اعتمادها وفق قيود النظام وسجل التدقيق.", group: "المبيعات" },
  { code: "sales_discount", label: "منح خصم", description: "يسمح بإضافة خصومات على بنود الفاتورة ضمن الحد المسموح للموظف.", group: "المبيعات" },
  { code: "sales_cancel", label: "إلغاء الفواتير", description: "يسمح بإلغاء فاتورة معتمدة أو مسودة وإرجاع آثارها وفق قواعد النظام.", group: "المبيعات" },
  { code: "sales_return_approve", label: "اعتماد مرتجعات المبيعات", description: "يسمح بتسجيل واعتماد مرتجع وإعادة الكمية والتكلفة وتسوية النقد أو الرصيد.", group: "المبيعات" },
  { code: "qr_scan_reservation", label: "مسح رمز الحجز", description: "يسمح بقراءة رمز QR للحجز والتحويل إلى إصدار فاتورة أو تسليم.", group: "المبيعات" },
  { code: "scrap_custom_price", label: "تحديد سعر مخصص للتوالف", description: "يسمح بتحديد سعر يدوي مخصص لبنود التوالف والهالك.", group: "المبيعات" },
  { code: "purchases_create", label: "إنشاء عمليات شراء", description: "يسمح بإنشاء عمليات شراء واستلام بضاعة وتسجيل فواتير الموردين.", group: "المشتريات" },
  { code: "purchases_weighbridge", label: "اعتماد أوزان الميزان", description: "يسمح بتأكيد الوزن الصافي والوزن الإجمالي وإجراء ميزان الشحنات.", group: "المشتريات" },
  { code: "purchases_landed_cost", label: "توزيع تكاليف الشراء", description: "يسمح بتوزيع النقل والتحميل والتكاليف الإضافية على تكلفة الأصناف.", group: "المشتريات" },
  { code: "inventory_dispatch", label: "صرف المخزون", description: "يسمح بتنفيذ صرف مخزون بيع أو تسليم مرتبط بمستند معتمد.", group: "المخزون" },
  { code: "inventory_transfer", label: "التحويل بين المخازن", description: "يسمح بتحويل الكميات والتكلفة بين المخازن والفروع.", group: "المخزون" },
  { code: "inventory_adjust", label: "تسويات الجرد", description: "يسمح بزيادة أو خفض المخزون بعد الجرد وتسجيل سبب التسوية.", group: "المخزون" },
  { code: "inventory_scrap_access", label: "إدارة الهالك والتوالف", description: "يسمح بإدارة مخزن التوالف وتحويل الأصناف التالفة إليه.", group: "المخزون" },
  { code: "finance_receipt", label: "إصدار سند قبض", description: "يسمح بتسجيل قبض نقدي أو بنكي وتخصيصه لفواتير العميل.", group: "المالية" },
  { code: "finance_payment", label: "إصدار سند صرف", description: "يسمح بتسجيل صرف نقدي أو من حساب وخفض رصيد الخزينة أو البنك.", group: "المالية" },
  { code: "finance_view_ledger", label: "عرض دفتر النقدية", description: "يسمح بعرض حركة الخزائن والبنوك والحركات المالية المترابطة.", group: "المالية" },
  { code: "finance_verify_transfers", label: "اعتماد التحويلات المالية", description: "يسمح بمراجعة واعتماد التحويلات النقدية أو البنكية المعلقة.", group: "المالية" },
  { code: "pricing_edit", label: "تعديل الأسعار", description: "يسمح بتعديل أسعار البيع والتكلفة البديلة للمنتجات ضمن قيود التسعير.", group: "المنتجات" },
  { code: "pricing_add_product", label: "إضافة المنتجات", description: "يسمح بإضافة أصناف ووحدات وصفات وحزم جديدة للكتالوج.", group: "المنتجات" },
  { code: "reports_view_profit", label: "عرض تقارير الأرباح", description: "يسمح برؤية مجمل الربح والتكلفة والمبيعات الصافية في التقارير.", group: "التقارير" },
  { code: "reports_view_debts", label: "عرض تقارير الديون", description: "يسمح برؤية أرصدة العملاء والمديونيات المتأخرة وحدود الائتمان.", group: "التقارير" },
  { code: "reports_export_excel", label: "تصدير البيانات", description: "يسمح بتصدير الجداول والتقارير إلى ملفات Excel قابلة للتنزيل.", group: "التقارير" },
  { code: "admin_manage_users", label: "إدارة الموظفين والوظائف", description: "يسمح بإنشاء وحذف وتعطيل الموظفين وتعديل الوظائف وصلاحياتهم.", group: "إدارة النظام" },
  { code: "admin_system_settings", label: "إدارة إعدادات النظام", description: "يسمح بتغيير إعدادات الشركة والفروع والطباعة والنسخ والضوابط العامة.", group: "إدارة النظام" },
];

export function normalizePermissionMap(permissions: Record<string, boolean>): Record<string, boolean> {
  const allowedCodes = new Set(permissionDefinitions.map(({ code }) => code));
  return Object.fromEntries(
    Object.entries(permissions).filter(([code, value]) => allowedCodes.has(code) && typeof value === "boolean")
  );
}

export function effectivePermissionMap(
  rolePermissions: Record<string, boolean>,
  overrides: Record<string, boolean>
): Record<string, boolean> {
  return normalizePermissionMap({ ...rolePermissions, ...overrides });
}

const routePermissions: Array<{ prefix: string; page: string; actions: string[] }> = [
  { prefix: "/", page: "page_dashboard_view", actions: [] },
  { prefix: "/sales", page: "page_sales_view", actions: ["sales_create", "sales_approve", "sales_edit", "sales_cancel"] },
  { prefix: "/quotes", page: "page_sales_view", actions: ["sales_create", "sales_approve"] },
  { prefix: "/reservations", page: "page_sales_view", actions: ["sales_create", "qr_scan_reservation"] },
  { prefix: "/delivery", page: "page_delivery_view", actions: ["inventory_dispatch"] },
  { prefix: "/returns", page: "page_returns_view", actions: ["sales_return_approve"] },
  { prefix: "/purchases", page: "page_purchases_view", actions: ["purchases_create", "purchases_weighbridge", "purchases_landed_cost"] },
  { prefix: "/products", page: "page_products_view", actions: ["pricing_edit", "pricing_add_product"] },
  { prefix: "/inventory", page: "page_inventory_view", actions: ["inventory_dispatch", "inventory_transfer", "inventory_adjust"] },
  { prefix: "/customers", page: "page_customers_view", actions: ["sales_create"] },
  { prefix: "/contractors", page: "page_contractors_view", actions: ["finance_payment", "reports_view_profit"] },
  { prefix: "/suppliers", page: "page_suppliers_view", actions: ["purchases_create"] },
  { prefix: "/finance", page: "page_finance_view", actions: ["finance_payment", "finance_view_ledger"] },
  { prefix: "/expenses", page: "page_expenses_view", actions: ["finance_payment"] },
  { prefix: "/reports", page: "page_reports_view", actions: ["reports_view_profit", "reports_view_debts"] },
  { prefix: "/excel", page: "page_excel_view", actions: ["reports_export_excel"] },
  { prefix: "/users", page: "page_users_view", actions: ["admin_manage_users"] },
  { prefix: "/attendance", page: "page_attendance_view", actions: ["attendance_manage", "attendance_register"] },
  { prefix: "/activity", page: "page_activity_view", actions: ["admin_system_settings"] },
  { prefix: "/archive", page: "page_activity_view", actions: ["admin_system_settings"] },
  { prefix: "/branches", page: "page_branches_view", actions: ["admin_system_settings"] },
  { prefix: "/settings", page: "page_settings_view", actions: ["admin_system_settings"] },
];

export function hasPermission(
  roleCode: string,
  permissions: Record<string, boolean> | null | undefined,
  permission: string
): boolean {
  if (roleCode === "ADMIN") return true;
  return permissions?.[permission] === true;
}

export function canAccessPath(
  roleCode: string,
  permissions: Record<string, boolean> | null | undefined,
  pathname: string
): boolean {
  const route = routePermissions.find(({ prefix }) =>
    prefix === "/" ? pathname === "/" : pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  if (!route) return false;
  if (roleCode === "ADMIN") return true;

  if (permissions?.[route.page] === false) return false;
  if (permissions?.[route.page] === true) return true;

  // Legacy compatibility: accounts created before page-view keys use their action grants.
  return route.actions.some((permission) => hasPermission(roleCode, permissions, permission));
}

export function firstAccessiblePath(
  roleCode: string,
  permissions: Record<string, boolean> | null | undefined
): string {
  return routePermissions.find(({ prefix }) => canAccessPath(roleCode, permissions, prefix))?.prefix || "/access-denied";
}