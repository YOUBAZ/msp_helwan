"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, Trophy, Undo2, Zap } from "lucide-react";
import Avatar from "@/components/dashboard/Avatar";
import GivePointsDialog from "@/components/dashboard/GivePointsDialog";
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Empty,
  ErrorText,
  Field,
  inputCls,
  labelCls,
  Modal,
  PageTitle,
} from "@/components/dashboard/ui";
import { useAuth } from "@/lib/auth";
import {
  fmtDay,
  signed,
  type LeaderRow,
  type MyPoints,
  type PointAward,
  type PointCategory,
  type PointsSeason,
} from "@/lib/points";

type Tab = "board" | "awards" | "categories";

export default function PointsPage() {
  const { call, can, me } = useAuth();
  const canAward = can("points.award");
  const canManage = can("points.manage");
  const [seasons, setSeasons] = useState<PointsSeason[] | null>(null);
  const [number, setNumber] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("board");
  const [mine, setMine] = useState<MyPoints | null>(null);
  const [rows, setRows] = useState<LeaderRow[] | null>(null);
  const [giving, setGiving] = useState(false);
  const [flash, setFlash] = useState("");
  const [error, setError] = useState("");
  /** Bumped after any change so every tab reloads. */
  const [version, setVersion] = useState(0);

  useEffect(() => {
    call<{ seasons: PointsSeason[]; defaultNumber: number | null }>("/points/seasons").then(
      (r) => {
        setSeasons(r.seasons);
        setNumber((n) => n ?? r.defaultNumber);
      },
      (e: Error) => setError(e.message),
    );
  }, [call]);

  // Only the latest request may update the page (switching seasons quickly).
  const latest = useRef(0);
  useEffect(() => {
    if (number === null) return;
    const ticket = ++latest.current;
    Promise.all([
      call<MyPoints>(`/points/me?season=${number}`),
      call<{ rows: LeaderRow[] }>(`/points/leaderboard?season=${number}`),
    ]).then(
      ([m, b]) => {
        if (ticket !== latest.current) return;
        setMine(m);
        setRows(b.rows);
      },
      (e: Error) => ticket === latest.current && setError(e.message),
    );
  }, [call, number, version]);

  const changed = (message = "") => {
    setFlash(message);
    setVersion((v) => v + 1);
  };

  if (!seasons) return error ? <Empty text={error} /> : null;
  if (seasons.length === 0) {
    return (
      <>
        <PageTitle eyebrow="Squad Dashboard" title="Points" />
        <Empty text="Points start once the first season is published." />
      </>
    );
  }

  const season = seasons.find((s) => s.number === number);
  const isCurrent = season?.status === "current";
  const tabs: { key: Tab; label: string; show: boolean }[] = [
    { key: "board", label: "Leaderboard", show: true },
    { key: "awards", label: "All points given", show: canAward || canManage },
    { key: "categories", label: "Categories", show: canManage },
  ];

  return (
    <>
      <PageTitle
        eyebrow="Squad Dashboard"
        title="Points"
        action={
          canAward &&
          isCurrent && (
            <Button variant="accent" onClick={() => setGiving(true)}>
              <Plus size={16} /> Give points
            </Button>
          )
        }
      />

      <div className="flex flex-wrap items-end gap-3 mb-6">
        <label className="space-y-1.5">
          <span className={labelCls}>Season</span>
          <select
            value={number ?? ""}
            onChange={(e) => {
              setFlash("");
              setNumber(Number(e.target.value));
            }}
            className={`${inputCls} min-w-56`}
          >
            {seasons.map((s) => (
              <option key={s.number} value={s.number}>
                {s.name}
                {s.status === "current" ? " (current)" : ""}
              </option>
            ))}
          </select>
        </label>
        {season && !isCurrent && (
          <span className="text-xs text-slate-500 pb-3">Past season: points are final.</span>
        )}
      </div>

      {flash && (
        <p role="status" className="mb-6 p-4 rounded-2xl bg-green-50 border border-green-200 text-green-800 text-sm font-bold">
          {flash}
        </p>
      )}
      <div className="mb-4">
        <ErrorText error={error} />
      </div>

      {tabs.filter((t) => t.show).length > 1 && (
        <div role="tablist" className="flex flex-wrap gap-2 mb-6">
          {tabs
            .filter((t) => t.show)
            .map((t) => (
              <button
                key={t.key}
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className={`px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest transition-colors ${
                  tab === t.key ? "bg-blue-900 text-white" : "bg-white text-slate-600 hover:text-blue-900 border border-slate-200"
                }`}
              >
                {t.label}
              </button>
            ))}
        </div>
      )}

      {tab === "board" && (
        <div className="grid xl:grid-cols-[22rem_1fr] gap-6 items-start">
          <MyPointsCard mine={mine} />
          <Leaderboard rows={rows} meId={me.id} />
        </div>
      )}
      {tab === "awards" && number !== null && (
        <AwardsTab number={number} isCurrent={isCurrent} version={version} onChanged={changed} />
      )}
      {tab === "categories" && <CategoriesTab />}

      {giving && season && (
        <GivePointsDialog
          seasonName={season.name}
          onClose={() => setGiving(false)}
          onSaved={(n) => {
            setGiving(false);
            changed(`Points given to ${n} ${n === 1 ? "person" : "people"}.`);
          }}
        />
      )}
    </>
  );
}

