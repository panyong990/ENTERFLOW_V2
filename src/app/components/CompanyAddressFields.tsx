import { useId } from "react";
import { PhilippineLocationFields } from "./PhilippineLocationFields";
import { registrationEntryError } from "../lib/registrationPolicy.mjs";
import { SearchableInput } from "./SearchableInput";

const fields = [
  ["province", "Province"],
  ["cityMunicipality", "City / Municipality"],
  ["barangay", "Barangay"],
  ["postalCode", "ZIP / Postal code"],
  ["addressLine1", "Building / Unit / Lot / Block / Street"],
] as const;

export type CompanyAddress = Record<(typeof fields)[number][0], string>;
export type CompanyAddressProfile = Partial<{ [Key in keyof CompanyAddress]: string | null }> & {
  companyAddress?: string | null;
};

export function hasCompanyAddressParts(profile?: CompanyAddressProfile | null) {
  return Boolean(profile?.province && profile.cityMunicipality && profile.barangay);
}

export function companyAddressDraft(profile?: CompanyAddressProfile | null): CompanyAddress {
  return {
    province: profile?.province ?? "",
    cityMunicipality: profile?.cityMunicipality ?? "",
    barangay: profile?.barangay ?? "",
    postalCode: hasCompanyAddressParts(profile) ? profile?.postalCode ?? "" : "",
    addressLine1: hasCompanyAddressParts(profile) ? profile?.addressLine1 ?? "" : "",
  };
}

export function changedCompanyAddress(profile: CompanyAddressProfile | null | undefined, draft: CompanyAddress | null) {
  if (!draft) return undefined;
  const baseline = companyAddressDraft(profile);
  const normalized = { ...draft };
  for (const [key] of fields) normalized[key] = draft[key].trim();
  return fields.some(([key]) => normalized[key] !== baseline[key]) ? normalized : undefined;
}

export function validateCompanyAddressDraft(address: CompanyAddress): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const [key, label] of fields) {
    if (!address[key] || !address[key].isWellFormed()) errors[key] = `Enter a valid ${label.toLowerCase()}.`;
  }
  if (address.postalCode && !/^[0-9]{4}$/.test(address.postalCode)) errors.postalCode = "ZIP / Postal code must be four digits.";
  const { addressLine1, barangay, cityMunicipality, province, postalCode } = address;
  if (!Object.keys(errors).length && [...`${addressLine1}, ${barangay}, ${cityMunicipality}, ${province} ${postalCode}`].length > 255) {
    errors.companyAddress = "The complete company address must contain 255 characters or fewer.";
  }
  return errors;
}

export function CompanyAddressFields({ profile, value, onChange, errors = {}, disabled }: {
  profile?: CompanyAddressProfile | null;
  value: CompanyAddress;
  onChange: (value: CompanyAddress) => void;
  errors?: Record<string, string>;
  disabled?: boolean;
}) {
  const fieldId = useId();
  const inputClass = "mt-1 block w-full rounded-md border border-slate-200 px-3 py-2.5 text-sm font-normal text-slate-800 outline-none focus:border-red-300 aria-invalid:border-red-600";
  const fieldProps = (key: "postalCode" | "addressLine1") => ({
    id: `${fieldId}-${key}`,
    value: value[key],
    disabled,
    "aria-invalid": Boolean(errors[key] || errors.companyAddress),
    "aria-describedby": errors[key] ? `${fieldId}-${key}-error` : errors.companyAddress ? `${fieldId}-error` : undefined,
    className: inputClass,
  });
  function editField(key: "postalCode" | "addressLine1", text: string) {
    if (!registrationEntryError(key, text)) onChange({ ...value, [key]: text });
  }
  return <fieldset disabled={disabled} className="min-w-0">
    <legend className="mb-2 font-dm text-sm font-semibold text-slate-800">Company address</legend>
    {!hasCompanyAddressParts(profile) && (profile?.companyAddress || profile?.addressLine1) &&
      <p className="mb-2 whitespace-pre-line font-dm text-xs text-slate-600">
        Existing address · {profile.companyAddress || profile.addressLine1}
      </p>}
    <div className="grid gap-3 sm:grid-cols-2">
      <PhilippineLocationFields value={value} onChange={(location, suggestedZip) => {
        const changed = location.province !== value.province || location.cityMunicipality !== value.cityMunicipality;
        onChange({...value,...location,postalCode:changed ? (suggestedZip ?? "") : value.postalCode});
      }} ids={{province:`${fieldId}-province`,cityMunicipality:`${fieldId}-cityMunicipality`,barangay:`${fieldId}-barangay`}}
        errors={errors} disabled={disabled} required={false} allowManual className={inputClass} describedBy={errors.companyAddress ? `${fieldId}-error` : undefined}
        renderPostalCode={options => <div className="min-w-0 font-dm text-xs font-semibold text-slate-600">
          <label htmlFor={`${fieldId}-postalCode`}>ZIP / Postal code</label>
          <SearchableInput {...fieldProps("postalCode")} inputMode="numeric" options={options} allowCustom onValueChange={text => editField("postalCode", text)} />
          {errors.postalCode && <span id={`${fieldId}-postalCode-error`} role="alert" className="mt-1 block text-red-700">{errors.postalCode}</span>}
        </div>}/>
      <div className="min-w-0 font-dm text-xs font-semibold text-slate-600 sm:col-span-2">
        <label htmlFor={`${fieldId}-addressLine1`}>Building / Unit / Lot / Block / Street</label>
        <input {...fieldProps("addressLine1")} onChange={event => editField("addressLine1", event.currentTarget.value)} />
        {errors.addressLine1 && <span id={`${fieldId}-addressLine1-error`} role="alert" className="mt-1 block text-red-700">{errors.addressLine1}</span>}
      </div>
    </div>
    {errors.companyAddress && <p id={`${fieldId}-error`} role="alert" className="mt-2 font-dm text-xs text-red-700">{errors.companyAddress}</p>}
  </fieldset>;
}
