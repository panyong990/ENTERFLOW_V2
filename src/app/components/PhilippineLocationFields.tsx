import { useEffect, useId, useState, type ComponentProps, type ReactNode } from "react";
import { registrationEntryError } from "../lib/registrationPolicy.mjs";
import { SearchableInput } from "./SearchableInput";

type City = { code: string; name: string; barangays: string[] };
type Area = { code: string; name: string; independent: boolean; cities: City[] };
type Region = { code: string; name: string; areas: Area[] };
type Location = { province: string; cityMunicipality: string; barangay: string };
type Key = keyof Location;
const empty: Location = { province: "", cityMunicipality: "", barangay: "" };
const equal = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
const unique = (values: string[]) => [...new Set(values)].sort((a,b) => a.localeCompare(b));
const provinceName = (r: Region, a: Area) => a.independent ? (r.code === "1300000000" ? "Metro Manila" : "No province (independent city)") : a.name;
type ReferenceData = { regions: Region[]; zipByCity: Record<string, string[]> };
let cached: Promise<ReferenceData> | undefined;
function loadLocations(): Promise<ReferenceData> {
  return cached ??= Promise.all([
    import("../lib/philippineLocations.mjs").then(module => module.default as Region[]),
    import("../lib/philippinePostalCodes.mjs").then(module => module.default as Record<string, string[]>).catch(() => ({})),
  ]).then(([regions, zipByCity]) => ({regions, zipByCity})).catch(error => { cached = undefined; throw error; });
}

function Choice({ id, label, value, options, onChange, disabled, required, className, error, describedBy }: {
  id: string; label: string; value: string; options: string[]; onChange: (v: string) => void;
  disabled?: boolean; required?: boolean; className: string; error?: string; describedBy?: string;
}) {
  return <div className="flex min-w-0 flex-col gap-1.5">
    <label htmlFor={id} className="font-dm text-xs font-semibold text-slate-600">{label}{required && <span aria-hidden="true"> *</span>}</label>
    <SearchableInput id={id} value={value} options={options} onValueChange={onChange} disabled={disabled} required={required}
      placeholder={`Search ${label.toLowerCase()}`} className={className} aria-invalid={Boolean(error)}
      aria-describedby={[error ? `${id}-error` : undefined, describedBy].filter(Boolean).join(" ") || undefined}
    />
    {error && <p id={`${id}-error`} className="text-xs text-red-700">{error}</p>}
  </div>;
}