// ---------- Leaderboard ----------

const MEDAL = ["bg-amber-400 text-amber-950", "bg-slate-300 text-slate-800", "bg-orange-300 text-orange-950"];

function RankBadge({ rank }: { rank: number }) {
  return (
    <span
      className={`w-9 h-9 shrink-0 rounded-xl flex items-center justify-center text-sm font-black ${
        MEDAL[rank - 1] ?? "bg-slate-100 text-slate-500"
      }`}
    >
      {rank}
    </span>
  );
}

function Leaderboard({ rows, meId }: { rows: LeaderRow[] | null; meId: string }) {
  if (!rows) return <Card className="p-8 text-slate-400 font-bold">Loading…</Card>;
  if (rows.length === 0) return <Empty text="No members yet." />;
  const anyPoints = rows.some((r) => r.points !== 0);
  return (
    <Card className="p-4 md:p-6">
      <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-slate-400 mb-4 px-2">
        <Trophy size={14} /> Leaderboard
      </h3>
      {!anyPoints && <p className="px-2 pb-4 text-sm text-slate-500">Nobody has points in this season yet.</p>}
      <ol className="space-y-1">
        {rows.map((r) => (
          <li
            key={r.userId}
            className={`flex items-center gap-3 p-2 rounded-2xl ${r.userId === meId ? "bg-orange-50 ring-1 ring-orange-200" : ""}`}
          >
            {r.points !== 0 ? <RankBadge rank={r.rank} /> : <span className="w-9 shrink-0" />}
            <Avatar name={r.name} url={r.avatarUrl} />
            <span className="min-w-0 flex-1 font-bold text-slate-800 truncate">
              {r.name}
              {r.userId === meId && <span className="ml-2 text-xs text-orange-600">(you)</span>}
            </span>
            <span className={`font-black tabular-nums ${r.points < 0 ? "text-red-600" : "text-blue-900"}`}>
              {r.points}
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function MyPointsCard({ mine }: { mine: MyPoints | null }) {
  if (!mine) return <Card className="p-8 text-slate-400 font-bold">Loading…</Card>;
  return (
    <Card className="p-6 md:p-8">
      <h3 className="text-xs font-black uppercase tracking-widest text-slate-400 mb-4">My points</h3>
      <div className="flex items-end gap-6 mb-6">
        <p className="text-5xl font-black text-blue-900 tabular-nums">{mine.total}</p>
        {mine.rank !== null && mine.total !== 0 && (
          <p className="pb-1.5 text-sm font-bold text-slate-500">
            Rank <span className="text-orange-600 text-lg font-black">#{mine.rank}</span>
          </p>
        )}
      </div>
      {mine.history.length === 0 ? (
        <p className="text-sm text-slate-500">No points yet this season.</p>
      ) : (
        <ul className="space-y-3">
          {mine.history.map((h) => (
            <li key={h.id} className="flex gap-3 text-sm">
              <span className={`w-12 shrink-0 font-black tabular-nums ${h.points < 0 ? "text-red-600" : "text-green-700"}`}>
                {signed(h.points)}
              </span>
              <span className="min-w-0">
                <span className="block text-slate-800">{h.reason}</span>
                <span className="block text-xs text-slate-400">
                  {fmtDay(h.createdAt)}
                  {h.category ? ` · ${h.category}` : ""} · {h.awardedBy ? `by ${h.awardedBy.name}` : "Automatic"}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---------- All points given ----------

function AwardsTab({
  number,
  isCurrent,
  version,
  onChanged,
}: {
  number: number;
  isCurrent: boolean;
  version: number;
  onChanged: (message?: string) => void;
}) {
  const { call, can, me } = useAuth();
  const [awards, setAwards] = useState<PointAward[] | null>(null);
  const [person, setPerson] = useState("");
  const [revoking, setRevoking] = useState<PointAward | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    call<{ awards: PointAward[] }>(`/points/awards?season=${number}`).then(
      (r) => live && setAwards(r.awards),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [call, number, version]);

  if (!awards) return error ? <Empty text={error} /> : null;
  const people = [...new Map(awards.map((a) => [a.user.id, a.user.name])).entries()].sort((a, b) =>
    a[1].localeCompare(b[1]),
  );
  const shown = person ? awards.filter((a) => a.user.id === person) : awards;
  const mayRevoke = (a: PointAward) =>
    isCurrent && !a.revokedAt && (can("points.manage") || (can("points.award") && a.awardedBy?.id === me.id));

  return (
    <>
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <label className="space-y-1.5">
          <span className={labelCls}>Person</span>
          <select value={person} onChange={(e) => setPerson(e.target.value)} className={`${inputCls} min-w-56`}>
            <option value="">Everyone</option>
            {people.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {shown.length === 0 ? (
        <Empty text="No points given in this season yet." />
      ) : (
        <Card className="divide-y divide-slate-100">
          {shown.map((a) => (
            <div key={a.id} className={`flex flex-col sm:flex-row sm:items-center gap-3 p-4 md:px-6 ${a.revokedAt ? "opacity-60" : ""}`}>
              <span
                className={`w-12 shrink-0 font-black tabular-nums ${a.revokedAt ? "line-through text-slate-400" : a.points < 0 ? "text-red-600" : "text-green-700"}`}
              >
                {signed(a.points)}
              </span>
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-bold text-slate-800">
                  {a.user.name} <span className="font-normal text-slate-500">· {a.reason}</span>
                </p>
                <p className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                  {fmtDay(a.createdAt)}
                  {a.category && <span>· {a.category}</span>}
                  <span>
                    ·{" "}
                    {a.awardedBy ? (
                      `by ${a.awardedBy.name}`
                    ) : (
                      <span className="inline-flex items-center gap-0.5">
                        <Zap size={11} /> Automatic
                      </span>
                    )}
                  </span>
                </p>
                {a.revokedAt && (
                  <p className="text-xs text-red-600 mt-1">
                    Revoked {fmtDay(a.revokedAt)}
                    {a.revokedBy ? ` by ${a.revokedBy}` : ""}: {a.revokeReason}
                  </p>
                )}
              </div>
              {a.revokedAt && <Badge tone="red">Revoked</Badge>}
              {mayRevoke(a) && (
                <Button variant="danger" className="!px-3 !py-2" onClick={() => setRevoking(a)}>
                  <Undo2 size={14} /> Revoke
                </Button>
              )}
            </div>
          ))}
        </Card>
      )}
      {revoking && (
        <RevokeDialog
          award={revoking}
          onClose={() => setRevoking(null)}
          onDone={() => {
            setRevoking(null);
            onChanged("Points revoked.");
          }}
        />
      )}
    </>
  );
}

function RevokeDialog({ award, onClose, onDone }: { award: PointAward; onClose: () => void; onDone: () => void }) {
  const { call } = useAuth();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return setError("Please say why.");
    setBusy(true);
    try {
      await call(`/points/awards/${award.id}/revoke`, {
        method: "POST",
        body: JSON.stringify({ reason: reason.trim() }),
      });
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title="Revoke points" onClose={onClose}>
      <form method="post" onSubmit={submit} className="space-y-5">
        <p className="text-sm text-slate-600">
          <span className="font-black">{signed(award.points)}</span> to <span className="font-bold">{award.user.name}</span>{" "}
          for “{award.reason}” will no longer count. The record stays in the history.
        </p>
        <Field label="Why are you revoking it?" id="rv-reason">
          <input
            id="rv-reason"
            autoFocus
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Given to the wrong person"
            className={inputCls}
          />
        </Field>
        <ErrorText error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={busy}>
            {busy ? "Revoking…" : "Revoke"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- Categories ----------

function CategoriesTab() {
  const { call } = useAuth();
  const [list, setList] = useState<PointCategory[] | null>(null);
  const [editing, setEditing] = useState<PointCategory | "new" | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () => call<PointCategory[]>("/points/categories").then(setList, (e: Error) => setError(e.message)),
    [call],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!list) return error ? <Empty text={error} /> : null;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <p className="text-sm text-slate-500 max-w-xl">
          Categories pre-fill the points in the Give points form; the giver can still change the number. Inactive
          categories are hidden from the form.
        </p>
        <Button variant="ghost" onClick={() => setEditing("new")}>
          <Plus size={16} /> Add category
        </Button>
      </div>
      <div className="mb-4">
        <ErrorText error={error} />
      </div>
      <Card className="divide-y divide-slate-100">
        {list.map((c, i) => (
          <div key={c.id} className="flex flex-wrap items-center gap-3 p-4 md:px-6">
            <span className={`w-12 font-black tabular-nums ${c.defaultPoints < 0 ? "text-red-600" : "text-green-700"}`}>
              {signed(c.defaultPoints)}
            </span>
            <span className="min-w-0 flex-1 font-bold text-slate-800">
              {c.name}
              {c.systemKey && (
                <span className="block text-xs font-normal text-slate-500">Given automatically at event check-in</span>
              )}
            </span>
            {!c.active && <Badge tone="slate">Inactive</Badge>}
            <div className="flex gap-1">
              <IconBtn label="Move up" disabled={busy || i === 0} onClick={() => act(() => move(call, c.id, "up"))}>
                <ArrowUp size={16} />
              </IconBtn>
              <IconBtn
                label="Move down"
                disabled={busy || i === list.length - 1}
                onClick={() => act(() => move(call, c.id, "down"))}
              >
                <ArrowDown size={16} />
              </IconBtn>
              <IconBtn label={`Edit ${c.name}`} disabled={busy} onClick={() => setEditing(c)}>
                <Pencil size={16} />
              </IconBtn>
              {!c.systemKey && (
                <IconBtn
                  label={`Delete ${c.name}`}
                  disabled={busy}
                  onClick={() => {
                    if (confirm(`Delete the category “${c.name}”?`))
                      void act(() => call(`/points/categories/${c.id}`, { method: "DELETE" }));
                  }}
                >
                  <Trash2 size={16} />
                </IconBtn>
              )}
            </div>
          </div>
        ))}
      </Card>
      {editing && (
        <CategoryDialog
          category={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
    </>
  );
}

const move = (call: ReturnType<typeof useAuth>["call"], id: string, direction: "up" | "down") =>
  call(`/points/categories/${id}/move`, { method: "POST", body: JSON.stringify({ direction }) });

function IconBtn({
  label,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...props}
      className="p-2 rounded-xl text-slate-400 hover:text-blue-900 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed"
    >
      {children}
    </button>
  );
}

function CategoryDialog({
  category,
  onClose,
  onSaved,
}: {
  category: PointCategory | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { call } = useAuth();
  const [name, setName] = useState(category?.name ?? "");
  const [points, setPoints] = useState(String(category?.defaultPoints ?? 10));
  const [active, setActive] = useState(category?.active ?? true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(points);
    if (!Number.isInteger(n) || n < -100 || n > 100) return setError("Points must be a whole number from -100 to 100.");
    setBusy(true);
    setError("");
    try {
      await call(category ? `/points/categories/${category.id}` : "/points/categories", {
        method: category ? "PATCH" : "POST",
        body: JSON.stringify({ name: name.trim(), defaultPoints: n, active }),
      });
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title={category ? "Edit category" : "Add category"} onClose={onClose}>
      <form method="post" onSubmit={submit} className="space-y-5">
        <div className="grid sm:grid-cols-[1fr_8rem] gap-4">
          <Field label="Name" id="cat-name">
            <input
              id="cat-name"
              autoFocus
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="Points" id="cat-points">
            <input
              id="cat-points"
              type="number"
              min={-100}
              max={100}
              step={1}
              value={points}
              onChange={(e) => setPoints(e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>
        <Checkbox
          checked={active}
          onChange={setActive}
          label="Active"
          hint={
            category?.systemKey
              ? "When off, nobody gets points automatically at event check-in."
              : "When off, it's hidden from the Give points form."
          }
        />
        <ErrorText error={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
