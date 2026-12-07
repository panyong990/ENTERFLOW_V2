import { useEffect, useRef, useState } from "react";
import { updateSalesClientProfile } from "../../api/salesClients.js";

import {
  profileDraft,
  profileChanges,
  confirmedProfileUpdate
} from "./salesProfileEditorModel.mjs";

export type SalesEditableProfile = {
  id: string;
  profileRevision: string;
  industry: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  cityProvince: string | null;
  postalCode: string | null;
};

const fields = [
  ["industry", "Industry", 120],
  ["addressLine1", "Address line 1", 255],
  ["addressLine2", "Address line 2", 255],
  ["cityProvince", "City / Province", 160],
  ["postalCode", "Postal code", 20]
] as const;

type Props = {
  profile: SalesEditableProfile;
  onSaved: (profile: SalesEditableProfile) => void;
  onReload: () => void;
  onNavigationLockChange?: (busy: boolean) => void;
};

export function SalesClientProfileEditor({
  profile, onSaved, onReload, onNavigationLockChange
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => profileDraft(profile));
  const [saving, setSaving] = useState(false);
  const [reloadRequired, setReloadRequired] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const locked = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const changes = profileChanges(profile, draft);
  const dirty = Object.keys(changes).length > 0;

  function startEditing() {
    setDraft(profileDraft(profile));
    setError("");
    setMessage("");
    onNavigationLockChange?.(true);
    setEditing(true);
  }

  function cancel() {
    if (locked.current) return;
    setDraft(profileDraft(profile));
    setEditing(false);
    setError("");
    onNavigationLockChange?.(false);
  }

  async function save() {
    if (locked.current || !dirty || reloadRequired) return;

    locked.current = true;
    setSaving(true);
    setError("");
    setMessage("");
    onNavigationLockChange?.(true);

    try {
      const result = await updateSalesClientProfile(
        profile.id,
        profile.profileRevision,
        changes
      );

      if (!confirmedProfileUpdate(profile, changes, result)) {
        throw new Error("The saved profile could not be confirmed.");
      }

      if (!mounted.current) return;

      onSaved(result);
      setDraft(profileDraft(result));
      setEditing(false);
      setMessage("Company profile saved.");
      onNavigationLockChange?.(false);
    } catch {
      if (!mounted.current) return;

      setReloadRequired(true);
      setError(
        "The save was not confirmed. Reload the current profile before editing again."
      );
    } finally {
      locked.current = false;

      if (mounted.current) {
        setSaving(false);
      }
    }
  }

  return (
    <section
      aria-label="Edit company profile"
      className="rounded-lg border border-slate-200 p-4 space-y-3"
    >
      <h3 className="text-sm font-semibold text-slate-800">
        Company Profile
      </h3>

      <p className="text-xs text-slate-500">
        Edit industry and company address details.
        Account identity and registered contacts remain unchanged.
      </p>

      {error && (
        <p role="alert" className="text-sm text-red-700">{error}</p>
      )}

      {message && (
        <p role="status" className="text-sm text-green-700">
          {message}
        </p>
      )}

      {reloadRequired ? (
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            if (locked.current) return;
            onNavigationLockChange?.(false);
            setEditing(false);
            setReloadRequired(false);
            onReload();
          }}
          className="rounded border px-3 py-2 text-sm font-semibold"
        >
          Reload current profile
        </button>
      ) : !editing ? (
        <button
          type="button"
          onClick={startEditing}
          className="rounded border px-3 py-2 text-sm font-semibold"
        >
          Edit company profile
        </button>
      ) : (
        <>
          {fields.map(([field, label, maxLength]) => (
            <label key={field} className="block text-sm">
              <span className="block mb-1 text-slate-600">{label}</span>
              <input
                value={draft[field]}
                maxLength={maxLength}
                disabled={saving}
                onChange={event => setDraft(previous => ({
                  ...previous,
                  [field]: event.target.value
                }))}
                className="w-full rounded border border-slate-300 px-3 py-2"
              />
            </label>
          ))}

          <div className="flex gap-2">
            <button
              type="button"
              disabled={saving || !dirty}
              onClick={() => void save()}
              className="rounded bg-slate-800 px-4 py-2 text-sm text-white disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save Changes"}
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={cancel}
              className="rounded border px-4 py-2 text-sm"
            >
              Cancel
            </button>
          </div>
        </>
      )}
    </section>
  );
}