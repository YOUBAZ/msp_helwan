"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { CAPTCHA_WAIT, useCaptcha } from "@/components/Captcha";
import InterviewPicker from "@/components/interviews/InterviewPicker";
import { api, ApiError } from "@/lib/api";
import {
  type BookingBrief,
  type Held,
  holdToken,
  type InterviewSlots,
  isRecruitment,
  type LostPick,
} from "@/lib/interviews";
import { registrationLabel, seatsLeft } from "@/lib/events";
import type { Answers, PublicEvent, Question } from "@/lib/types";
import FormFields from "./FormFields";

const inputCls =
  "w-full px-5 py-3.5 bg-slate-50 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-blue-900 outline-none";
const labelCls = "text-[10px] font-black uppercase tracking-widest text-slate-500";

/**
 * Only answers to the form's current questions, without blanks (if the form
 * was edited while someone was filling it in, old answers are dropped).
 */
function cleanAnswers(a: Answers, form: Question[]): Answers {
  const out: Answers = {};
  for (const q of form) {
    const v = a[q.id];
    if (v !== undefined && (Array.isArray(v) ? v.length > 0 : v.trim() !== "")) out[q.id] = v;
  }
  return out;
}

/** Live registration state (never cached) and the sign-up form. */
export default function RegistrationBox({ initial }: { initial: PublicEvent }) {
  const router = useRouter();
  const [event, setEvent] = useState(initial);
  const [form, setForm] = useState({ name: "", email: "", website: "" });
  const [answers, setAnswers] = useState<Answers>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const captcha = useCaptcha();
  // Interviews (Recruitment events): picks are held for 15 minutes each.
  const recruitment = isRecruitment(initial);
  const [slots, setSlots] = useState<InterviewSlots | null>(null);
  const [picks, setPicks] = useState<Record<string, string | null>>({});
  const [held, setHeld] = useState<Held[]>([]);
  const [ivError, setIvError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const draftKey = `msp_reg_${initial.id}`;

  const loadSlots = useCallback(async () => {
    if (!recruitment) return;
    try {
      const v = await api<InterviewSlots>(
        `/events/${initial.id}/interview-slots?token=${holdToken()}`,
        { cache: "no-store" },
      );
      setSlots(v);
      setHeld(v.held);
      // Bring back this browser's held places after a refresh.
      setPicks((p) => {
        const next = { ...p };
        for (const h of v.held) next[h.committeeId] = h.startsAt;
        return next;
      });
    } catch {}
  }, [initial.id, recruitment]);
  useEffect(() => {
    void loadSlots();
  }, [loadSlots]);

  // Keep what was typed if the page is refreshed by accident.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey) ?? "null") as {
        form?: { name: string; email: string };
        answers?: Answers;
      } | null;
      if (saved?.form) setForm((f) => ({ ...f, ...saved.form }));
      if (saved?.answers) setAnswers(saved.answers);
    } catch {}
  }, [draftKey]);
  useEffect(() => {
    try {
      localStorage.setItem(draftKey, JSON.stringify({ form: { name: form.name, email: form.email }, answers }));
    } catch {}
  }, [draftKey, form.name, form.email, answers]);

  const expiry = held.length ? Math.min(...held.map((h) => new Date(h.expiresAt).getTime())) : null;
  useEffect(() => {
    if (!expiry) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [expiry]);
  const secondsLeft = expiry ? Math.max(0, Math.round((expiry - now) / 1000)) : null;

  const toggle = (committeeId: string, on: boolean) => {
    setIvError("");
    // One committee only: choosing another releases the old one's held time.
    const others = Object.keys(picks).filter((id) => id !== committeeId);
    setPicks(on ? { [committeeId]: picks[committeeId] ?? null } : {});
    setHeld((h) => h.filter((x) => on && x.committeeId === committeeId));
    for (const id of on ? others : [committeeId, ...others]) {
      void api(`/events/${initial.id}/interview-holds/${id}?token=${holdToken()}`, { method: "DELETE" }).catch(() => {});
    }
  };

  const pick = async (committeeId: string, startsAt: string) => {
    setIvError("");
    try {
      const h = await api<Held>(`/events/${initial.id}/interview-holds/${committeeId}`, {
        method: "PUT",
        body: JSON.stringify({ token: holdToken(), startsAt }),
      });
      setPicks((p) => ({ ...p, [committeeId]: startsAt }));
      setHeld((list) => [...list.filter((x) => x.committeeId !== committeeId), h]);
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) {
        // Too many places are being reserved from this network (a shared
        // campus address, or someone misusing it). The time can't be reserved
        // but can still be asked for: it is booked if free on submit.
        setPicks((p) => ({ ...p, [committeeId]: startsAt }));
        setIvError(
          "We couldn't reserve this time for you right now, but you can still register: it's yours if it's still free when you submit.",
        );
        return;
      }
      setIvError((e as Error).message);
      if (e instanceof ApiError && e.status === 409) void loadSlots();
    }
  };

  const refresh = useCallback(async () => {
    try {
      setEvent(await api<PublicEvent>(`/events/${initial.id}`, { cache: "no-store" }));
    } catch {}
  }, [initial.id]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const booking = recruitment && slots?.open && event.registration === "open";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    const chosen = Object.entries(picks).filter(([, t]) => t) as [string, string][];
    if (booking) {
      if (chosen.length === 0) return setError("Pick a committee and an interview time.");
    }
    if (!captcha.ready) return setError(CAPTCHA_WAIT);
    setBusy(true);
    try {
      const r = await api<{
        ticketCode: string;
        interviews?: { booked: BookingBrief[]; lost: LostPick[] };
      }>(`/events/${event.id}/register`, {
        method: "POST",
        body: JSON.stringify({
          ...form,
          captchaToken: captcha.token,
          answers: cleanAnswers(answers, event.form),
          ...(booking
            ? {
                interviews: chosen.map(([committeeId, startsAt]) => ({ committeeId, startsAt })),
                holdToken: holdToken(),
              }
            : {}),
        }),
      });
      try {
        localStorage.removeItem(draftKey);
      } catch {}
      const lost = r.interviews?.lost ?? [];
      if (lost.length) {
        const names = lost.map((l) => slots?.committees.find((c) => c.id === l.committeeId)?.name ?? "a committee");
        router.push(`/tickets/${r.ticketCode}/interviews?lost=${encodeURIComponent(names.join(", "))}`);
      } else router.push(`/tickets/${r.ticketCode}`);
    } catch (err) {
      const msg = (err as Error).message;
      if (/already registered/i.test(msg)) setNotice(msg);
      else if (/reload the page/i.test(msg))
        // We refresh the form below, so no reload is needed.
        setError("The organisers just updated this form. Please check the questions and submit again.");
      else setError(msg);
      setBusy(false);
      captcha.reset();
      void refresh();
    }
  }

  const left = seatsLeft(event);
  if (event.registration === "closed") {
    return (
      <div className="p-6 rounded-[2rem] bg-slate-50 border border-slate-100">
        <p className="font-black text-slate-700 uppercase tracking-widest text-xs">{registrationLabel(event)}</p>
        {event.phase === "upcoming" && !event.cancelled && (
          <p className="text-sm text-slate-500 mt-2">Registration for this event is closed.</p>
        )}
      </div>
    );
  }

  return (
    // method="post": a plain HTML send (before the script takes over) must
    // never put the answers in the address.
    <form
      method="post"
      onSubmit={submit}
      className="p-6 md:p-8 rounded-[2rem] bg-slate-50 border border-slate-100 space-y-4"
    >
      <div>
        <h3 className="text-xl font-black text-blue-900 uppercase">
          {event.registration === "waitlist" ? "Join the waiting list" : "Register"}
        </h3>
        <p className="text-sm text-slate-500 mt-1">
          {event.registration === "waitlist"
            ? "The event is full. Join the waiting list: if a seat opens up, it's yours automatically and we'll email your ticket."
            : left !== null
              ? `${left} seat${left === 1 ? "" : "s"} left. No account needed.`
              : "No account needed. You'll get your ticket by email."}
        </p>
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        <label className="space-y-1.5 sm:col-span-2">
          <span className={labelCls}>
            Full name<span className="text-orange-600"> *</span>
          </span>
          <input required minLength={2} maxLength={100} autoComplete="name" value={form.name} onChange={set("name")} className={inputCls} />
        </label>
        <label className="space-y-1.5 sm:col-span-2">
          <span className={labelCls}>
            Email<span className="text-orange-600"> *</span>
          </span>
          <input required type="email" autoComplete="email" value={form.email} onChange={set("email")} className={inputCls} />
        </label>
        <FormFields form={event.form} answers={answers} onChange={setAnswers} idPrefix="reg" />
      </div>
      {recruitment && slots && (
        <div className="space-y-3 pt-2">
          <h4 className="text-lg font-black text-blue-900 uppercase">Your interviews</h4>
          {!slots.open ? (
            <p className="text-sm text-slate-500">
              {slots.reason} You can book your interviews later from your ticket.
            </p>
          ) : event.registration === "waitlist" ? (
            <p className="text-sm text-slate-500">
              The event is full — you&apos;ll join the waiting list and can book your interviews once you get a seat.
            </p>
          ) : (
            <>
              <p className="text-sm text-slate-500">
                Pick the committee you&apos;re applying to and an interview time. Your time is held for you while you
                finish the form.
              </p>
              <InterviewPicker
                committees={slots.committees}
                free={slots.free}
                value={picks}
                onToggle={toggle}
                onPick={(id, iso) => void pick(id, iso)}
                disabled={busy}
              />
              {secondsLeft !== null &&
                (secondsLeft > 0 ? (
                  <p role="status" className="text-xs font-bold text-blue-900">
                    Your times are held for {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")}
                  </p>
                ) : (
                  <p role="status" className="text-xs font-bold text-orange-700">
                    Your hold ran out. You can still submit; we&apos;ll check each time again.
                  </p>
                ))}
              {ivError && <p role="alert" className="text-red-600 text-sm font-bold">{ivError}</p>}
            </>
          )}
        </div>
      )}
      {/* Hidden from people; bots fill it in. */}
      <div aria-hidden="true" className="absolute -left-[9999px] w-px h-px overflow-hidden">
        <label>
          Website
          <input tabIndex={-1} autoComplete="off" value={form.website} onChange={set("website")} />
        </label>
      </div>
      {error && <p role="alert" className="text-red-600 text-sm font-bold">{error}</p>}
      {notice && <p role="status" className="text-blue-900 text-sm font-bold">{notice}</p>}
      {captcha.widget}
      <button
        type="submit"
        disabled={busy}
        className="w-full bg-orange-600 text-white py-4 rounded-2xl font-black uppercase tracking-widest text-sm hover:bg-blue-900 transition-all shadow-lg disabled:opacity-60"
      >
        {busy ? "Registering…" : event.registration === "waitlist" ? "Join waiting list" : "Get my ticket"}
      </button>
    </form>
  );
}
