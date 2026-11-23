"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, Compass, RotateCcw } from "lucide-react";
import { ApiError } from "@/lib/api";
import { committeeIcon } from "@/lib/committees";
import type { PathResult, PublicPathTest } from "@/lib/path-test";

type Props = {
  test: PublicPathTest;
  submit: (answers: Record<string, string>) => Promise<PathResult[]>;
  /** Called when the server says the test changed while it was being taken. */
  onStale?: () => void;
  /** Dashboard preview: no links away from the page. */
  preview?: boolean;
};

export default function PathTestRunner({ test, submit, onStale, preview = false }: Props) {
  const [step, setStep] = useState(-1); // -1 = start screen
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [results, setResults] = useState<PathResult[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const total = test.questions.length;

  const restart = () => {
    setStep(-1);
    setAnswers({});
    setResults(null);
    setShowAll(false);
    setError("");
  };

  const choose = async (questionId: string, answerId: string) => {
    const next = { ...answers, [questionId]: answerId };
    setAnswers(next);
    if (step < total - 1) {
      setStep(step + 1);
      return;
    }
    setBusy(true);
    setError("");
    try {
      setResults(await submit(next));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // Back to the start with the new questions, saying why.
        restart();
        onStale?.();
        setError(e.message);
      } else {
        setError((e as Error).message);
      }
    } finally {
      setBusy(false);
    }
  };

  if (results) {
    const shown = showAll ? results : results.slice(0, 3);
    return (
      <div className="space-y-6">
        <h2 className="text-3xl md:text-4xl font-black text-blue-900 tracking-tight">Your best matches</h2>
        <ol className="space-y-4">
          {shown.map((r, i) => {
            const Icon = committeeIcon(r.committee.icon);
            return (
              <li
                key={r.committee.id}
                className={`flex items-start gap-4 p-5 rounded-3xl border ${
                  i < 3 ? "bg-white border-slate-200 shadow-lg" : "bg-slate-50 border-slate-100"
                }`}
              >
                <span className="w-8 shrink-0 text-center text-lg font-black text-orange-600">{i + 1}</span>
                <div className="p-3 bg-blue-900 rounded-2xl text-white shrink-0">
                  <Icon size={24} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-lg font-black text-slate-900">{r.committee.name}</h3>
                    <span className="text-2xl font-black text-orange-600">{r.percent}%</span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full mt-2 overflow-hidden" aria-hidden>
                    <div className="h-full bg-orange-500 rounded-full" style={{ width: `${r.percent}%` }} />
                  </div>
                  {r.committee.description && (
                    <p className="text-sm text-slate-500 mt-2">{r.committee.description}</p>
                  )}
                  {!preview && (
                    <Link
                      href={`/committees?season=${test.season.number}`}
                      className="inline-flex items-center gap-1 mt-2 text-sm font-black text-blue-900 hover:text-orange-600"
                    >
                      Learn more <ArrowRight size={14} />
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        {results.length > 3 && (
          <button
            onClick={() => setShowAll((v) => !v)}
            className="inline-flex items-center gap-1 text-sm font-black text-blue-900 hover:text-orange-600"
          >
            {showAll ? "Show top 3" : "See all paths"}
            <ChevronDown size={16} className={showAll ? "rotate-180" : ""} />
          </button>
        )}
        <p className="p-5 rounded-2xl bg-orange-50 text-orange-900 font-bold">
          This is only a suggestion — you&apos;re welcome to apply for any role you like.
        </p>
        <div className="flex flex-col sm:flex-row gap-3">
          {!preview && (
            <Link
              href="/events"
              className="bg-blue-900 text-white px-8 py-4 rounded-2xl font-black text-center hover:bg-orange-600 transition-colors"
            >
              See upcoming events
            </Link>
          )}
          <button
            onClick={restart}
            className="inline-flex items-center justify-center gap-2 bg-slate-100 text-blue-900 px-8 py-4 rounded-2xl font-black hover:bg-slate-200 transition-colors"
          >
            <RotateCcw size={18} /> Retake the test
          </button>
        </div>
      </div>
    );
  }

  if (step < 0) {
    return (
      <div className="space-y-6 text-center">
        <div className="mx-auto w-20 h-20 rounded-3xl bg-blue-900 text-white flex items-center justify-center">
          <Compass size={40} />
        </div>
        <h1 className="text-4xl md:text-5xl font-black text-blue-900 tracking-tight">Find your path</h1>
        {test.intro && <p className="text-lg text-slate-600 max-w-xl mx-auto">{test.intro}</p>}
        <p className="text-xs font-black uppercase tracking-widest text-slate-400">
          About 3 minutes · nothing is saved about you
        </p>
        {error && <p className="text-sm font-bold text-orange-700">{error}</p>}
        <button
          onClick={() => setStep(0)}
          className="inline-flex items-center gap-2 bg-orange-600 text-white px-10 py-4 rounded-2xl font-black hover:bg-blue-900 transition-colors shadow-lg shadow-orange-600/20"
        >
          Start <ArrowRight size={18} />
        </button>
      </div>
    );
  }

  const q = test.questions[step];
  return (
    <div className="space-y-6">
      <div>
        <div className="flex justify-between text-xs font-black uppercase tracking-widest text-slate-400 mb-2">
          <span>
            {step + 1} of {total}
          </span>
        </div>
        <div className="h-2 bg-slate-100 rounded-full overflow-hidden" aria-hidden>
          <div
            className="h-full bg-orange-500 rounded-full transition-all"
            style={{ width: `${((step + 1) / total) * 100}%` }}
          />
        </div>
      </div>
      <h2 className="text-2xl md:text-3xl font-black text-slate-900">{q.text}</h2>
      <div className="grid gap-3">
        {q.answers.map((a) => (
          <button
            key={a.id}
            disabled={busy}
            onClick={() => void choose(q.id, a.id)}
            aria-pressed={answers[q.id] === a.id}
            className={`text-left px-6 py-4 rounded-2xl border-2 font-bold transition-all disabled:opacity-60 ${
              answers[q.id] === a.id
                ? "border-orange-500 bg-orange-50 text-orange-900"
                : "border-slate-200 bg-white text-slate-700 hover:border-blue-900"
            }`}
          >
            {a.text}
          </button>
        ))}
      </div>
      {error && <p className="text-sm font-bold text-orange-700">{error}</p>}
      <button
        onClick={() => setStep(step - 1)}
        disabled={busy}
        className="inline-flex items-center gap-1 text-sm font-black text-slate-500 hover:text-blue-900"
      >
        <ArrowLeft size={16} /> Back
      </button>
    </div>
  );
}
