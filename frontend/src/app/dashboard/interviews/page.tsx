"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Ban, ChevronDown, Send } from "lucide-react";
import InterviewSchedule from "@/components/dashboard/InterviewSchedule";
import { Badge, Button, Card, Empty, ErrorText, inputCls, labelCls, Modal, PageTitle } from "@/components/dashboard/ui";
import { useAuth } from "@/lib/auth";
import {
  byDay,
  fmtSlot,
  type InterviewBoard,
  type MyInterviews,
  type ScheduleAdmin,
  slotDay,
  slotTime,
} from "@/lib/interviews";

type Booking = InterviewBoard["bookings"][number];

export default function InterviewsPage() {
  const { call } = useAuth();
  const [mine, setMine] = useState<MyInterviews | null>(null);
  const [eventId, setEventId] = useState("");
  const [board, setBoard] = useState<InterviewBoard | null>(null);
  const [admin, setAdmin] = useState<ScheduleAdmin | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState<Booking | null>(null);
  const [resent, setResent] = useState<{ sent: number; failed: number; unsent: string[] } | null>(null);

  useEffect(() => {
    call<MyInterviews>("/admin/interviews/mine").then(
      (m) => {
        setMine(m);
        setEventId((id) => id || m.events[0]?.id || "");
      },
      (e: Error) => setError(e.message),
    );
  }, [call]);

  const load = useCallback(async () => {
    if (!eventId) return;
    setError("");
    setResent(null);
    try {
      if (mine?.manage) {
        const a = await call<ScheduleAdmin>(`/admin/events/${eventId}/interview-schedule`);
        setAdmin(a);
        // No calendar until the schedule exists.
        if (!a.schedule) return setBoard(null);
      }
      setBoard(await call<InterviewBoard>(`/admin/events/${eventId}/interviews`));
    } catch (e) {
      setBoard(null);
      setError((e as Error).message);
    }
  }, [call, eventId, mine?.manage]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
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

  /** Email confirmed candidates their current interview time (all, or the ones not reached last time). */
  const resend = async (only?: string[]) => {
    const who = only ? `the ${only.length} candidates not reached last time` : "every confirmed candidate";
    if (!confirm(`Send ${who} an email with their interview time, entrance QR code, and location?`)) return;
    setBusy(true);
    setError("");
    try {
      setResent(
        await call(`/admin/events/${eventId}/interviews/resend`, {
          method: "POST",
          body: JSON.stringify(only ? { registrationIds: only } : {}),
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!mine) return error ? <Empty text={error} /> : null;
  if (mine.events.length === 0 && !mine.manage) {
    return <Empty text="You don't lead a committee in any recruitment yet." />;
  }

  return (
    <>
      <PageTitle eyebrow="Recruitment" title="Interviews" />
      <div className="flex flex-wrap items-end gap-3 mb-6">
        <label className="space-y-1.5">
          <span className={labelCls}>Event</span>
          <select value={eventId} onChange={(e) => setEventId(e.target.value)} className={`${inputCls} min-w-64`}>
            {mine.events.length === 0 && <option value="">No recruitment with a schedule yet</option>}
            {mine.events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
        </label>
        {mine.manage && (
          <p className="text-xs text-slate-500 pb-3">
            To set up a new one, create an event in the &quot;Recruitment&quot; category, then open it here.
          </p>
        )}
      </div>
      <ErrorText error={error} />

      {mine.manage && admin && eventId && (
        <InterviewSchedule eventId={eventId} data={admin} onSaved={() => void load()} />
      )}

      {mine.manage && board && (
        <Card className="p-5 mb-6 flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-60">
            <h3 className="font-black text-blue-900">Send interview details</h3>
            <p className="text-sm text-slate-600">
              Emails every confirmed applicant their exact interview time, entrance QR code, and venue location (with Google Maps link).
            </p>
          </div>
          <Button variant="ghost" disabled={busy} onClick={() => void resend()}>
            <Send size={16} /> Send to all
          </Button>
          {resent && (
            <p role="status" className="w-full text-sm font-bold text-slate-700">
              Sent {resent.sent}.{resent.failed > 0 && ` ${resent.failed} failed.`}
              {resent.unsent.length > 0 && (
                <>
                  {" "}
                  {resent.unsent.length} not reached.{" "}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void resend(resent.unsent)}
                    className="underline text-blue-900"
                  >
                    Send to them again
                  </button>
                </>
              )}
            </p>
          )}
        </Card>
      )}

      {board &&
        (mine.manage ? (
          <OrganiserGrid
            board={board}
            blocks={admin?.blocks ?? []}
            busy={busy}
            onMove={setMoving}
            onBlock={(committeeId, startsAt, blocked) =>
              void act(() =>
                call(`/admin/events/${eventId}/interview-blocks`, {
                  method: blocked ? "POST" : "DELETE",
                  body: JSON.stringify({ committeeId, startsAt }),
                }),
              )
            }
          />
        ) : (
          <LeaderList board={board} />
        ))}

      {moving && board && (
        <Modal title={`${moving.name} · ${board.committees.find((c) => c.id === moving.committeeId)?.name ?? ""}`} onClose={() => setMoving(null)}>
          <MoveForm
            booking={moving}
            slots={board.slots}
            busy={busy}
            onMove={(startsAt) =>
              void act(() =>
                call(`/admin/interviews/${moving.id}`, { method: "PUT", body: JSON.stringify({ startsAt }) }),
              ).then(() => setMoving(null))
            }
            onCancel={() =>
              confirm(`Cancel ${moving.name}'s interview? They'll be emailed.`) &&
              void act(() => call(`/admin/interviews/${moving.id}`, { method: "DELETE" })).then(() => setMoving(null))
            }
          />
        </Modal>
      )}
    </>
  );
}

function MoveForm({
  booking,
  slots,
  busy,
  onMove,
  onCancel,
}: {
  booking: Booking;
  slots: string[];
  busy: boolean;
  onMove: (startsAt: string) => void;
  onCancel: () => void;
}) {
  const [to, setTo] = useState(booking.startsAt);
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Now: <b>{fmtSlot(booking.startsAt)}</b>. Organisers may use any slot (even a blocked one, or to move an
        interview that is less than 24 hours away), but not a full one.
      </p>
      <label className="block space-y-1.5">
        <span className={labelCls}>Move to</span>
        <select value={to} onChange={(e) => setTo(e.target.value)} className={inputCls}>
          {slots.map((s) => (
            <option key={s} value={s}>
              {fmtSlot(s)}
            </option>
          ))}
        </select>
      </label>
      <div className="flex justify-between gap-2">
        <Button variant="danger" disabled={busy} onClick={onCancel}>
          Cancel interview
        </Button>
        <Button variant="accent" disabled={busy || to === booking.startsAt} onClick={() => onMove(to)}>
          Move
        </Button>
      </div>
    </div>
  );
}

function OrganiserGrid({
  board,
  blocks,
  busy,
  onMove,
  onBlock,
}: {
  board: InterviewBoard;
  blocks: { committeeId: string | null; startsAt: string }[];
  busy: boolean;
  onMove: (b: Booking) => void;
  onBlock: (committeeId: string | null, startsAt: string, blocked: boolean) => void;
}) {
  const at = useMemo(() => {
    const m = new Map<string, Booking[]>();
    for (const b of board.bookings) {
      const k = `${b.committeeId}|${new Date(b.startsAt).toISOString()}`;
      m.set(k, [...(m.get(k) ?? []), b]);
    }
    return m;
  }, [board.bookings]);
  const isBlocked = (committeeId: string | null, s: string) =>
    blocks.some((b) => b.startsAt === s && (b.committeeId === committeeId || b.committeeId === null));
  const moving = new Set(board.needsMoving);
  const panels = (id: string) => board.schedule.panels[id] ?? 1;
  const strays = board.bookings.filter((b) => !board.slots.includes(new Date(b.startsAt).toISOString()));

  return (
    <div className="space-y-6">
      {board.needsMoving.length > 0 && (
        <Card className="p-5 border-l-8 border-orange-600">
          <h3 className="font-black text-orange-700 mb-2">Needs moving ({board.needsMoving.length})</h3>
          <p className="text-sm text-slate-600 mb-2">
            The schedule changed and these no longer fit. Click one to move it.
          </p>
          <ul className="flex flex-wrap gap-2">
            {board.bookings
              .filter((b) => moving.has(b.id))
              .map((b) => (
                <li key={b.id}>
                  <Button variant="ghost" onClick={() => onMove(b)}>
                    {b.name} · {board.committees.find((c) => c.id === b.committeeId)?.name} · {fmtSlot(b.startsAt)}
                  </Button>
                </li>
              ))}
          </ul>
        </Card>
      )}
      {board.notBooked && board.notBooked.length > 0 && (
        <Card className="p-5">
          <h3 className="font-black text-blue-900 mb-2">Not booked yet ({board.notBooked.length})</h3>
          <p className="text-sm text-slate-600">{board.notBooked.map((n) => `${n.name} (${n.email})`).join(" · ")}</p>
        </Card>
      )}
      {byDay(board.slots).map(([day, slots]) => (
        <Card key={day} className="p-4 overflow-x-auto">
          <h3 className="font-black text-blue-900 mb-3">{slotDay(slots[0])}</h3>
          <table className="text-xs border-separate border-spacing-1 min-w-full">
            <thead>
              <tr>
                <th className="text-left text-slate-400 font-black uppercase tracking-widest px-2">Time</th>
                {board.committees.map((c) => (
                  <th key={c.id} className="text-left text-slate-600 font-black px-2 min-w-36">
                    {c.name}
                    {panels(c.id) > 1 && <span className="text-slate-400 font-bold"> ×{panels(c.id)}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {slots.map((s) => {
                const allBlocked = isBlocked(null, s) && blocks.some((b) => b.startsAt === s && b.committeeId === null);
                return (
                  <tr key={s}>
                    <td className="px-2 font-black text-slate-700 whitespace-nowrap align-top">
                      {slotTime(s)}
                      <button
                        type="button"
                        disabled={busy}
                        title={allBlocked ? "Unblock this time for everyone" : "Block this time for everyone (e.g. a break)"}
                        onClick={() => onBlock(null, s, !allBlocked)}
                        className={`ml-1 align-middle ${allBlocked ? "text-red-600" : "text-slate-300 hover:text-red-600"}`}
                      >
                        <Ban size={12} />
                      </button>
                    </td>
                    {board.committees.map((c) => {
                      const list = at.get(`${c.id}|${s}`) ?? [];
                      const blocked = isBlocked(c.id, s);
                      const ownBlock = blocks.some((b) => b.startsAt === s && b.committeeId === c.id);
                      const left = panels(c.id) - list.length;
                      return (
                        <td
                          key={c.id}
                          className={`align-top rounded-lg px-2 py-1.5 ${blocked ? "bg-slate-200" : list.length ? "bg-blue-50" : "bg-slate-50"}`}
                        >
                          {list.map((b) => (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => onMove(b)}
                              className={`block w-full text-left font-bold hover:underline ${moving.has(b.id) ? "text-orange-700" : "text-blue-900"}`}
                            >
                              {b.name}
                            </button>
                          ))}
                          {!list.length && (
                            <button
                              type="button"
                              disabled={busy || (blocked && !ownBlock)}
                              onClick={() => onBlock(c.id, s, !ownBlock)}
                              className="text-slate-400 hover:text-blue-900"
                            >
                              {blocked ? (ownBlock ? "Blocked · unblock" : "Blocked") : "Free · block"}
                            </button>
                          )}
                          {list.length > 0 && left > 0 && !blocked && (
                            <span className="text-slate-400">{left} free</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      ))}
      {strays.length > 0 && (
        <p className="text-xs text-slate-500">
          {strays.length} interview{strays.length === 1 ? " is" : "s are"} outside the current hours — see Needs moving.
        </p>
      )}
    </div>
  );
}

function LeaderList({ board }: { board: InterviewBoard }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const names = new Map(board.committees.map((c) => [c.id, c.name]));
  if (board.bookings.length === 0) return <Empty text="No interviews booked for your committees yet." />;
  const days = byDay(board.bookings.map((b) => new Date(b.startsAt).toISOString()));
  return (
    <div className="space-y-6">
      {days.map(([day, times]) => (
        <Card key={day} className="p-5">
          <h3 className="font-black text-blue-900 mb-3">{slotDay(times[0])}</h3>
          <ul className="divide-y divide-slate-100">
            {board.bookings
              .filter((b) => times.includes(new Date(b.startsAt).toISOString()))
              .map((b) => (
                <li key={b.id} className="py-3">
                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <span className="font-black text-orange-600 w-14">{slotTime(b.startsAt)}</span>
                    <span className="font-black text-slate-900">{b.name}</span>
                    {board.committees.length > 1 && <Badge tone="blue">{names.get(b.committeeId)}</Badge>}
                    <span className="text-xs text-slate-500 break-all">{b.email}</span>
                    <button
                      type="button"
                      onClick={() => setOpen((o) => ({ ...o, [b.id]: !o[b.id] }))}
                      className="ml-auto inline-flex items-center gap-1 text-xs font-black text-blue-900"
                      aria-expanded={!!open[b.id]}
                    >
                      Answers <ChevronDown size={14} className={open[b.id] ? "rotate-180" : ""} />
                    </button>
                  </div>
                  {b.otherInterviews.length > 0 && (
                    <p className="text-xs text-slate-500 mt-1 ml-[4.5rem]">
                      Also: {b.otherInterviews.map((o) => `${o.committee} ${fmtSlot(o.startsAt)}`).join(" · ")}
                    </p>
                  )}
                  {open[b.id] && (
                    <dl className="mt-2 ml-[4.5rem] grid sm:grid-cols-2 gap-x-6 gap-y-1 text-sm">
                      {board.form.map((q) => {
                        const v = b.answers[q.id];
                        if (v === undefined) return null;
                        return (
                          <div key={q.id}>
                            <dt className="text-[10px] font-black uppercase tracking-widest text-slate-400">{q.title}</dt>
                            <dd className="text-slate-700 break-words">{Array.isArray(v) ? v.join(", ") : v}</dd>
                          </div>
                        );
                      })}
                    </dl>
                  )}
                </li>
              ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
