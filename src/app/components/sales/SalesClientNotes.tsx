import { useEffect, useRef, useState } from "react";
import { api } from "../../api/client";

type Snapshot = {
  id: string;
  notes: string | null;
  revision: string;
};

type Props = {
  clientId: string;
  onNavigationLockChange: (locked: boolean) => void;
};

const buttonStyle = {
  fontFamily: "inherit",
  fontSize: 12,
  fontWeight: 600,
  lineHeight: "18px"
};

function confirmed(value: unknown, id: string): Snapshot {
  if (!value || typeof value !== "object") {
    throw new Error("Notes response is unavailable.");
  }

  const result = value as Snapshot;

  if (
    result.id !== id ||
    !(result.notes === null || typeof result.notes === "string") ||
    typeof result.revision !== "string" ||
    !/^[a-f0-9]{64}$/.test(result.revision)
  ) {
    throw new Error("Notes response could not be confirmed.");
  }

  return result;
}

export function SalesClientNotes({
  clientId, onNavigationLockChange
}: Props) {
  const endpoint =
    "/api/sales/clients/" +
    encodeURIComponent(clientId) +
    "/internal-notes";

  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reloadRequired, setReloadRequired] = useState(false);
  const [showLatest, setShowLatest] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const mounted = useRef(true);
  const savingLock = useRef(false);
  const reading = useRef<AbortController | null>(null);

  const normalized = draft.trim() || null;
  const dirty = editing && snapshot !== null && normalized !== (snapshot.notes?.trim() || null);

  useEffect(() => {
    onNavigationLockChange(dirty || saving);
    return () => onNavigationLockChange(false);
  }, [dirty, saving, onNavigationLockChange]);

  async function load(preserveDraft: boolean) {
    if (savingLock.current) return;

    reading.current?.abort();

    const controller = new AbortController();
    reading.current = controller;

    setLoading(true);
    setError("");
    setMessage("");

    try {
      const value = await api(endpoint, {
        signal: controller.signal
      });

      const result = confirmed(value, clientId);

      if (!mounted.current || controller.signal.aborted) return;

      setSnapshot(result);

      if (!preserveDraft) {
        setEditing(false);
        setDraft(result.notes ?? "");
      }

      setShowLatest(preserveDraft);
      setReloadRequired(false);

      if (preserveDraft) {
        setMessage("Saved notes reloaded. Review before saving.");
      }
    } catch {
      if (!mounted.current || controller.signal.aborted) return;

      setError("Internal notes could not be loaded. Please retry.");
      setReloadRequired(true);
    } finally {
      if (mounted.current && !controller.signal.aborted) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    mounted.current = true;
    void load(false);

    return () => {
      mounted.current = false;
      reading.current?.abort();
    };
  }, [clientId]);

  async function save() {
    if (
      !editing || !snapshot || !dirty || loading ||
      reloadRequired || savingLock.current
    ) return;

    if (draft.length > 2000) {
      setError("Use no more than 2000 characters.");
      return;
    }

    savingLock.current = true;
    setSaving(true);
    setError("");
    setMessage("");

    try {
      const value = await api(endpoint, {
        method: "PATCH",
        body: {
          revision: snapshot.revision,
          notes: normalized
        }
      });

      const result = confirmed(value, clientId);

      if (result.notes !== normalized) {
        throw new Error("Saved notes could not be confirmed.");
      }

      if (!mounted.current) return;

      setSnapshot(result);
      setDraft(result.notes ?? "");
      setShowLatest(false);
      setEditing(false);
      setMessage("Notes saved.");
    } catch {
      if (!mounted.current) return;

      setReloadRequired(true);
      setError(
        "Save could not be confirmed. Reload saved notes before retrying. Your text has been retained."
      );
    } finally {
      savingLock.current = false;

      if (mounted.current) setSaving(false);
    }
  }

  return (
    <section aria-label="Internal Notes" className="space-y-2 font-dm">
      <h3
        className="text-slate-500 uppercase"
        style={{
          fontSize: 13,
          fontWeight: 700,
          letterSpacing: 0.5
        }}
      >
        Internal Notes
      </h3>

      <p className="text-slate-500" style={{fontSize:12}}>
        Visible only to authorized Sales staff.
      </p>

      {loading && (
        <p role="status" style={{fontSize:12}}>
          Loading saved notes...
        </p>
      )}

      {error && (
        <p role="alert" className="text-red-700" style={{fontSize:12}}>
          {error}
        </p>
      )}

      {message && (
        <p role="status" className={message === "Notes saved." ? "text-green-700" : "text-slate-600"} style={{fontSize:12}}>
          {message}
        </p>
      )}

      {showLatest && snapshot && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-2">
          <p style={{fontSize:11,fontWeight:600}}>Latest saved notes</p>
          <p className="whitespace-pre-wrap break-words" style={{fontSize:12}}>
            {snapshot.notes ?? "No internal notes yet."}
          </p>
        </div>
      )}

      {snapshot && !editing && (
        <div className="space-y-2">
          <div
            className="rounded-md border border-slate-200 bg-slate-50 p-3 whitespace-pre-wrap break-words"
            style={{
              fontSize:13,
              lineHeight:"20px",
              color:snapshot.notes ? "#334155" : "#64748B"
            }}
          >
            {snapshot.notes || "No internal notes yet."}
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              disabled={loading || saving || reloadRequired}
              onClick={() => {
                setDraft(snapshot.notes ?? "");
                setEditing(true);
                setMessage("");
                setShowLatest(false);
              }}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              style={buttonStyle}
            >
              {snapshot.notes ? "Edit Notes" : "Add Notes"}
            </button>
          </div>
        </div>
      )}

      {snapshot && editing && (
        <>
          <textarea
            aria-label="Internal Notes"
            value={draft}
            maxLength={2000}
            rows={4}
            disabled={saving || loading}
            placeholder="No internal notes yet. Add a note..."
            onChange={event => {
              setDraft(event.target.value);
              setMessage("");
            }}
            className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-slate-800 outline-none focus:border-slate-400"
            style={{
              fontFamily: "inherit",
              fontSize: 13,
              lineHeight: "20px"
            }}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-slate-500" style={{fontSize:11}}>
              {draft.length}/2000
            </span>

            <div className="flex flex-wrap gap-2">
              {editing && (
                <button
                  type="button"
                  disabled={saving || loading}
                  onClick={() => {
                    setDraft(snapshot.notes ?? "");
                    setEditing(false);
                    setMessage("");
                    setShowLatest(false);
                    setError(reloadRequired
                      ? "Reload saved notes before editing again."
                      : "");
                  }}
                  className="rounded-md border border-slate-200 px-3 py-1.5 disabled:opacity-50"
                  style={buttonStyle}
                >
                  Cancel
                </button>
              )}

              <button
                type="button"
                disabled={
                  !dirty || saving || loading ||
                  reloadRequired || draft.length > 2000
                }
                onClick={() => void save()}
                className="rounded-md px-3 py-1.5 text-white disabled:opacity-50"
                style={{...buttonStyle, backgroundColor:"#1A2B4A"}}
              >
                {saving ? "Saving..." : "Save Notes"}
              </button>
            </div>
          </div>
        </>
      )}

      {!loading && reloadRequired && (
        <button
          type="button"
          disabled={saving}
          onClick={() => void load(snapshot !== null && editing)}
          className="rounded-md border border-slate-200 px-3 py-1.5"
          style={buttonStyle}
        >
          {snapshot ? "Reload Saved Notes" : "Retry"}
        </button>
      )}
    </section>
  );
}
