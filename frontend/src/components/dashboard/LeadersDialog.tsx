"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { Button, ErrorText, inputCls, labelCls, Modal } from "@/components/dashboard/ui";
import { useAuth } from "@/lib/auth";

export type Leader = { userId: string; name: string; role: "head" | "vice" };
type Person = { id: string; name: string };

/** Pick a committee's Head (one) and Vice-heads (any) from member accounts. */
export default function LeadersDialog({
  committee,
  onClose,
  onSaved,
}: {
  committee: { id: string; name: string; leaders: Leader[] };
  onClose: () => void;
  onSaved: () => void;
}) {
  const { call } = useAuth();
  const [people, setPeople] = useState<Person[]>([]);
  const [headId, setHeadId] = useState(committee.leaders.find((l) => l.role === "head")?.userId ?? "");
  const [vices, setVices] = useState(committee.leaders.filter((l) => l.role === "vice").map((l) => l.userId));
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    call<Person[]>("/admin/committees/people").then(setPeople, (e: Error) => setError(e.message));
  }, [call]);

  const name = (id: string) => people.find((p) => p.id === id)?.name ?? committee.leaders.find((l) => l.userId === id)?.name ?? "…";
  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return people.filter((p) => p.id !== headId && !vices.includes(p.id) && (!needle || p.name.toLowerCase().includes(needle))).slice(0, 8);
  }, [people, q, headId, vices]);

  async function save() {
    setBusy(true);
    setError("");
    try {
      await call(`/admin/committees/${committee.id}/leaders`, {
        method: "PUT",
        body: JSON.stringify({ headId: headId || null, viceIds: vices }),
      });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Leaders: ${committee.name}`} onClose={onClose}>
      <div className="space-y-5">
        <p className="text-sm text-slate-600">
          The Head and Vice-heads see this committee&apos;s interview calendar in the dashboard.
        </p>
        <label className="block space-y-1.5">
          <span className={labelCls}>Head</span>
          <select value={headId} onChange={(e) => setHeadId(e.target.value)} className={inputCls}>
            <option value="">No head yet</option>
            {people
              .filter((p) => !vices.includes(p.id))
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
        <div className="space-y-1.5">
          <span className={labelCls}>Vice-heads</span>
          <ul className="flex flex-wrap gap-2">
            {vices.length === 0 && <li className="text-sm text-slate-400">None yet</li>}
            {vices.map((id) => (
              <li key={id} className="inline-flex items-center gap-1 pl-3 pr-1 py-1 rounded-xl bg-blue-50 text-blue-900 text-sm font-bold">
                {name(id)}
                <button
                  type="button"
                  aria-label={`Remove ${name(id)}`}
                  onClick={() => setVices((v) => v.filter((x) => x !== id))}
                  className="p-1 rounded-lg hover:bg-blue-100"
                >
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search members to add as Vice-head"
            className={inputCls}
          />
          {q.trim() && (
            <ul className="rounded-xl border border-slate-200 divide-y divide-slate-100">
              {matches.length === 0 && <li className="px-4 py-2 text-sm text-slate-400">No match</li>}
              {matches.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setVices((v) => [...v, p.id]);
                      setQ("");
                    }}
                    className="w-full text-left px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50"
                  >
                    {p.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <ErrorText error={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="accent" disabled={busy} onClick={() => void save()}>
            Save leaders
          </Button>
        </div>
      </div>
    </Modal>
  );
}
