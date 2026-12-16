-- Preserve the generated tenant's accounting history and switch its sole admin
-- to a clean tenant containing only sourced master data.
DO $$
DECLARE
	v_old_org_id UUID := 'a0000000-0000-0000-0000-000000000001';
	v_new_org_id UUID;
	v_admin_id UUID;
	v_admin_permissions JSONB;
	v_branch_id UUID;
	v_steel_warehouse_id UUID;
	v_cement_warehouse_id UUID;
	v_aggregate_warehouse_id UUID;
	v_brick_warehouse_id UUID;
	v_scrap_warehouse_id UUID;
	v_cashbox_id UUID;
	v_bankbox_id UUID;
	v_ton_id UUID;
	v_bag_id UUID;
	v_kg_id UUID;
	v_m3_id UUID;
	v_thousand_bricks_id UUID;
BEGIN
	SELECT id INTO v_new_org_id
	FROM public.organizations
	WHERE settings ->> 'catalog_seed_version' = 'real-catalog-2026-12-12'
	LIMIT 1;

	IF v_new_org_id IS NOT NULL THEN
		RAISE NOTICE 'Real catalog tenant already exists; migration is a no-op.';
		RETURN;
	END IF;

	SELECT id, permissions_json
	INTO STRICT v_admin_id, v_admin_permissions
	FROM public.profiles
	WHERE organization_id = v_old_org_id
		AND role_code = 'ADMIN'
		AND is_active = true;

	INSERT INTO public.organizations (
		name_ar, tax_number, commercial_reg, base_currency, timezone,
		cost_method, allow_negative_stock, settings
	)
	SELECT
		name_ar, tax_number, commercial_reg, base_currency, timezone,
		cost_method, false,
		COALESCE(settings, '{}'::jsonb) || jsonb_build_object(
			'catalog_seed_version', 'real-catalog-2026-12-12',
			'catalog_price_reference', jsonb_build_object(
				'country', 'Egypt',
				'currency', 'EGP',
				'checked_at', '2026-12-12',
				'sources', jsonb_build_array(
					jsonb_build_object('publisher', 'بوابة الأهرام', 'date', '2026-12-11', 'url', 'https://gate.ahram.org.eg/News/6031112.aspx', 'note', 'حديد عز 42,082 جنيه/طن؛ الأسمنت الرمادي 4,048 جنيه/طن؛ السويدي 3,650 جنيه/طن؛ السويس/حلوان 3,450-3,460 جنيه/طن. أسعار المصنع، وعلاوة الموزع المنشورة 500-1,000 جنيه/طن.'),
					jsonb_build_object('publisher', 'العمار مصر', 'date', '2026-12-10', 'url', 'https://alamarmasr.com/brick-price-per-thousand-egypt-july-2026/', 'note', 'الطوب الأحمر الطفلي 24x11x6 سم، 3,500 جنيه للألف في القاهرة شامل النقل والتعتيق.'),
					jsonb_build_object('publisher', 'العمار مصر', 'date', '2026-12-05', 'url', 'https://alamarmasr.com/sand-gravel-price-egypt/', 'note', 'الرمل الناعم 220-300 جنيه/م3 جملة، ويصل إلى 680 جنيه/م3 تجزئة؛ السن والزلط 225-300 جنيه/م3 جملة.'),
					jsonb_build_object('publisher', 'QS Mind', 'date', '2026-12-12', 'url', 'https://qsmind.app/en/prices/egypt', 'note', 'أسعار السوق بالقاهرة، بدون ضريبة القيمة المضافة؛ السعر الفعلي يتغير حسب الكمية والمورد والنقل.')
				),
				'price_note', 'الأسعار الحالية مرجعية وليست عرض سعر ملزمًا. تكاليف الاستبدال تمثل المرجع المنشور، وأسعار البيع تضيف هامش توزيع/بيع معلن.'
			)
		)
	FROM public.organizations
	WHERE id = v_old_org_id
	RETURNING id INTO v_new_org_id;

	IF v_new_org_id IS NULL THEN
		RAISE EXCEPTION 'Existing organization % was not found', v_old_org_id;
	END IF;

	INSERT INTO public.branches (organization_id, code, name_ar, address, is_active)
	VALUES (v_new_org_id, 'BR-MAIN', 'الفرع الرئيسي - السادس من أكتوبر', 'المنطقة الصناعية - طريق الواحات - 6 أكتوبر', true)
	RETURNING id INTO v_branch_id;

	INSERT INTO public.warehouses (organization_id, branch_id, code, name_ar, address, is_scrap_yard, is_active)
	VALUES (v_new_org_id, v_branch_id, 'WH-STEEL', 'ساحة حديد التسليح', 'ساحة التشوين الرئيسية', false, true)
	RETURNING id INTO v_steel_warehouse_id;

	INSERT INTO public.warehouses (organization_id, branch_id, code, name_ar, address, is_scrap_yard, is_active)
	VALUES (v_new_org_id, v_branch_id, 'WH-CEMENT', 'مخزن الأسمنت والجبس', 'عنبر جاف ومغطى', false, true)
	RETURNING id INTO v_cement_warehouse_id;

	INSERT INTO public.warehouses (organization_id, branch_id, code, name_ar, address, is_scrap_yard, is_active)
	VALUES (v_new_org_id, v_branch_id, 'WH-AGG', 'ساحة الرمل والزلط', 'ساحة المواد السائبة', false, true)
	RETURNING id INTO v_aggregate_warehouse_id;

	INSERT INTO public.warehouses (organization_id, branch_id, code, name_ar, address, is_scrap_yard, is_active)
	VALUES (v_new_org_id, v_branch_id, 'WH-BRICK', 'ساحة الطوب والبلوك', 'ساحة مواد البناء', false, true)
	RETURNING id INTO v_brick_warehouse_id;

	INSERT INTO public.warehouses (organization_id, branch_id, code, name_ar, address, is_scrap_yard, is_active)
	VALUES (v_new_org_id, v_branch_id, 'WH-SCRAP', 'عنبر التوالف والهالك', 'مخزن عزل المواد التالفة', true, true)
	RETURNING id INTO v_scrap_warehouse_id;

	INSERT INTO public.product_categories (organization_id, code, name_ar) VALUES
		(v_new_org_id, 'CAT-STEEL', 'حديد التسليح والصلب'),
		(v_new_org_id, 'CAT-CEMENT', 'الأسمنت ومواد الربط'),
		(v_new_org_id, 'CAT-SAND', 'الرمل'),
		(v_new_org_id, 'CAT-AGGREGATE', 'الزلط والسن'),
		(v_new_org_id, 'CAT-BRICK', 'الطوب ومواد البناء');

	INSERT INTO public.brands (organization_id, name_ar) VALUES
		(v_new_org_id, 'حديد عز'),
		(v_new_org_id, 'بشاي للصلب'),
		(v_new_org_id, 'أسمنت السويدي'),
		(v_new_org_id, 'أسمنت السويس'),
		(v_new_org_id, 'أسمنت رمادي'),
		(v_new_org_id, 'رمل محاجر'),
		(v_new_org_id, 'زلط محاجر'),
		(v_new_org_id, 'مصانع العمار مصر');

	INSERT INTO public.suppliers (
		organization_id, code, name_ar, supplier_type, phone, current_balance, address, is_active
	) VALUES
		(v_new_org_id, 'SUP-EZZ', 'شركة حديد عز', 'FACTORY', '+20482657002', 0, 'مصنع مدينة السادات - المنوفية', true),
		(v_new_org_id, 'SUP-SUEZ', 'شركة السويس للأسمنت - Heidelberg Materials Egypt', 'FACTORY', '0225222000', 0, 'القطامية - طريق المعادي / العين السخنة', true),
		(v_new_org_id, 'SUP-SWEDY', 'مجموعة السويدي للصناعات', 'FACTORY', '+20228125011', 0, 'القاهرة الجديدة', true);

	INSERT INTO public.cashboxes (
		organization_id, branch_id, name_ar, type, opening_balance, current_balance, is_active
	) VALUES (v_new_org_id, v_branch_id, 'الخزينة النقدية الرئيسية', 'CASH', 0, 0, true)
	RETURNING id INTO v_cashbox_id;

	INSERT INTO public.cashboxes (
		organization_id, branch_id, name_ar, type, opening_balance, current_balance, is_active
	) VALUES (v_new_org_id, v_branch_id, 'الحساب البنكي الرئيسي', 'BANK', 0, 0, true)
	RETURNING id INTO v_bankbox_id;

	INSERT INTO public.payment_methods (
		organization_id, code, name_ar, method_type, cashbox_id,
		requires_proof_image, requires_verification, is_active, sort_order
	) VALUES
		(v_new_org_id, 'CASH', 'نقدي', 'CASH', v_cashbox_id, false, false, true, 1),
		(v_new_org_id, 'BANK_TRANSFER', 'تحويل بنكي', 'BANK_TRANSFER', v_bankbox_id, true, true, true, 2),
		(v_new_org_id, 'INSTAPAY', 'إنستاباي', 'INSTAPAY', v_bankbox_id, true, true, true, 3),
		(v_new_org_id, 'CHEQUE', 'شيك بنكي', 'CHEQUE', v_bankbox_id, true, true, true, 4),
		(v_new_org_id, 'WALLET', 'محفظة إلكترونية', 'WALLET', v_cashbox_id, true, true, true, 5);

	INSERT INTO public.roles (organization_id, code, name_ar, description, is_system, permissions_json)
	SELECT v_new_org_id, code, name_ar, description, is_system, permissions_json
	FROM public.roles
	WHERE organization_id = v_old_org_id
	ON CONFLICT (organization_id, code) DO NOTHING;

	INSERT INTO public.roles (organization_id, code, name_ar, description, is_system, permissions_json)
	SELECT v_new_org_id, 'ADMIN', 'مدير عام النظام', 'إدارة كاملة للمؤسسة الجديدة', true, COALESCE(v_admin_permissions, '{}'::jsonb)
	ON CONFLICT (organization_id, code) DO NOTHING;

	INSERT INTO public.role_permissions (role_id, permission_id)
	SELECT new_role.id, old_link.permission_id
	FROM public.roles old_role
	JOIN public.role_permissions old_link ON old_link.role_id = old_role.id
	JOIN public.roles new_role ON new_role.organization_id = v_new_org_id AND new_role.code = old_role.code
	WHERE old_role.organization_id = v_old_org_id
	ON CONFLICT DO NOTHING;

	DELETE FROM public.user_roles WHERE user_id = v_admin_id;
	INSERT INTO public.user_roles (user_id, role_id)
	SELECT v_admin_id, id FROM public.roles WHERE organization_id = v_new_org_id AND code = 'ADMIN';

	SELECT id INTO STRICT v_ton_id FROM public.units WHERE code = 'TON';
	SELECT id INTO STRICT v_bag_id FROM public.units WHERE code = 'BAG';
	SELECT id INTO STRICT v_kg_id FROM public.units WHERE code = 'KG';
	SELECT id INTO STRICT v_m3_id FROM public.units WHERE code = 'M3';
	SELECT id INTO STRICT v_thousand_bricks_id FROM public.units WHERE code = 'THOUSAND_BRICKS';

	INSERT INTO public.products (
		organization_id, category_id, brand_id, code, name_ar, base_unit_id,
		steel_diameter_mm, nominal_weight_per_m, bag_weight_kg, is_bulk,
		current_sale_price, wholesale_price, super_wholesale_price, vip_price,
		replacement_cost, min_reorder_qty, default_warehouse_id, is_active
	)
	SELECT
		v_new_org_id, category.id, brand.id, item.code, item.name_ar, unit.id,
		item.steel_diameter_mm, item.nominal_weight_per_m, item.bag_weight_kg, item.is_bulk,
		item.sale_price, item.wholesale_price, item.super_wholesale_price, item.vip_price,
		item.replacement_cost, item.min_reorder_qty, warehouse.id, true
	FROM (VALUES
		('STL-EZZ-10', 'حديد عز تسليح مشرشر قطر 10 مم', 'CAT-STEEL', 'حديد عز', 'TON', 10::numeric, 0.6170::numeric, NULL::numeric, false, 42582::numeric, 42350::numeric, 42250::numeric, 42150::numeric, 42082::numeric, 5::numeric, 'WH-STEEL'),
		('STL-EZZ-12', 'حديد عز تسليح مشرشر قطر 12 مم', 'CAT-STEEL', 'حديد عز', 'TON', 12::numeric, 0.8880::numeric, NULL::numeric, false, 42582::numeric, 42350::numeric, 42250::numeric, 42150::numeric, 42082::numeric, 5::numeric, 'WH-STEEL'),
		('STL-EZZ-16', 'حديد عز تسليح مشرشر قطر 16 مم', 'CAT-STEEL', 'حديد عز', 'TON', 16::numeric, 1.5800::numeric, NULL::numeric, false, 42582::numeric, 42350::numeric, 42250::numeric, 42150::numeric, 42082::numeric, 5::numeric, 'WH-STEEL'),
		('STL-EZZ-20', 'حديد عز تسليح مشرشر قطر 20 مم', 'CAT-STEEL', 'حديد عز', 'TON', 20::numeric, 2.4700::numeric, NULL::numeric, false, 42582::numeric, 42350::numeric, 42250::numeric, 42150::numeric, 42082::numeric, 5::numeric, 'WH-STEEL'),
		('STL-BSH-10', 'حديد بشاي تسليح مشرشر قطر 10 مم', 'CAT-STEEL', 'بشاي للصلب', 'TON', 10::numeric, 0.6170::numeric, NULL::numeric, false, 39000::numeric, 38800::numeric, 38650::numeric, 38550::numeric, 38500::numeric, 5::numeric, 'WH-STEEL'),
		('STL-BSH-12', 'حديد بشاي تسليح مشرشر قطر 12 مم', 'CAT-STEEL', 'بشاي للصلب', 'TON', 12::numeric, 0.8880::numeric, NULL::numeric, false, 39000::numeric, 38800::numeric, 38650::numeric, 38550::numeric, 38500::numeric, 5::numeric, 'WH-STEEL'),
		('CEM-GRY-425-50', 'أسمنت رمادي مقاوم 42.5 - شيكارة 50 كجم', 'CAT-CEMENT', 'أسمنت رمادي', 'BAG', NULL::numeric, NULL::numeric, 50::numeric, false, 240::numeric, 236::numeric, 232::numeric, 228::numeric, 202.40::numeric, 100::numeric, 'WH-CEMENT'),
		('CEM-SWD-425-50', 'أسمنت السويدي مقاوم 42.5 - شيكارة 50 كجم', 'CAT-CEMENT', 'أسمنت السويدي', 'BAG', NULL::numeric, NULL::numeric, 50::numeric, false, 220::numeric, 217::numeric, 214::numeric, 210::numeric, 182.50::numeric, 100::numeric, 'WH-CEMENT'),
		('CEM-SUEZ-425-50', 'أسمنت السويس 42.5 - شيكارة 50 كجم', 'CAT-CEMENT', 'أسمنت السويس', 'BAG', NULL::numeric, NULL::numeric, 50::numeric, false, 210.50::numeric, 207::numeric, 204::numeric, 200::numeric, 173::numeric, 100::numeric, 'WH-CEMENT'),
		('SND-FINE-M3', 'رمل ناعم مغسول - متر مكعب', 'CAT-SAND', 'رمل محاجر', 'M3', NULL::numeric, NULL::numeric, NULL::numeric, true, 680::numeric, 650::numeric, 620::numeric, 600::numeric, 280::numeric, 20::numeric, 'WH-AGG'),
		('SND-COARSE-M3', 'رمل خشن للمباني - متر مكعب', 'CAT-SAND', 'رمل محاجر', 'M3', NULL::numeric, NULL::numeric, NULL::numeric, true, 500::numeric, 480::numeric, 460::numeric, 440::numeric, 300::numeric, 20::numeric, 'WH-AGG'),
		('AGG-CRUSH-34-M3', 'زلط مكسر مقاس 3/4 - متر مكعب', 'CAT-AGGREGATE', 'زلط محاجر', 'M3', NULL::numeric, NULL::numeric, NULL::numeric, true, 650::numeric, 620::numeric, 600::numeric, 580::numeric, 275::numeric, 20::numeric, 'WH-AGG'),
		('BRK-CLAY-24116-1000', 'طوب أحمر طفلي مقاس 24x11x6 سم - ألف طوبة', 'CAT-BRICK', 'مصانع العمار مصر', 'THOUSAND_BRICKS', NULL::numeric, NULL::numeric, NULL::numeric, false, 3850::numeric, 3750::numeric, 3650::numeric, 3600::numeric, 3500::numeric, 5::numeric, 'WH-BRICK')
	) AS item(code, name_ar, category_code, brand_name, unit_code, steel_diameter_mm, nominal_weight_per_m, bag_weight_kg, is_bulk, sale_price, wholesale_price, super_wholesale_price, vip_price, replacement_cost, min_reorder_qty, warehouse_code)
	JOIN public.product_categories category ON category.organization_id = v_new_org_id AND category.code = item.category_code
	LEFT JOIN public.brands brand ON brand.organization_id = v_new_org_id AND brand.name_ar = item.brand_name
	JOIN public.units unit ON unit.code = item.unit_code
	JOIN public.warehouses warehouse ON warehouse.organization_id = v_new_org_id AND warehouse.code = item.warehouse_code;

	INSERT INTO public.product_unit_conversions (product_id, from_unit_id, to_unit_id, multiplier, version, is_active)
	SELECT product.id, v_ton_id, v_bag_id, 20, 1, true
	FROM public.products product
	WHERE product.organization_id = v_new_org_id AND product.base_unit_id = v_bag_id
		AND product.code LIKE 'CEM-%'
	ON CONFLICT (product_id, from_unit_id, to_unit_id, version) DO NOTHING;

	INSERT INTO public.product_unit_conversions (product_id, from_unit_id, to_unit_id, multiplier, version, is_active)
	SELECT product.id, v_ton_id, v_kg_id, 1000, 1, true
	FROM public.products product
	WHERE product.organization_id = v_new_org_id AND product.code LIKE 'STL-%'
	ON CONFLICT (product_id, from_unit_id, to_unit_id, version) DO NOTHING;

	INSERT INTO public.product_price_history (product_id, price_type, old_price, new_price, reason, changed_by, effective_at)
	SELECT product.id, 'SALE_PRICE', 0, product.current_sale_price,
		'سعر بدء مرجعي بتاريخ 2026-12-11/12؛ التكلفة مرجع منشور وسعر البيع يتضمن تقدير علاوة التوزيع، وليس عرض مورد ملزمًا.',
		v_admin_id, '2026-12-11 00:00:00+02'::timestamptz
	FROM public.products product
	WHERE product.organization_id = v_new_org_id;

	INSERT INTO public.user_roles (user_id, role_id)
	SELECT v_admin_id, role.id
	FROM public.roles role
	WHERE role.organization_id = v_new_org_id AND role.code = 'ADMIN'
	ON CONFLICT DO NOTHING;

	UPDATE public.profiles
	SET organization_id = v_new_org_id,
			branch_id = v_branch_id,
			updated_at = now()
	WHERE id = v_admin_id;

	UPDATE public.organizations
	SET settings = COALESCE(settings, '{}'::jsonb) || jsonb_build_object(
		'archived_data_workspace', true,
		'archived_at', now(),
		'archive_note', 'تم حفظ الفواتير ودفاتر المخزون والمالية دون حذف؛ المؤسسة التشغيلية الجديدة تحتوي كتالوجًا نظيفًا.'
	),
	updated_at = now()
	WHERE id = v_old_org_id;

	INSERT INTO public.audit_logs (organization_id, user_id, action, entity_name, entity_id, new_values)
	VALUES (
		v_new_org_id, v_admin_id, 'SWITCH_TO_REAL_CATALOG', 'organizations', v_new_org_id,
		jsonb_build_object('archived_organization_id', v_old_org_id, 'product_count', 13, 'opening_stock_created', false, 'transactions_created', false)
	);
END;
$$;
