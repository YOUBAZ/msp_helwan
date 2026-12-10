"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { ArrowLeft, CalendarClock } from "lucide-react";
import InterviewPicker from "@/components/interviews/InterviewPicker";
import { api } from "@/lib/api";
import { fmtSlot, type TicketInterviews } from "@/lib/interviews";

function BookingPage() {
  const { code } = useParams<{ code: string }>();
  const lost = useSearchParams().get("lost");
  const [v, setV] = useState<TicketInterviews | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  // Committees ticked but not booked yet (no time picked).
  const [pending, setPending] = useState<string[]>([]);
  const base = `/tickets/${encodeURIComponent(code)}/interviews`;

  const load = useCallback(async () => {
    try {
      setV(await api<TicketInterviews>(base, { cache: "no-store" }));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [base]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
      setNotice(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      await load();
    }
  };

  if (!v) {
    return (
      <section className="py-24 min-h-[70vh] flex items-center justify-center px-6">
        <p className="text-slate-500 font-bold">{error || "Loading your interviews…"}</p>
      </section>
    );
  }

  const value: Record<string, string | null> = {};
  for (const b of v.bookings) value[b.committeeId] = b.startsAt;
  for (const id of pending) if (!(id in value)) value[id] = null;
  const locked = new Set(v.bookings.filter((b) => b.locked).map((b) => b.committeeId));

  const toggle = (committeeId: string, on: boolean) => {
    if (on) {
      // One committee only: switching cancels the current interview.
      const current = v.bookings.find((b) => b.committeeId !== committeeId);
      if (current) {
        if (current.locked) return setError("Your interview is less than 24 hours away. Please contact the club to change it.");
        const next = v.committees.find((c) => c.id === committeeId)?.name ?? "another committee";
        if (!confirm(`Switch from ${current.committee} to ${next}? Your ${current.committee} interview will be cancelled.`)) return;
        setPending([committeeId]);
        return void act(
          () => api(`${base}/${current.committeeId}`, { method: "DELETE" }),
          `${current.committee} interview cancelled. Now pick a ${next} time.`,
        );
      }
      return setPending([committeeId]);
    }
    setPending((p) => p.filter((x) => x !== committeeId));
    const b = v.bookings.find((x) => x.committeeId === committeeId);
    if (b && confirm(`Cancel your ${b.committee} interview?`)) {
      void act(() => api(`${base}/${committeeId}`, { method: "DELETE" }), `${b.committee} interview cancelled.`);
    }
  };
  const pick = (committeeId: string, startsAt: string) =>
    act(
      () => api(`${base}/${committeeId}`, { method: "PUT", body: JSON.stringify({ startsAt }) }),
      "Saved. We've emailed you the details.",
    ).then(() => setPending((p) => p.filter((x) => x !== committeeId)));

  return (
    <section className="py-12 md:py-20 bg-slate-50 min-h-screen">
      <div className="container mx-auto px-4 max-w-2xl">
        <Link
          href={`/tickets/${encodeURIComponent(code)}`}
          className="mb-6 inline-flex items-center gap-2 text-slate-400 hover:text-blue-900 text-xs font-black uppercase tracking-widest"
        >
          <ArrowLeft size={14} /> My ticket
        </Link>
        <div className="bg-white rounded-[2.5rem] shadow-2xl p-6 md:p-10 space-y-6">
          <div>
            <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.3em] text-orange-600">
              <CalendarClock size={14} /> Your interviews
            </p>
            <h1 className="text-2xl md:text-3xl font-black text-blue-900 uppercase tracking-tight mt-2">
              {v.event.title}
            </h1>
          </div>
          {lost && (
            <p role="alert" className="p-4 rounded-2xl bg-orange-50 text-orange-900 text-sm font-bold">
              You&apos;re registered! Someone took your time for {lost} just before you. Please pick a new time below.
            </p>
          )}
          {v.bookings.length > 0 && (
            <ul className="space-y-1 text-sm font-bold text-slate-700">
              {v.bookings.map((b) => (
                <li key={b.id}>
                  {b.committee}: {fmtSlot(b.startsAt)}
                </li>
              ))}
            </ul>
          )}
          {!v.open ? (
            <>
              <p className="text-slate-600">{v.reason}</p>
              {/* Cancelling still works while booking is paused. */}
              {v.status === "confirmed" &&
                v.bookings
                  .filter((b) => !b.locked)
                  .map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      disabled={busy}
                      onClick={() => toggle(b.committeeId, false)}
                      className="mr-2 px-4 py-2 rounded-xl border border-red-200 text-red-600 text-xs font-black uppercase tracking-widest hover:bg-red-600 hover:text-white disabled:opacity-60"
                    >
                      Cancel {b.committee}
                    </button>
                  ))}
            </>
          ) : (
            <InterviewPicker
              committees={v.committees}
              free={v.free}
              value={value}
              onToggle={toggle}
              onPick={(id, iso) => void pick(id, iso)}
              locked={locked}
              disabled={busy}
            />
          )}
          {error && <p role="alert" className="text-red-600 text-sm font-bold">{error}</p>}
          {notice && <p role="status" className="text-green-700 text-sm font-bold">{notice}</p>}
          <p className="text-xs text-slate-400">
            You can pick any free time. Once booked, an interview can be changed or cancelled until 24 hours before it.
            All times are Cairo time.
          </p>
        </div>
      </div>
    </section>
  );
}

export default function Page() {
  return (
    <Suspense>
      <BookingPage />
    </Suspense>
  );
}