export function PhilippineLocationFields({ value, onChange, ids, errors = {}, disabled, required = true, allowManual = false, className, describedBy, renderPostalCode }: {
  value: Location; onChange: (v: Location, suggestedZip?: string) => void; renderPostalCode: (options: readonly string[]) => ReactNode;
  ids: Record<Key, string>; errors?: Partial<Record<Key, string>>;
  disabled?: boolean; required?: boolean; allowManual?: boolean; className: string; describedBy?: string;
}) {
  const regionId = useId();
  const [{regions, zipByCity}, setReferenceData] = useState<ReferenceData>({regions: [], zipByCity: {}});
  const [failed, setFailed] = useState(false);
  const [chosenRegion, setChosenRegion] = useState("");
  const [manual, setManual] = useState(false);
  useEffect(() => {
    let active = true;
    loadLocations().then(data => { if (active) setReferenceData(data); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);
  const matches = regions.filter(r => r.areas.some(a => equal(provinceName(r,a),value.province) && (!value.cityMunicipality || a.cities.some(c => equal(c.name,value.cityMunicipality)))));
  const region = chosenRegion ? regions.find(r => r.code === chosenRegion) : (matches.length === 1 ? matches[0] : undefined);
  const provinces = region ? unique(region.areas.map(a => provinceName(region,a))) : [];
  const cities = region ? region.areas.filter(a => equal(provinceName(region,a),value.province)).flatMap(a => a.cities) : [];
  const city = cities.find(c => equal(c.name,value.cityMunicipality));
  const uniqueZip = (code?: string) => code && zipByCity[code]?.length === 1 ? zipByCity[code][0] : undefined;
  const unmatched = Boolean(regions.length && ((value.province && !provinces.some(p => equal(p,value.province))) || (value.cityMunicipality && !city) || (value.barangay && !city?.barangays.some(b => equal(b,value.barangay)))));
  const manualMode = allowManual && (manual || (unmatched && !chosenRegion) || failed);
  if (manualMode) return <>
    {!failed && <div className="sm:col-span-2"><Choice id={regionId} label="Region" value="" options={regions.map(r => r.name)} className={className} disabled={disabled || !regions.length} onChange={name => {
      const selected = regions.find(r => equal(r.name, name));
      if (selected) { setChosenRegion(selected.code); setManual(false); }
    }}/></div>}
    {([['province','Province'],['cityMunicipality','City / Municipality'],['barangay','Barangay']] as const).map(([key,label]) => <div key={key} className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={ids[key]} className="font-dm text-xs font-semibold text-slate-600">{label}</label>
      <input id={ids[key]} value={value[key]} disabled={disabled} required={required} className={className} aria-invalid={Boolean(errors[key])} aria-describedby={errors[key] ? `${ids[key]}-error` : describedBy} onChange={e => {
        const next = e.currentTarget.value;
        if (registrationEntryError(key, next)) return;
        setManual(true);
        onChange({...value,[key]:next});
      }}/>
      {errors[key] && <p id={`${ids[key]}-error`} className="text-xs text-red-700">{errors[key]}</p>}
    </div>)}
    {renderPostalCode([])}
  </>;
  const regionName = region?.name || "";
  return <>
    <div className="sm:col-span-2">
      <Choice id={regionId} label="Region" value={regionName} options={regions.map(r => r.name)} className={className} required={required} error={!region && regions.length ? errors.province : undefined} disabled={disabled || !regions.length} onChange={name => { setChosenRegion(regions.find(r => equal(r.name,name))?.code || ""); if (!allowManual) onChange({...empty}); }}/>
      {!regions.length && <p role={failed ? "alert" : "status"} className="mt-1 text-xs text-slate-600">{failed ? "Location data could not load. Reload the page before registering." : "Loading Philippine locations..."}</p>}
    </div>
    <Choice key={`province-${region?.code || ''}`} id={ids.province} label="Province" value={value.province} options={provinces} className={className} required={required} disabled={disabled || !region} error={region ? errors.province : undefined} describedBy={describedBy} onChange={province => { setChosenRegion(region?.code || ""); onChange({province,cityMunicipality:"",barangay:""}); }}/>
    <Choice key={`city-${region?.code || ''}-${value.province}`} id={ids.cityMunicipality} label="City / Municipality" value={value.cityMunicipality} options={unique(cities.map(c=>c.name))} className={className} required={required} disabled={disabled || !value.province || !region} error={errors.cityMunicipality} describedBy={describedBy} onChange={cityMunicipality => onChange({...value,cityMunicipality,barangay:""}, uniqueZip(cities.find(c => equal(c.name,cityMunicipality))?.code))}/>
    <Choice key={`barangay-${city?.code || ''}`} id={ids.barangay} label="Barangay" value={value.barangay} options={unique(city?.barangays || [])} className={className} required={required} disabled={disabled || !city} error={errors.barangay} describedBy={describedBy} onChange={barangay=>onChange({...value,barangay}, uniqueZip(city?.code))}/>
    {renderPostalCode(city ? (zipByCity[city.code] ?? []) : [])}
  </>;
}

// Short practical category labels, based on PSA PSIC sections; free text remains
// available for a more precise industry or a legacy value.
const industries = ["Agriculture, Forestry and Fishing","Mining and Quarrying","Manufacturing","Electricity and Utilities","Water and Waste Management","Construction","Wholesale and Retail Trade","Transportation and Storage","Accommodation and Food Service","Information and Communication","Finance and Insurance","Real Estate","Professional, Scientific and Technical Services","Administrative and Support Services","Public Administration","Education","Health and Social Work","Arts and Recreation","Other Services","Household Activities","Extraterritorial Organizations"];
export function IndustryInput(props: Omit<ComponentProps<typeof SearchableInput>, "options" | "allowCustom">) {
  return <SearchableInput {...props} options={industries} allowCustom />;
}
