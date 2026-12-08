import { registrationUsernameError } from "../lib/registrationPolicy.mjs";
import { validEmail } from "../lib/emailSyntax.mjs";
import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import { composeRepresentativeName, isSingleLine, newPasswordError, normalizePhilippinePhone, phoneError, phoneRequiredError, registrationEntryError, representativeNameErrors } from "../lib/registrationPolicy.mjs";
import { PhilippineLocationFields, IndustryInput } from "./PhilippineLocationFields";
import { SearchableInput } from "./SearchableInput";
import { RepresentativeNameInput } from "./RepresentativeNameInput";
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
  { key: "addressProvince", label: "Province" },
  { key: "addressCity", label: "City / Municipality" },
  { key: "addressBarangay", label: "Barangay" },
  { key: "addressZip", label: "ZIP / Postal code" },
  { key: "addressStreet", label: "Building / Unit / Lot / Block / Street" },
] as const;

type CompanyAddressFields = Record<(typeof companyAddressFields)[number]["key"], string>;

const emptyRegistration = {
  companyName: "", industry: "", addressProvince: "", addressCity: "", addressBarangay: "", addressZip: "", addressStreet: "",
  representativeFirstName: "", representativeMiddleName: "", representativeLastName: "", phone: "", username: "",
};

type RegistrationField = keyof typeof emptyRegistration | "email" | "password" | "confirmPassword";

const registrationErrorLabels: Record<string, string> = {
  ...Object.fromEntries(companyAddressFields.map(({ key, label }) => [key, label.toLowerCase()])),
  companyName: "company name", companyAddress: "company address", industry: "industry",
  representativeFirstName: "first name", representativeMiddleName: "middle name", representativeLastName: "last name",
  username: "username", email: "email", password: "password", confirmPassword: "password confirmation", phone: "phone",
};

const registrationInputClass = "w-full rounded-md border border-slate-200 px-3 py-2.5 font-dm outline-none focus-visible:ring-2 focus-visible:ring-blue-600 aria-invalid:border-red-600 aria-invalid:focus-visible:ring-red-600";
const registrationAddressErrorFields: Record<string, string> = {
  province: "addressProvince", cityMunicipality: "addressCity", barangay: "addressBarangay",
  postalCode: "addressZip", addressLine1: "addressStreet",
};

function registrationErrorMessage(message: string) {
  const readable = message.replace(/\b[a-z]+(?:[A-Z][A-Za-z]*)\b/g, key => registrationErrorLabels[key] ?? key);
  return readable.charAt(0).toUpperCase() + readable.slice(1);
}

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
  const industry = registration.industry.trim();
  if (!industry || !industry.isWellFormed()) errors.industry = "Industry is required.";
  else if ([...industry].length > 120) errors.industry = "Industry must contain 120 characters or fewer.";
  for (const { key, label } of companyAddressFields) {
    const value = registration[key].trim();
    if (!value) errors[key] = `${label} is required.`;
    else if (key === "addressZip" && !/^[0-9]{4}$/.test(value)) errors[key] = "ZIP / Postal code must be four digits.";
    else if (!value.isWellFormed()) errors[key] = `Enter valid text for ${label}.`;
  }
  if (companyAddressFields.every(({ key }) => !errors[key]) && [...formatRegistrationAddress(registration)].length > 255) {
    errors.companyAddress = "The complete company address must contain 255 characters or fewer.";
  }
  Object.assign(errors, representativeNameErrors(registration));
  if (!email.trim()) errors.email = "Email is required.";
  else if (!validEmail(email.trim().toLowerCase())) errors.email = "Enter a valid email address.";
  if (!registration.username.trim()) errors.username = "Username is required.";
  else {
    const usernameError = registrationUsernameError(registration.username);
    if (usernameError) errors.username = usernameError;
  }
  const passwordError = newPasswordError(password);
  if (passwordError) errors.password = passwordError;
  if (confirmPassword !== undefined && password !== confirmPassword) errors.confirmPassword = "Passwords do not match.";
  const normalizedPhone = normalizePhilippinePhone(registration.phone);
  if (normalizedPhone === null) errors.phone = phoneRequiredError;
  else if (normalizedPhone === undefined) errors.phone = phoneError;
  for (const [field, value] of Object.entries(registration)) {
    if (!value.isWellFormed() || !isSingleLine(value)) errors[field] ??= "Enter valid text on a single line.";
  }
  for (const [field, value] of Object.entries(registration)) {
    const entryError = registrationEntryError(field, value);
    if (entryError) errors[field] ??= entryError;
  }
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


