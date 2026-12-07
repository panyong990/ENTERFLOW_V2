import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { getAccounts, getClientApplications, hashPassword, saveClientApplications, verifyPassword } from "../store/accounts";

export type Role =
  | "owner"
  | "operations"
  | "sales"
  | "accounting"
  | "production"
  | "warehouse"
  | "logistics"
  | "admin"
  | "client";

export interface RoleMeta {
  label: string;
  short: string;
  bg: string;
  fg: string;
  avatarBg: string;
}

export const roleMetas: Record<Role, RoleMeta> = {
  owner:      { label: "Owner / CEO",          short: "OW", bg: "#FEF3C7", fg: "#92400E", avatarBg: "#C9A84C" },
  operations: { label: "Operations Manager",   short: "OP", bg: "#FEE2E2", fg: "#991B1B", avatarBg: "#C8102E" },
  sales:      { label: "Sales Manager",        short: "SM", bg: "#FFE4E6", fg: "#9F1239", avatarBg: "#E11D48" },
  accounting: { label: "Accounting Secretary", short: "AC", bg: "#DCFCE7", fg: "#166534", avatarBg: "#16A34A" },
  production: { label: "Production Manager",   short: "PM", bg: "#DBEAFE", fg: "#1D4ED8", avatarBg: "#1A2B4A" },
  warehouse:  { label: "Warehouse Staff",      short: "WH", bg: "#E2E8F0", fg: "#475569", avatarBg: "#64748B" },
  logistics:  { label: "Logistics Personnel",  short: "LG", bg: "#FFEDD5", fg: "#9A3412", avatarBg: "#D97706" },
  admin:      { label: "Admin",                short: "AD", bg: "#EDE9FE", fg: "#5B21B6", avatarBg: "#7C3AED" },
  client:     { label: "Client",               short: "CL", bg: "#EFF6FF", fg: "#1E40AF", avatarBg: "#2563EB" },
};

export const staffAccounts: { email: string; password: string; role: Role; name: string }[] = import.meta.env.DEV ? [
  { email: "owner@enter-fil.com",     password: "demo", role: "owner",      name: "T. Mendoza" },
  { email: "ops@enter-fil.com",       password: "demo", role: "operations", name: "M. Aquino" },
  { email: "sales@enter-fil.com",     password: "demo", role: "sales",      name: "R. Santos" },
  { email: "finance@enter-fil.com",   password: "demo", role: "accounting", name: "L. Cruz" },
  { email: "production@enter-fil.com",password: "demo", role: "production", name: "J. Reyes" },
  { email: "warehouse@enter-fil.com", password: "demo", role: "warehouse",  name: "F. Santos" },
  { email: "logistics@enter-fil.com", password: "demo", role: "logistics",  name: "P. Tan" },
  { email: "admin@enter-fil.com",     password: "demo", role: "admin",      name: "A. Garcia" },
] : [];

export const clientAccounts: { email: string; password: string; role: Role; name: string }[] = import.meta.env.DEV ? [
  { email: "client@be-aerospace.com", password: "demo", role: "client", name: "B.E. Aerospace" },
] : [];

const companyAddressFields = [
  { key: "addressProvince", id: "registration-province", label: "Province" },
  { key: "addressCity", id: "registration-city", label: "City / Municipality" },
  { key: "addressBarangay", id: "registration-barangay", label: "Barangay" },
  { key: "addressZip", id: "registration-zip", label: "ZIP / Postal code" },
  { key: "addressStreet", id: "registration-street", label: "Building / Unit / Lot / Block / Street" },
] as const;

type CompanyAddressFields = Record<(typeof companyAddressFields)[number]["key"], string>;

const emptyRegistration = {
  companyName: "", addressProvince: "", addressCity: "", addressBarangay: "", addressZip: "", addressStreet: "",
  representativeFirstName: "", representativeMiddleName: "", representativeLastName: "", phone: "", username: "",
};

export function formatRegistrationAddress({ addressStreet, addressBarangay, addressCity, addressProvince, addressZip }: CompanyAddressFields) {
  return `${addressStreet.trim()}, ${addressBarangay.trim()}, ${addressCity.trim()}, ${addressProvince.trim()} ${addressZip.trim()}`;
}

