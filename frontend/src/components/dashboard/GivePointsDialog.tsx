"use client";

import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import Avatar from "./Avatar";
import { Button, ErrorText, Field, inputCls, labelCls, Modal } from "./ui";
import { useAuth } from "@/lib/auth";
import { signed, type PointCategory, type PointsPerson } from "@/lib/points";

/** Give (or take away) the same points, for the same reason, to one or more people. */
export default function GivePointsDialog({
  seasonName,
  onClose,
  onSaved,
}: {
  seasonName: string;
  onClose: () => void;
  onSaved: (count: number) => void;
}) {
  const { call, me } = useAuth();
  const [people, setPeople] = useState<PointsPerson[] | null>(null);
  const [categories, setCategories] = useState<PointCategory[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [points, setPoints] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([call<PointsPerson[]>("/points/people"), call<PointCategory[]>("/points/categories")]).then(
      ([p, c]) => {
        setPeople(p.filter((x) => x.id !== me.id));
        setCategories(c.filter((x) => x.active));
      },
      (e: Error) => setError(e.message),
    );
  }, [call, me.id]);

  const shown = useMemo(
    () => (people ?? []).filter((p) => `${p.name} ${p.email}`.toLowerCase().includes(q.trim().toLowerCase())),
    [people, q],
  );

  const toggle = (id: string) =>
    setChosen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const pickCategory = (id: string) => {
    setCategoryId(id);
    const c = categories.find((x) => x.id === id);
    if (c) setPoints(String(c.defaultPoints));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const n = Number(points);
    if (chosen.size === 0) return setError("Choose at least one person.");
    if (!Number.isInteger(n) || n === 0 || n < -100 || n > 100)
      return setError("Points must be a whole number from -100 to 100, not 0.");
    if (!reason.trim()) return setError("Please give a reason.");
    setBusy(true);
    setError("");
    try {
      const r = await call<{ created: number }>("/points/awards", {
        method: "POST",
        body: JSON.stringify({
          userIds: [...chosen],
          categoryId: categoryId || undefined,
          points: n,
          reason: reason.trim(),
        }),
      });
      onSaved(r.created);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const n = Number(points);
  return (
    <Modal title="Give points" onClose={onClose}>
      <form method="post" onSubmit={submit} className="space-y-5">
        <p className="text-sm text-slate-500">
          Points go to <span className="font-bold text-slate-700">{seasonName}</span>. Use a negative number to take
          points away.
        </p>

        <div className="space-y-2">
          <span className={labelCls}>
            People {chosen.size > 0 && <span className="text-orange-600">· {chosen.size} chosen</span>}
          </span>
          <div className="border border-slate-200 rounded-2xl overflow-hidden">
            <div className="p-2 border-b border-slate-100 flex items-center gap-2 bg-slate-50">
              <Search size={16} className="text-slate-400 ml-2 shrink-0" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search members…"
                aria-label="Search members"
                className="w-full py-2 pr-2 outline-none text-sm bg-transparent"
              />
            </div>
            <ul className="max-h-60 overflow-y-auto py-1" aria-label="Members">
              {people === null && <li className="px-4 py-3 text-sm text-slate-400">Loading…</li>}
              {people && shown.length === 0 && (
                <li className="px-4 py-3 text-sm text-slate-400">No matching members.</li>
              )}
              {shown.map((p) => (
                <li key={p.id}>
                  <label className="flex items-center gap-3 px-3 py-2 hover:bg-slate-50 cursor-pointer">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-blue-900 shrink-0"
                      checked={chosen.has(p.id)}
                      onChange={() => toggle(p.id)}
                    />
                    <Avatar name={p.name} url={p.avatarUrl} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold text-slate-800 truncate">{p.name}</span>
                      <span className="block text-xs text-slate-400 truncate">{p.email}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="grid sm:grid-cols-[1fr_8rem] gap-4">
          <Field label="Category" id="pt-category">
            <select id="pt-category" value={categoryId} onChange={(e) => pickCategory(e.target.value)} className={inputCls}>
              <option value="">No category</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({signed(c.defaultPoints)})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Points" id="pt-points">
            <input
              id="pt-points"
              type="number"
              inputMode="numeric"
              min={-100}
              max={100}
              step={1}
              value={points}
              onChange={(e) => setPoints(e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>

        <Field label="Reason (the member sees this)" id="pt-reason">
          <textarea
            id="pt-reason"
            rows={3}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Delivered the event poster two days early"
            className={inputCls}
          />
        </Field>

        <ErrorText error={error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="accent" disabled={busy}>
            {busy
              ? "Saving…"
              : chosen.size > 0 && Number.isInteger(n) && n !== 0
                ? `Give ${signed(n)} to ${chosen.size} ${chosen.size === 1 ? "person" : "people"}`
                : "Give points"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