type AvailabilityField = "companyName" | "username" | "email";
type AvailabilityStatus = "idle" | "checking" | "available" | "unavailable" | "invalid-domain" | "error";

const availabilityMessages: Record<AvailabilityField, string> = {
  companyName: "This company is already registered.",
  username: "This username is unavailable.",
  email: "This email address is unavailable.",
};

const availabilitySuccess: Record<AvailabilityField, string> = {
  companyName: "Company name is available.",
  username: "Username is available.",
  email: "Email address is available.",
};

function useRegistrationAvailability(
  field: AvailabilityField,
  rawValue: string,
  active: boolean
) {
  const value = field === "username" ? rawValue : rawValue.trim();

  const [result, setResult] = useState<{
    value: string;
    status: AvailabilityStatus;
  }>({ value: "", status: "idle" });

  useEffect(() => {
    if (!active || !value ||
        registrationEntryError(field, value) ||
        (field === "username" && registrationUsernameError(value)) ||
        (field === "email" && !validEmail(value.toLowerCase()))) {
      setResult({ value: "", status: "idle" });
      return;
    }

    let live = true;
    const controller = new AbortController();

    setResult({ value, status: "checking" });

    const timer = window.setTimeout(async () => {
      try {
        const data = await api<{ available: boolean; reason?: string }>(
          "/api/auth/register/availability",
          {
            public: true,
            method: "POST",
            body: { field, value },
            signal: controller.signal,
            timeoutMs: 5000,
          }
        );

        if (live) setResult({
          value,
          status: data.reason === "domain" ? "invalid-domain"
            : data.available === true ? "available"
            : data.available === false ? "unavailable" : "error"
        });
      } catch {
        if (live) setResult({ value, status: "error" });
      }
    }, 500);

    return () => {
      live = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [field, value, active]);

  return active && result.value === value
    ? result.status : "idle";
}

function RegistrationAvailabilityFeedback({
  field, id, status
}: {
  field: AvailabilityField;
  id: string;
  status: AvailabilityStatus;
}) {
  if (status === "idle") return null;

  const color = status === "unavailable" || status === "invalid-domain"
    ? "text-red-700"
    : status === "available"
      ? "text-emerald-700"
      : "text-slate-500";

  return (
    <p id={id} aria-live="polite"
      className={"text-xs " + color}>
      {status === "invalid-domain" ? "Enter an email address with a valid mail domain."
        : status === "unavailable" ? availabilityMessages[field]
        : status === "available" ? availabilitySuccess[field]
        : status === "checking" ? "Checking availability..."
        : "Availability could not be checked. Registration will check again when you submit."}
    </p>
  );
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
  const availabilityActive =
    mode === "real" && page === "client" && isRegistering;

  const availability = {
    companyName: useRegistrationAvailability(
      "companyName", registration.companyName, availabilityActive),
    username: useRegistrationAvailability(
      "username", registration.username, availabilityActive),
    email: useRegistrationAvailability(
      "email", email, availabilityActive),
  };

  const emailFormatError =
    availabilityActive && email.trim() && !validEmail(email.trim().toLowerCase())
      ? "Enter a valid email address." : "";

  const availabilityConflict = (field: RegistrationField) =>
    (field === "companyName" ||
     field === "username" ||
     field === "email") &&
    (availability[field] === "unavailable" || availability[field] === "invalid-domain");

  const [successNotice, setSuccessNotice] = useState("");
  const registrationForm = useRef<HTMLFormElement>(null);
  const [invalidSubmitCount, setInvalidSubmitCount] = useState(0);

  useEffect(() => {
    setShowPassword(false);
    setShowConfirmPassword(false);
  }, [isRegistering, page, mode]);

  useEffect(() => {
    const firstInvalid = registrationForm.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
    firstInvalid?.focus({ preventScroll: true });
    firstInvalid?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [invalidSubmitCount]);

  function showRegistrationErrors(errors: Record<string, string>) {
    setFieldErrors(errors);
    setInvalidSubmitCount(count => count + 1);
  }

  function editRegistrationField(field: RegistrationField, value: string) {
    const entryError = field === "username" ? undefined : registrationEntryError(field, value);
    if (entryError) { setFieldErrors(current => ({ ...current, [field]: entryError })); return; }
    let nextRegistration = registration;
    if (field === "email") setEmail(value);
    else if (field === "password") setPassword(value);
    else if (field === "confirmPassword") setConfirmPassword(value);
    else {
      nextRegistration = { ...registration, [field]: value };
      setRegistration(nextRegistration);
    }

    const affectedFields: string[] = [field];
    if (companyAddressFields.some(({ key }) => key === field)) affectedFields.push("companyAddress");
    if (field === "representativeFirstName" || field === "representativeMiddleName") affectedFields.push("representativeLastName");
    if (field === "password") affectedFields.push("confirmPassword");

    setFieldErrors(current => {
      if (field === "username" && value) {
        const usernameError = registrationUsernameError(value, true);
        if (usernameError) return { ...current, username: usernameError };
      }
      if (!affectedFields.some(key => current[key]) && !((confirmPassword && field === "password") || (field === "confirmPassword" && value))) return current;
      const validation = validateClientRegistration(nextRegistration,
        field === "email" ? value : email,
        field === "password" ? value : password,
        field === "confirmPassword" ? value : confirmPassword);
      const next = { ...current };
      for (const key of affectedFields) {
        if (!current[key] && !(key === "confirmPassword" && (confirmPassword || field === "confirmPassword"))) continue;
        if (validation[key]) next[key] = validation[key];
        else delete next[key];
      }
      return next;
    });
  }

  function editLocation(value: { province: string; cityMunicipality: string; barangay: string }, suggestedZip?: string) {
    const changed = value.province !== registration.addressProvince || value.cityMunicipality !== registration.addressCity;
    const next = { ...registration, addressProvince: value.province, addressCity: value.cityMunicipality, addressBarangay: value.barangay, addressZip: changed ? (suggestedZip ?? "") : registration.addressZip };
    setRegistration(next);
    setFieldErrors(current => {
      const result = {...current};
      const validation = validateClientRegistration(next, email, password, confirmPassword);
      for (const key of ["addressProvince", "addressCity", "addressBarangay", "addressZip", "companyAddress"]) {
        if (current[key]) { if (validation[key]) result[key] = validation[key]; else delete result[key]; }
      }
      return result;
    });
  }


  function registrationFieldInfo(field: RegistrationField, id: string, groupErrorId?: string) {
    const hasAvailability =
      field === "companyName" || field === "username" || field === "email";

    return {
      id,
      "aria-invalid": !!fieldErrors[field] || availabilityConflict(field) ||
        (field === "addressStreet" && !!groupErrorId) || (field === "email" && !!emailFormatError),
      "aria-describedby": [
        (fieldErrors[field] || (field === "email" && emailFormatError)) ? id + "-error" : undefined,
        groupErrorId,
        hasAvailability && !fieldErrors[field] &&
          availability[field] !== "idle"
          ? id + "-availability" : undefined
      ].filter(Boolean).join(" ") || undefined,
    };
  }

  function registrationFieldProps(field: RegistrationField, id: string, groupErrorId?: string) {
    return {
      ...registrationFieldInfo(field, id, groupErrorId),
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => editRegistrationField(field, event.currentTarget.value),
    };
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if(busy||submitLocked.current)return;
    setError('');setFieldErrors({});
    const submittingRegistration = page === "client" && isRegistering;
    if (submittingRegistration) {
      const registrationErrors = validateClientRegistration(registration, email, password, confirmPassword);
      for (const field of ["companyName", "username", "email"] as const) {
        if (availabilityConflict(field)) {
          registrationErrors[field] ??= availability[field] === "invalid-domain"
            ? "Enter an email address with a valid mail domain."
            : availabilityMessages[field];
        }
      }

      if (Object.keys(registrationErrors).length) {
        showRegistrationErrors(registrationErrors);
        return;
      }
    }
    const companyAddress = submittingRegistration ? formatRegistrationAddress(registration) : "";
    if(mode==='real') {
      submitLocked.current=true;setBusy(true);
      try {
        if(submittingRegistration) {
          const addressComponents = {
            province: registration.addressProvince.trim(), cityMunicipality: registration.addressCity.trim(),
            barangay: registration.addressBarangay.trim(), postalCode: registration.addressZip.trim(),
            addressLine1: registration.addressStreet.trim(),
          };
          await api('/api/auth/register',{public:true,method:'POST',body:{companyName:registration.companyName.trim(),companyAddress,addressComponents,industry:registration.industry.trim(),representativeFirstName:registration.representativeFirstName.trim(),representativeMiddleName:registration.representativeMiddleName.trim(),representativeLastName:registration.representativeLastName.trim(),phone:registration.phone.trim(),username:registration.username.trim(),email:email.trim(),password}});
          setPassword('');setConfirmPassword('');setIsRegistering(false);setRegistration(emptyRegistration);
          setSuccessNotice("Application submitted successfully. Enter-Fil staff must approve it before portal login is available.");
          setError('');
        } else {
          await api('/api/auth/login',{public:true,method:'POST',body:{identifier:email.trim(),password,portal:page}});
          setPassword('');await onRealLogin?.();
        }
      } catch (cause) {
        const failure = cause as { status?: number; message?: string; errors?: Record<string, string> };
        if (submittingRegistration) {
          const details = [400, 409, 422].includes(failure.status ?? 0) ? Object.entries(failure.errors ?? {}) : [];
          const inline = details.map(([key, message]) => [Object.hasOwn(registrationAddressErrorFields, key) ? registrationAddressErrorFields[key] : key, message])
            .filter(([key, message]) => Object.hasOwn(registrationErrorLabels, key) && typeof message === "string" && message.trim());
          if (inline.length) showRegistrationErrors(Object.fromEntries(inline.map(([key, message]) => [key, registrationErrorMessage(message)])));
          if (!inline.length || inline.length !== details.length) setError(registrationErrorMessage(failure.message ?? "Service unavailable."));
        } else {
          setError(failure.message ?? "Service unavailable.");
          setFieldErrors(failure.errors ?? {});
        }
      }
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
      const contactPerson = composeRepresentativeName(registration);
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
          industry: registration.industry.trim(),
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
    if (busy || submitLocked.current) return;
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
            <div className="font-syne" style={{ fontSize: 22, fontWeight: 700, color: "white", lineHeight: 1.1 }}>Staff Sign In</div>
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
                <label htmlFor="staff-password" className="font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>Password</label>
                <div className="relative w-full">
                  <input id="staff-password" type={showPassword ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)}
                    className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400"
                    style={{ fontSize: 13, paddingRight: 40 }} autoComplete="current-password" />
                  <button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "Hide password" : "Show password"} title={showPassword ? "Hide password" : "Show password"}
                    className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-md text-slate-400 hover:text-[#1A2B4A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400">
                    {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                  </button>
                </div>
              </div>

              {error && (
                <div role="alert" className="font-dm rounded-md px-3 py-2" style={{ fontSize: 12, color: "#991B1B", backgroundColor: "#FEF2F2", border: "1px solid #FECACA" }}>{error}</div>
              )}

              <button disabled={busy} aria-busy={busy} type="submit" className="flex items-center justify-center gap-2 py-3 rounded-md text-white font-dm hover:opacity-90 mt-1"
                style={{ backgroundColor: "#C8102E", fontSize: 13, fontWeight: 700, letterSpacing: 0.5 }}>
                {busy?"Signing in...":"Sign In"} <ArrowRight size={15} strokeWidth={2.5} />
              </button>

              <p className="font-dm text-center" style={{ fontSize: 12, color: "#64748B" }}>For password assistance, contact an authorized administrator.</p>
            </form>

            <div className="mt-4 pt-4 border-t border-slate-200 text-center">
              <button disabled={busy} onClick={() => switchPage("client")} className="font-dm hover:underline" style={{ fontSize: 12, color: "#64748B" }}>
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
          <div className="font-syne" style={{ fontSize: 22, fontWeight: 700, color: "#0F172A", lineHeight: 1.1 }}>{isRegistering ? "Client Registration" : "Client Portal Sign In"}</div>
          <p className="font-dm mt-1" style={{ fontSize: 13, color: "#64748B" }}>{isRegistering ? "Submit your company details for account review." : "Access your orders, quotations, and account."}</p>
        </div>

        <div className={isRegistering ? "px-4 py-5 sm:px-6 sm:py-6 lg:px-8" : "px-8 py-6"}>
          <form ref={isRegistering ? registrationForm : undefined} onSubmit={submit} className="flex flex-col gap-4" noValidate={isRegistering}>
              {sessionError&&<p role="alert" className="text-sm text-red-700">{sessionError}</p>}
              {!isRegistering && Object.keys(fieldErrors).length>0&&<div role="alert" className="rounded border border-red-200 p-3 text-xs text-red-700">{Object.entries(fieldErrors).map(([key,value])=><p key={key}>{key}: {value}</p>)}</div>}
              {successNotice&&<div role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{successNotice}</div>}
            {isRegistering && (
              <>
                <section aria-labelledby="company-information-heading" className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:p-5">
                  <h3 id="company-information-heading" className="text-xs font-bold uppercase tracking-wide text-slate-700">Company information</h3>
                  <div className="grid gap-3">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="registration-company" className="font-dm text-xs font-semibold text-slate-600">Registered company name <span aria-hidden="true">*</span></label>
                      <input {...registrationFieldProps("companyName", "registration-company")} required value={registration.companyName} className={registrationInputClass} />
                      {fieldErrors.companyName && <p id="registration-company-error" className="text-xs text-red-700">{fieldErrors.companyName}</p>}
                      {!fieldErrors.companyName && <RegistrationAvailabilityFeedback field="companyName" id="registration-company-availability" status={availability.companyName} />}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="registration-industry" className="font-dm text-xs font-semibold text-slate-600">Industry <span aria-hidden="true">*</span></label>
                      <IndustryInput {...registrationFieldInfo("industry", "registration-industry")} required value={registration.industry}
                        onValueChange={value => editRegistrationField("industry", value)} placeholder="Choose a category or type your industry" className={registrationInputClass} />
                      {fieldErrors.industry && <p id="registration-industry-error" className="text-xs text-red-700">{fieldErrors.industry}</p>}
                    </div>
                    <fieldset className="min-w-0" aria-invalid={!!fieldErrors.companyAddress} aria-describedby={fieldErrors.companyAddress ? "registration-address-error" : undefined}>
                      <legend className="mb-2 font-dm text-xs font-bold text-slate-700">Company address</legend>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <PhilippineLocationFields key={isRegistering ? "register" : "login"} value={{province:registration.addressProvince,cityMunicipality:registration.addressCity,barangay:registration.addressBarangay}}
                          onChange={editLocation} ids={{province:"registration-province",cityMunicipality:"registration-city",barangay:"registration-barangay"}}
                          errors={{province:fieldErrors.addressProvince,cityMunicipality:fieldErrors.addressCity,barangay:fieldErrors.addressBarangay}}
                          className={registrationInputClass} describedBy={fieldErrors.companyAddress ? "registration-address-error" : undefined}
                          renderPostalCode={options => <div className="flex min-w-0 flex-col gap-1.5">
                            <label htmlFor="registration-zip" className="font-dm text-xs font-semibold text-slate-600">ZIP / Postal code <span aria-hidden="true">*</span></label>
                            <SearchableInput {...registrationFieldInfo("addressZip", "registration-zip", fieldErrors.companyAddress ? "registration-address-error" : undefined)}
                              required inputMode="numeric" pattern="[0-9]{4}" value={registration.addressZip} className={registrationInputClass}
                              options={options} allowCustom onValueChange={value => editRegistrationField("addressZip", value)} />
                            {fieldErrors.addressZip && <p id="registration-zip-error" className="text-xs text-red-700">{fieldErrors.addressZip}</p>}
                          </div>}/>
                        <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
                          <label htmlFor="registration-street" className="font-dm text-xs font-semibold text-slate-600">Building / Unit / Lot / Block / Street <span aria-hidden="true">*</span></label>
                          <input {...registrationFieldProps("addressStreet", "registration-street", fieldErrors.companyAddress ? "registration-address-error" : undefined)}
                            required value={registration.addressStreet} className={registrationInputClass} />
                          {fieldErrors.addressStreet && <p id="registration-street-error" className="text-xs text-red-700">{fieldErrors.addressStreet}</p>}
                        </div>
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
                      <RepresentativeNameInput {...registrationFieldInfo("representativeFirstName", "registration-first-name")} required value={registration.representativeFirstName} onValueChange={value => editRegistrationField("representativeFirstName", value)} placeholder="First or given name" className={registrationInputClass} />
                      {fieldErrors.representativeFirstName && <p id="registration-first-name-error" className="text-xs text-red-700">{fieldErrors.representativeFirstName}</p>}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="registration-middle-name" className="font-dm text-xs font-semibold text-slate-600">Middle name <span className="font-normal text-slate-500">(optional)</span></label>
                      <RepresentativeNameInput {...registrationFieldInfo("representativeMiddleName", "registration-middle-name")} value={registration.representativeMiddleName} onValueChange={value => editRegistrationField("representativeMiddleName", value)} placeholder="Middle name" className={registrationInputClass} />
                      {fieldErrors.representativeMiddleName && <p id="registration-middle-name-error" className="text-xs text-red-700">{fieldErrors.representativeMiddleName}</p>}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="registration-last-name" className="font-dm text-xs font-semibold text-slate-600">Last name <span aria-hidden="true">*</span></label>
                      <RepresentativeNameInput {...registrationFieldInfo("representativeLastName", "registration-last-name")} required value={registration.representativeLastName} onValueChange={value => editRegistrationField("representativeLastName", value)} placeholder="Last or family name" className={registrationInputClass} />
                      {fieldErrors.representativeLastName && <p id="registration-last-name-error" className="text-xs text-red-700">{fieldErrors.representativeLastName}</p>}
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="registration-phone" className="font-dm text-xs font-semibold text-slate-600">Contact number <span aria-hidden="true">*</span></label>
                    <input {...registrationFieldProps("phone", "registration-phone")} type="tel" inputMode="tel" required placeholder="e.g. 09171234567" value={registration.phone} className={registrationInputClass} />
                    {fieldErrors.phone && <p id="registration-phone-error" className="text-xs text-red-700">{fieldErrors.phone}</p>}
                  </div>
                </section>
                <section aria-labelledby="credentials-heading" className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:p-5">
                  <h3 id="credentials-heading" className="text-xs font-bold uppercase tracking-wide text-slate-700">Account credentials</h3>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="registration-username" className="font-dm text-xs font-semibold text-slate-600">Username <span aria-hidden="true">*</span></label>
                      <input {...registrationFieldProps("username", "registration-username")} required minLength={3} autoComplete="username" value={registration.username} className={registrationInputClass} />
                      {fieldErrors.username && <p id="registration-username-error" className="text-xs text-red-700">{fieldErrors.username}</p>}
                      {!fieldErrors.username && <RegistrationAvailabilityFeedback field="username" id="registration-username-availability" status={availability.username} />}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="login-identifier" className="font-dm text-xs font-semibold text-slate-600">Email address <span aria-hidden="true">*</span></label>
                      <input {...registrationFieldProps("email", "login-identifier")} aria-label="Email address" type="text" inputMode="email" autoComplete="email" required value={email} placeholder="you@yourcompany.com" className={registrationInputClass} />
                      {(fieldErrors.email || emailFormatError) && <p id="login-identifier-error" className="text-xs text-red-700">{fieldErrors.email || emailFormatError}</p>}
                      {!fieldErrors.email && !emailFormatError && <RegistrationAvailabilityFeedback field="email" id="login-identifier-availability" status={availability.email} />}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="login-password" className="font-dm text-xs font-semibold text-slate-600">Set password <span aria-hidden="true">*</span></label>
                      <div className="relative w-full">
                        <input {...registrationFieldProps("password", "login-password")} type={showPassword ? "text" : "password"} autoComplete="new-password" required value={password} className={`${registrationInputClass} pr-10`} />
                        <button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "Hide password" : "Show password"} title={showPassword ? "Hide password" : "Show password"} className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-md text-slate-400 hover:text-[#1A2B4A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400">
                          {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                        </button>
                      </div>
                      {fieldErrors.password && <p id="login-password-error" className="text-xs text-red-700">{fieldErrors.password}</p>}
                      <p className="text-xs text-slate-500">Use 15 to 1024 characters.</p>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="confirm-password" className="font-dm text-xs font-semibold text-slate-600">Confirm password <span aria-hidden="true">*</span></label>
                      <div className="relative w-full">
                        <input {...registrationFieldProps("confirmPassword", "confirm-password")} type={showConfirmPassword ? "text" : "password"} autoComplete="new-password" required value={confirmPassword} className={`${registrationInputClass} pr-10`} />
                        <button type="button" onClick={() => setShowConfirmPassword(value => !value)} aria-label={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"} title={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"} className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-md text-slate-400 hover:text-[#1A2B4A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400">
                          {showConfirmPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                        </button>
                      </div>
                      {fieldErrors.confirmPassword && <p id="confirm-password-error" className="text-xs text-red-700">{fieldErrors.confirmPassword}</p>}
                    </div>
                  </div>
                </section>
              </>
            )}
            {!isRegistering && <>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="login-identifier" className="font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>Email or username</label>
                <input id="login-identifier" aria-label="Email or username" type="text" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourcompany.com" className="font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13 }} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="login-password" className="font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>Password</label>
                <div className="relative w-full">
                  <input id="login-password" type={showPassword ? "text" : "password"} autoComplete="current-password" required aria-invalid={!!fieldErrors.password} value={password} onChange={(e) => setPassword(e.target.value)} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13, paddingRight: 40 }} />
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
              {!isRegistering && <span className="font-dm" style={{ fontSize: 12, color: "#64748B" }}>Don't have an account? </span>}
              <button disabled={busy} type="button" onClick={() => { if (busy || submitLocked.current) return; setIsRegistering((value) => !value); setEmail(""); setPassword(""); setConfirmPassword(""); setRegistration(emptyRegistration); setError(""); setFieldErrors({}); setSuccessNotice(""); }}
                className="font-dm hover:underline" style={{ fontSize: 12, color: "#C8102E" }}>
                {isRegistering ? "Already have an account? Sign in" : "Register here"}
              </button>
            </div>

            <div className="mt-3 text-center">
              <button disabled={busy} type="button" onClick={() => switchPage("staff")} className="font-dm hover:underline" style={{ fontSize: 12, color: "#64748B" }}>
                Employee? Access staff sign in
              </button>
            </div>


        </div>
      </div>
    </div>
  );
}