export function validateClientRegistration(
  registration: typeof emptyRegistration,
  email: string,
  password: string,
  confirmPassword?: string
) {
  const errors: Record<string, string> = {};
  if (!registration.companyName.trim()) errors.companyName = "Company name is required.";
  else if ([...registration.companyName.trim()].length > 200) errors.companyName = "Company name must contain 1 to 200 characters.";
  for (const { key, label } of companyAddressFields) {
    const value = registration[key].trim();
    if (!value) errors[key] = `${label} is required.`;
    else if (key === "addressZip" && !/^[0-9]{4}$/.test(value)) errors[key] = "ZIP / Postal code must be four digits.";
    else if (!value.isWellFormed()) errors[key] = `Enter valid text for ${label}.`;
  }
  if (companyAddressFields.every(({ key }) => !errors[key]) && [...formatRegistrationAddress(registration)].length > 255) {
    errors.companyAddress = "The complete company address must contain 255 characters or fewer.";
  }
  for (const [field, label] of [["representativeFirstName", "First name"], ["representativeLastName", "Last name"]] as const) {
    const value = registration[field].trim();
    if (!value) errors[field] = `${label} is required.`;
    else if ([...value].length > 160) errors[field] = `${label} must contain 160 characters or fewer.`;
  }
  if ([...registration.representativeMiddleName.trim()].length > 160) errors.representativeMiddleName = "Middle name must contain 160 characters or fewer.";
  const representativeName = [registration.representativeFirstName, registration.representativeMiddleName, registration.representativeLastName].map(value => value.trim()).filter(Boolean).join(" ");
  if ([...representativeName].length > 160) errors.representativeLastName = "The complete representative name must contain 160 characters or fewer.";
  if (!email.trim()) errors.email = "Email is required.";
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || [...email.trim()].length > 254) errors.email = "Enter a valid email address.";
  if (!registration.username.trim()) errors.username = "Username is required.";
  else if ([...registration.username.trim()].length > 100) errors.username = "Username must contain 1 to 100 characters.";
  if (password.length < 8 || password.length > 1024) errors.password = "Password must contain 8 to 1024 characters.";
  if (confirmPassword !== undefined && password !== confirmPassword) errors.confirmPassword = "Passwords do not match.";
  if (registration.phone.trim() && [...registration.phone.trim()].length > 40) errors.phone = "Phone must contain 40 characters or less.";
  return errors;
}

interface Props {
  onLogin: (role: Role, name: string) => void;
  onRealLogin?: () => Promise<void>;
  sessionError?: string;
}

export function createDemoQuickLoginHandler(
  account: Pick<(typeof staffAccounts)[number], "email" | "role" | "name">,
  options: {
    isEnabled: () => boolean;
    readAccounts: typeof getAccounts;
    onLogin: (role: Role, name: string) => void;
    onUnavailable: (message: string) => void;
  }
) {
  return () => {
    if (!options.isEnabled()) return;
    let accounts;
    try {
      accounts = options.readAccounts();
    } catch {
      options.onUnavailable("Demo account data is unavailable.");
      return;
    }
    const saved = accounts.find((candidate) =>
      candidate.email.toLocaleLowerCase() === account.email.toLocaleLowerCase()
      && candidate.type === (account.role === "client" ? "client" : "employee")
    );
    if (saved && !saved.active) {
      options.onUnavailable("This account is deactivated.");
      return;
    }
    // The fixed Demo preset determines the workspace; local state only
    // blocks an account explicitly marked inactive.
    options.onLogin(account.role, account.name);
  };
}

