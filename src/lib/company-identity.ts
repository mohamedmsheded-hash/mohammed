export interface OrganizationIdentityRecord {
  name_ar?: string | null;
  tax_number?: string | null;
  commercial_reg?: string | null;
  settings?: Record<string, any> | null;
}

export interface ResolvedCompanyIdentity {
  name: string;
  address: string;
  phone: string;
  whatsapp: string;
  commercialReg: string;
  taxNumber: string;
  metaLine: string;
}

/**
 * Extracts company print identity strictly from the organization settings record.
 * Never returns literal/invented fallbacks: empty values stay empty.
 */
export function resolveCompanyIdentity(
  org: OrganizationIdentityRecord | null | undefined
): ResolvedCompanyIdentity {
  const settings = org?.settings && typeof org.settings === "object" ? org.settings : {};
  const name = String(org?.name_ar || "").trim();
  const address = String(settings.address || "").trim();
  const phone = String(settings.hotline || settings.phone || settings.mobile || "").trim();
  const whatsapp = String(settings.whatsapp || "").trim();
  const commercialReg = String(org?.commercial_reg || "").trim();
  const taxNumber = String(org?.tax_number || "").trim();

  const metaParts: string[] = [];
  if (address) metaParts.push(address);
  if (phone) metaParts.push(`ت: ${phone}`);
  if (whatsapp && whatsapp !== phone) metaParts.push(`واتساب: ${whatsapp}`);
  if (commercialReg) metaParts.push(`س.ت: ${commercialReg}`);
  if (taxNumber) metaParts.push(`ب.ض: ${taxNumber}`);

  return {
    name,
    address,
    phone,
    whatsapp,
    commercialReg,
    taxNumber,
    metaLine: metaParts.join(" | "),
  };
}