export function Login({ onLogin, onRealLogin, sessionError }: Props) {
  const [mode,setMode]=useState<"real"|"demo">("real");
  const [busy,setBusy]=useState(false);
  const submitLocked=useRef(false);
  const [fieldErrors,setFieldErrors]=useState<Record<string,string>>({});
  const [page, setPage] = useState<"staff" | "client">("client");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState("");
  const [isRegistering, setIsRegistering] = useState(false);
  const [registration, setRegistration] = useState(emptyRegistration);
  const [successNotice, setSuccessNotice] = useState("");

  useEffect(() => {
    setShowPassword(false);
    setShowConfirmPassword(false);
  }, [isRegistering, page, mode]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if(busy||submitLocked.current)return;
    setError('');setFieldErrors({});
    const submittingRegistration = page === "client" && isRegistering;
    if (submittingRegistration) {
      const registrationErrors = validateClientRegistration(registration, email, password, confirmPassword);
      if (Object.keys(registrationErrors).length) {
        setFieldErrors(registrationErrors);
        setError("Please correct the highlighted registration details.");
        return;
      }
    }
    const companyAddress = submittingRegistration ? formatRegistrationAddress(registration) : "";
    if(mode==='real') {
      submitLocked.current=true;setBusy(true);
      try {
        if(submittingRegistration) {
          await api('/api/auth/register',{public:true,method:'POST',body:{companyName:registration.companyName.trim(),companyAddress,representativeFirstName:registration.representativeFirstName.trim(),representativeMiddleName:registration.representativeMiddleName.trim(),representativeLastName:registration.representativeLastName.trim(),phone:registration.phone.trim(),username:registration.username.trim(),email:email.trim(),password}});
          setPassword('');setConfirmPassword('');setIsRegistering(false);setRegistration(emptyRegistration);
          setSuccessNotice("Application submitted successfully. Enter-Fil staff must approve it before portal login is available.");
          setError('');
        } else {
          await api('/api/auth/login',{public:true,method:'POST',body:{identifier:email.trim(),password}});
          setPassword('');await onRealLogin?.();
        }
      } catch(cause) {const failure=cause as {message?:string;errors?:Record<string,string>};setError(failure.message??'Service unavailable.');setFieldErrors(failure.errors??{});}
      finally {submitLocked.current=false;setBusy(false);}
      return;
    }
    if(!import.meta.env.DEV)return;
    const normalizedEmail = email.trim().toLocaleLowerCase();
    if (submittingRegistration) {
      const companyName = registration.companyName.trim();
      const representativeFirstName = registration.representativeFirstName.trim();
      const representativeMiddleName = registration.representativeMiddleName.trim();
      const representativeLastName = registration.representativeLastName.trim();
      const contactPerson = [representativeFirstName, representativeMiddleName, representativeLastName].filter(Boolean).join(" ");
      const username = registration.username.trim();
      const phone = registration.phone.trim();
      if (!companyName || !companyAddress || !representativeFirstName || !representativeLastName || !username || !email.trim() || !password) {
        setError("Company name and address, representative first and last name, email, username, and password are required.");
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        setError("Enter a valid email address.");
        return;
      }
      const accounts = getAccounts();
      const applications = getClientApplications();
      if (accounts.some((account) =>
        account.email.toLocaleLowerCase() === normalizedEmail
        || account.username.toLocaleLowerCase() === username.toLocaleLowerCase()
        || (account.type === "client" && account.name.trim().toLocaleLowerCase() === companyName.toLocaleLowerCase())
      ) || applications.some((application) =>
        application.status === "pending" && (
          application.email.toLocaleLowerCase() === normalizedEmail
          || application.username.toLocaleLowerCase() === username.toLocaleLowerCase()
          || application.companyName.trim().toLocaleLowerCase() === companyName.toLocaleLowerCase()
        )
      )) {
        setError("An account or pending application already uses this company, email address, or username.");
        return;
      }
      submitLocked.current=true;setBusy(true);
      try {
        const passwordHash = await hashPassword(password);
        saveClientApplications([...applications, {
          id: crypto.randomUUID(),
          companyName,
          companyAddress,
          contactPerson,
          representativeFirstName,
          representativeMiddleName: representativeMiddleName || null,
          representativeLastName,
          email: normalizedEmail,
          username,
          phone,
          passwordHash,
          submittedAt: new Date().toISOString(),
          status: "pending",
        }]);
        setIsRegistering(false);
        setSuccessNotice("Application submitted successfully. Enter-Fil staff must approve it before portal login is available.");
        setEmail("");
        setPassword("");
        setConfirmPassword("");
        setRegistration(emptyRegistration);
        setError("");
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Unable to submit your application.");
      } finally {submitLocked.current=false;setBusy(false);}
      return;
    }
    const match = getAccounts().find((account) =>
      account.type === (page === "staff" ? "employee" : "client")
      && account.active
      && (account.email.toLocaleLowerCase() === normalizedEmail
        || account.username.toLocaleLowerCase() === email.trim().toLocaleLowerCase())
    );
    let validCredentials = false;
    try {
      validCredentials = match ? await verifyPassword(match, password) : false;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to verify credentials.");
      return;
    }
    if (!match || !validCredentials) { setError("Invalid credentials."); return; }
    onLogin(match.role, match.name);
  };

  const quickLogin = (acct: { email: string; password: string; role: Role; name: string }) => {
    createDemoQuickLoginHandler(acct, {
      isEnabled: () => import.meta.env.DEV && !busy && !submitLocked.current,
      readAccounts: getAccounts,
      onLogin: (role, name) => {setMode("demo");setError("");setFieldErrors({});onLogin(role, name);},
      onUnavailable: setError,
    })();
  };

  const switchPage = (p: "staff" | "client") => {
    setPage(p); setEmail(""); setPassword(""); setConfirmPassword(""); setError(""); setFieldErrors({}); setSuccessNotice(""); setIsRegistering(false);
  };

  /* ─── STAFF LOGIN ─── */
  if (page === "staff") {
    return (
      <div className="size-full overflow-y-auto flex items-center justify-center font-dm py-6 px-4" style={{ backgroundColor: "#0D1B2E", minHeight: "100vh" }}>
        <div className="w-full max-w-[480px] my-auto" style={{ boxShadow: "0 24px 64px rgba(0,0,0,0.5)" }}>
          <div className="rounded-t-2xl px-6 py-5 sm:px-8 sm:py-7" style={{ backgroundColor: "#1A2B4A" }}>
            <div className="flex items-center gap-3 mb-5">
              <span style={{ fontSize: 30, color: "#C8102E", fontWeight: 800 }}>▲</span>
              <div>
                <div className="font-syne" style={{ fontSize: 20, fontWeight: 800, color: "white", lineHeight: 1, letterSpacing: 0.5 }}>ENTER-FLOW</div>
                <div className="font-dm" style={{ fontSize: 11, color: "rgba(255,255,255,0.45)", letterSpacing: 0.6 }}>ERP System</div>
              </div>
            </div>
            <div className="font-syne" style={{ fontSize: 22, fontWeight: 700, color: "white", lineHeight: 1.1 }}>Staff Login</div>
            <p className="font-dm mt-1" style={{ fontSize: 13, color: "rgba(255,255,255,0.55)" }}>Access your ERP workspace.</p>
          </div>

          <div className="rounded-b-2xl bg-white px-6 py-5 sm:px-8 sm:py-6">
            <form onSubmit={submit} className="flex flex-col gap-4">
              {sessionError&&<p role="alert" className="text-sm text-red-700">{sessionError}</p>}
              {Object.keys(fieldErrors).length>0&&<div role="alert" className="rounded border border-red-200 p-3 text-xs text-red-700">{Object.entries(fieldErrors).map(([key,value])=><p key={key}>{key}: {value}</p>)}</div>}
              {successNotice&&<div role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{successNotice}</div>}
              <div className="flex flex-col gap-1.5">
                <label className="font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>Email or username</label>
                <input aria-label="Email or username" type="text" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@enter-fil.com"
                  className="font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400"
                  style={{ fontSize: 13 }} autoComplete="email" />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>Password</label>
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                  className="font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400"
                  style={{ fontSize: 13 }} autoComplete="current-password" />
              </div>

              {error && (
                <div className="font-dm rounded-md px-3 py-2" style={{ fontSize: 12, color: "#991B1B", backgroundColor: "#FEF2F2", border: "1px solid #FECACA" }}>{error}</div>
              )}

              <button disabled={busy} aria-busy={busy} type="submit" className="flex items-center justify-center gap-2 py-3 rounded-md text-white font-dm hover:opacity-90 mt-1"
                style={{ backgroundColor: "#C8102E", fontSize: 13, fontWeight: 700, letterSpacing: 0.5 }}>
                {busy?"Signing in...":"Sign In"} <ArrowRight size={15} strokeWidth={2.5} />
              </button>

              <p className="font-dm text-center" style={{ fontSize: 12, color: "#64748B" }}>For password assistance, contact an authorized administrator.</p>
            </form>

            <div className="mt-4 pt-4 border-t border-slate-200 text-center">
              <button onClick={() => switchPage("client")} className="font-dm hover:underline" style={{ fontSize: 12, color: "#64748B" }}>
                Client? Access your portal <span style={{ color: "#C8102E", fontWeight: 600 }}>→</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  /* ─── CLIENT LOGIN ─── */
  return (
    <div className={`${isRegistering ? "min-h-screen w-full items-start py-5" : "size-full items-center py-6"} overflow-y-auto flex justify-center font-dm px-4`} style={{ backgroundColor: "#F4F6F9", minHeight: "100vh" }}>
      <div className={`w-full ${isRegistering ? "max-w-[880px]" : "max-w-[440px]"} bg-white rounded-2xl overflow-hidden my-auto`} style={{ boxShadow: "0 10px 40px rgba(15,23,42,0.1)", border: "1px solid #E2E8F0" }}>
        <div className={`${isRegistering ? "px-5 pt-6 pb-5 sm:px-8 sm:pt-8 sm:pb-6" : "px-8 pt-8 pb-6"} border-b border-slate-200`}>
          <div className="flex items-center gap-3 mb-5">
            <span style={{ fontSize: 30, color: "#C8102E", fontWeight: 800 }}>▲</span>
            <div>
              <div className="font-syne" style={{ fontSize: 18, fontWeight: 800, color: "#0F172A", lineHeight: 1 }}>ENTER-FLOW</div>
              <div className="font-dm" style={{ fontSize: 11, color: "#64748B", letterSpacing: 0.5 }}>Industrial Products · Client Portal</div>
            </div>
          </div>
          <div className="font-syne" style={{ fontSize: 22, fontWeight: 700, color: "#0F172A", lineHeight: 1.1 }}>{isRegistering ? "Client Registration" : "Sign In"}</div>
          <p className="font-dm mt-1" style={{ fontSize: 13, color: "#64748B" }}>{isRegistering ? "Submit your company details for account review." : "Access your ERP workspace or Client Portal."}</p>
        </div>

        <div className={isRegistering ? "px-4 py-5 sm:px-6 sm:py-6 lg:px-8" : "px-8 py-6"}>
          <form onSubmit={submit} className="flex flex-col gap-4" noValidate={isRegistering}>
              {sessionError&&<p role="alert" className="text-sm text-red-700">{sessionError}</p>}
              {Object.keys(fieldErrors).length>0&&<div role="alert" className="rounded border border-red-200 p-3 text-xs text-red-700">{Object.entries(fieldErrors).map(([key,value])=><p key={key}>{key === "confirmPassword" ? "Confirm password" : key === "companyAddress" ? "Company address" : companyAddressFields.find(field => field.key === key)?.label ?? key}: {value}</p>)}</div>}
              {successNotice&&<div role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{successNotice}</div>}
            {isRegistering && (
              <>
                <section aria-labelledby="company-information-heading" className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:p-5">
                  <h3 id="company-information-heading" className="text-xs font-bold uppercase tracking-wide text-slate-700">Company information</h3>
                  <div className="grid gap-3">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="registration-company" className="font-dm text-xs font-semibold text-slate-600">Registered company name <span aria-hidden="true">*</span></label>
                      <input id="registration-company" required maxLength={200} aria-invalid={!!fieldErrors.companyName} value={registration.companyName} onChange={(e) => setRegistration({ ...registration, companyName: e.target.value })} className="w-full rounded-md border border-slate-200 px-3 py-2.5 font-dm outline-none focus-visible:ring-2 focus-visible:ring-blue-600" />
                      {fieldErrors.companyName && <p className="text-xs text-red-700">{fieldErrors.companyName}</p>}
                    </div>
                    <fieldset className="min-w-0" aria-invalid={!!fieldErrors.companyAddress} aria-describedby={fieldErrors.companyAddress ? "registration-address-error" : undefined}>
                      <legend className="mb-2 font-dm text-xs font-bold text-slate-700">Company address</legend>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {companyAddressFields.map(({ key, id, label }) => (
                          <div key={key} className={`flex min-w-0 flex-col gap-1.5${key === "addressStreet" ? " sm:col-span-2" : ""}`}>
                            <label htmlFor={id} className="font-dm text-xs font-semibold text-slate-600">{label} <span aria-hidden="true">*</span></label>
                            <input id={id} type="text" required inputMode={key === "addressZip" ? "numeric" : undefined}
                              pattern={key === "addressZip" ? "[0-9]{4}" : undefined}
                              placeholder={key === "addressProvince" ? "e.g. Bulacan or Metro Manila" : undefined}
                              aria-invalid={!!fieldErrors[key]} aria-describedby={fieldErrors[key] ? `${id}-error` : undefined}
                              value={registration[key]} onChange={(e) => setRegistration({ ...registration, [key]: e.target.value })}
                              className="w-full rounded-md border border-slate-200 px-3 py-2.5 font-dm outline-none focus-visible:ring-2 focus-visible:ring-blue-600" />
                            {fieldErrors[key] && <p id={`${id}-error`} className="text-xs text-red-700">{fieldErrors[key]}</p>}
                          </div>
                        ))}
                      </div>
                      {fieldErrors.companyAddress && <p id="registration-address-error" className="mt-2 text-xs text-red-700">{fieldErrors.companyAddress}</p>}
                    </fieldset>
                  </div>
                </section>
                <section aria-labelledby="representative-heading" className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:p-5">
                  <h3 id="representative-heading" className="text-xs font-bold uppercase tracking-wide text-slate-700">Authorized representative</h3>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="registration-first-name" className="font-dm text-xs font-semibold text-slate-600">First name <span aria-hidden="true">*</span></label>
                      <input id="registration-first-name" required maxLength={160} aria-invalid={!!fieldErrors.representativeFirstName} value={registration.representativeFirstName} onChange={(e) => setRegistration({ ...registration, representativeFirstName: e.target.value })} placeholder="First or given name" className="w-full rounded-md border border-slate-200 px-3 py-2.5 font-dm outline-none focus-visible:ring-2 focus-visible:ring-blue-600" />
                      {fieldErrors.representativeFirstName && <p className="text-xs text-red-700">{fieldErrors.representativeFirstName}</p>}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="registration-middle-name" className="font-dm text-xs font-semibold text-slate-600">Middle name <span className="font-normal text-slate-500">(optional)</span></label>
                      <input id="registration-middle-name" maxLength={160} aria-invalid={!!fieldErrors.representativeMiddleName} value={registration.representativeMiddleName} onChange={(e) => setRegistration({ ...registration, representativeMiddleName: e.target.value })} placeholder="Middle name" className="w-full rounded-md border border-slate-200 px-3 py-2.5 font-dm outline-none focus-visible:ring-2 focus-visible:ring-blue-600" />
                      {fieldErrors.representativeMiddleName && <p className="text-xs text-red-700">{fieldErrors.representativeMiddleName}</p>}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="registration-last-name" className="font-dm text-xs font-semibold text-slate-600">Last name <span aria-hidden="true">*</span></label>
                      <input id="registration-last-name" required maxLength={160} aria-invalid={!!fieldErrors.representativeLastName} value={registration.representativeLastName} onChange={(e) => setRegistration({ ...registration, representativeLastName: e.target.value })} placeholder="Last or family name" className="w-full rounded-md border border-slate-200 px-3 py-2.5 font-dm outline-none focus-visible:ring-2 focus-visible:ring-blue-600" />
                      {fieldErrors.representativeLastName && <p className="text-xs text-red-700">{fieldErrors.representativeLastName}</p>}
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="registration-phone" className="font-dm text-xs font-semibold text-slate-600">Contact number <span className="font-normal text-slate-500">(optional)</span></label>
                    <input id="registration-phone" type="tel" maxLength={40} aria-invalid={!!fieldErrors.phone} value={registration.phone} onChange={(e) => setRegistration({ ...registration, phone: e.target.value })} className="w-full rounded-md border border-slate-200 px-3 py-2.5 font-dm outline-none focus-visible:ring-2 focus-visible:ring-blue-600" />
                    {fieldErrors.phone && <p className="text-xs text-red-700">{fieldErrors.phone}</p>}
                  </div>
                </section>
                <section aria-labelledby="credentials-heading" className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:p-5">
                  <h3 id="credentials-heading" className="text-xs font-bold uppercase tracking-wide text-slate-700">Account credentials</h3>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="registration-username" className="font-dm text-xs font-semibold text-slate-600">Username <span aria-hidden="true">*</span></label>
                      <input id="registration-username" required maxLength={100} aria-invalid={!!fieldErrors.username} value={registration.username} onChange={(e) => setRegistration({ ...registration, username: e.target.value })} className="w-full rounded-md border border-slate-200 px-3 py-2.5 font-dm outline-none focus-visible:ring-2 focus-visible:ring-blue-600" />
                      {fieldErrors.username && <p className="text-xs text-red-700">{fieldErrors.username}</p>}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="login-identifier" className="font-dm text-xs font-semibold text-slate-600">Email address <span aria-hidden="true">*</span></label>
                      <input id="login-identifier" aria-label="Email address" aria-invalid={!!fieldErrors.email} type="email" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourcompany.com" className="w-full rounded-md border border-slate-200 px-3 py-2.5 font-dm outline-none focus-visible:ring-2 focus-visible:ring-blue-600" />
                      {fieldErrors.email && <p className="text-xs text-red-700">{fieldErrors.email}</p>}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="login-password" className="font-dm text-xs font-semibold text-slate-600">Set password <span aria-hidden="true">*</span></label>
                      <div className="relative w-full">
                        <input id="login-password" type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={8} maxLength={1024} aria-invalid={!!fieldErrors.password} value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-md border border-slate-200 px-3 py-2.5 pr-10 font-dm outline-none focus-visible:ring-2 focus-visible:ring-blue-600" />
                        <button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "Hide password" : "Show password"} title={showPassword ? "Hide password" : "Show password"} className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-md text-slate-400 hover:text-[#1A2B4A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400">
                          {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                        </button>
                      </div>
                      <p className="text-xs text-slate-500">Use 8–1024 characters.</p>
                      {fieldErrors.password && <p className="text-xs text-red-700">{fieldErrors.password}</p>}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="confirm-password" className="font-dm text-xs font-semibold text-slate-600">Confirm password <span aria-hidden="true">*</span></label>
                      <div className="relative w-full">
                        <input id="confirm-password" type={showConfirmPassword ? "text" : "password"} autoComplete="new-password" required maxLength={1024} aria-invalid={!!fieldErrors.confirmPassword} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="w-full rounded-md border border-slate-200 px-3 py-2.5 pr-10 font-dm outline-none focus-visible:ring-2 focus-visible:ring-blue-600" />
                        <button type="button" onClick={() => setShowConfirmPassword(value => !value)} aria-label={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"} title={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"} className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-md text-slate-400 hover:text-[#1A2B4A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400">
                          {showConfirmPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                        </button>
                      </div>
                      {fieldErrors.confirmPassword && <p className="text-xs text-red-700">{fieldErrors.confirmPassword}</p>}
                    </div>
                  </div>
                </section>
              </>
            )}
            {!isRegistering && <>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="login-identifier" className="font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>Email or username</label>
                <input id="login-identifier" aria-label="Email or username" type="text" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourcompany.com" className="font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13 }} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="login-password" className="font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>Password</label>
                <div className="relative w-full">
                  <input id="login-password" type={showPassword ? "text" : "password"} autoComplete="current-password" required maxLength={1024} aria-invalid={!!fieldErrors.password} value={password} onChange={(e) => setPassword(e.target.value)} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13, paddingRight: 40 }} />
                {(
                  <button
                    type="button"
                    onClick={() => setShowPassword(value => !value)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    title={showPassword ? "Hide password" : "Show password"}
                    className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-md text-slate-400 hover:text-[#1A2B4A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                  >
                    {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  </button>
                )}
                </div>
              </div>
            </>}

            {error && (
              <div role="alert" className="font-dm rounded-md px-3 py-2" style={{ fontSize: 12, color: "#991B1B", backgroundColor: "#FEF2F2", border: "1px solid #FECACA" }}>{error}</div>
            )}

            <button disabled={busy} aria-busy={busy} type="submit" className={`${isRegistering ? "w-full" : ""} flex items-center justify-center gap-2 py-3 rounded-md text-white font-dm hover:opacity-90 mt-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#C8102E]`}
              style={{ backgroundColor: "#C8102E", fontSize: isRegistering ? 14 : 13, fontWeight: 700, letterSpacing: 0.5 }}>
              {busy?"Submitting...":isRegistering ? "Submit registration" : "Sign In"} <ArrowRight size={15} strokeWidth={2.5} />
            </button>
          </form>

            <div className="mt-4 text-center">
              <button type="button" onClick={() => { setIsRegistering((value) => !value); setEmail(""); setPassword(""); setConfirmPassword(""); setRegistration(emptyRegistration); setError(""); setFieldErrors({}); setSuccessNotice(""); }}
                className="font-dm hover:underline" style={{ fontSize: 12, color: "#C8102E" }}>
                {isRegistering ? "Already have an account? Sign in" : "New client? Apply for portal access"}
              </button>
            </div>

            <div className="mt-3 text-center">
              <button type="button" onClick={() => switchPage("staff")} className="font-dm hover:underline" style={{ fontSize: 12, color: "#64748B" }}>
                Employee? Access staff sign in
              </button>
            </div>


        </div>
      </div>
    </div>
  );
}
