"use client";

import { ArrowDown, ArrowUp, Plus, Trash2, TriangleAlert, X } from "lucide-react";
import { Card, inputCls, labelCls } from "@/components/dashboard/ui";
import { maxScores, type PathAnswer, type PathQuestion } from "@/lib/path-test";
import type { Committee } from "@/lib/types";

export type Draft = { intro: string; questions: PathQuestion[] };

const MAX_QUESTIONS = 30;
const MAX_ANSWERS = 6;
const MAX_POINTS = 30;

export const newAnswer = (): PathAnswer => ({ id: crypto.randomUUID(), text: "", points: [] });
export const newQuestion = (): PathQuestion => ({
  id: crypto.randomUUID(),
  text: "",
  answers: [newAnswer(), newAnswer()],
});

/** Swap item i with its neighbour; a no-op at either end. */
function move<T>(list: T[], i: number, dir: -1 | 1): T[] {
  const j = i + dir;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

type Props = {
  value: Draft;
  onChange: (d: Draft) => void;
  committees: Committee[];
  readOnly: boolean;
};

export default function PathTestEditor({ value, onChange, committees, readOnly }: Props) {
  const names = new Map(committees.map((c) => [c.id, c.name]));
  const setQuestions = (questions: PathQuestion[]) => onChange({ ...value, questions });
  const setQuestion = (i: number, q: PathQuestion) =>
    setQuestions(value.questions.map((x, k) => (k === i ? q : x)));

  return (
    <div className="grid xl:grid-cols-[1fr_20rem] gap-6 items-start">
      <div className="space-y-4">
        <Card className="p-5 space-y-1.5">
          <label className={labelCls} htmlFor="pt-intro">
            Intro (start screen)
          </label>
          <textarea
            id="pt-intro"
            value={value.intro}
            maxLength={500}
            rows={2}
            disabled={readOnly}
            onChange={(e) => onChange({ ...value, intro: e.target.value })}
            className={inputCls}
          />
        </Card>

        {value.questions.map((q, i) => (
          <Card key={q.id} className="p-5 space-y-4">
            <div className="flex items-start gap-2">
              <span className="pt-3 text-sm font-black text-orange-600 w-8 shrink-0">{i + 1}.</span>
              <input
                value={q.text}
                maxLength={200}
                placeholder="Question"
                disabled={readOnly}
                aria-label={`Question ${i + 1}`}
                onChange={(e) => setQuestion(i, { ...q, text: e.target.value })}
                className={`${inputCls} flex-1 font-bold`}
              />
              {!readOnly && (
                <div className="flex shrink-0">
                  <IconBtn label="Move question up" disabled={i === 0} onClick={() => setQuestions(move(value.questions, i, -1))}>
                    <ArrowUp size={16} />
                  </IconBtn>
                  <IconBtn
                    label="Move question down"
                    disabled={i === value.questions.length - 1}
                    onClick={() => setQuestions(move(value.questions, i, 1))}
                  >
                    <ArrowDown size={16} />
                  </IconBtn>
                  <IconBtn
                    label="Delete question"
                    danger
                    disabled={value.questions.length <= 1}
                    onClick={() => setQuestions(value.questions.filter((_, k) => k !== i))}
                  >
                    <Trash2 size={16} />
                  </IconBtn>
                </div>
              )}
            </div>

            <div className="space-y-3 pl-8">
              {q.answers.map((a, j) => {
                const setAnswer = (next: PathAnswer) =>
                  setQuestion(i, { ...q, answers: q.answers.map((x, k) => (k === j ? next : x)) });
                const unused = committees.filter((c) => !a.points.some((p) => p.committeeId === c.id));
                return (
                  <div key={a.id} className="rounded-2xl border border-slate-200 p-3 space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        value={a.text}
                        maxLength={120}
                        placeholder={`Answer ${j + 1}`}
                        disabled={readOnly}
                        aria-label={`Question ${i + 1}, answer ${j + 1}`}
                        onChange={(e) => setAnswer({ ...a, text: e.target.value })}
                        className={`${inputCls} flex-1`}
                      />
                      {!readOnly && (
                        <div className="flex shrink-0">
                          <IconBtn
                            label="Move answer up"
                            disabled={j === 0}
                            onClick={() => setQuestion(i, { ...q, answers: move(q.answers, j, -1) })}
                          >
                            <ArrowUp size={14} />
                          </IconBtn>
                          <IconBtn
                            label="Move answer down"
                            disabled={j === q.answers.length - 1}
                            onClick={() => setQuestion(i, { ...q, answers: move(q.answers, j, 1) })}
                          >
                            <ArrowDown size={14} />
                          </IconBtn>
                          <IconBtn
                            label="Delete answer"
                            danger
                            disabled={q.answers.length <= 2}
                            onClick={() => setQuestion(i, { ...q, answers: q.answers.filter((_, k) => k !== j) })}
                          >
                            <Trash2 size={14} />
                          </IconBtn>
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {a.points.length === 0 && <span className="text-xs text-slate-400">No points</span>}
                      {a.points.map((p) => (
                        <span
                          key={p.committeeId}
                          className="inline-flex items-center gap-1 pl-3 pr-1 py-1 rounded-xl bg-blue-50 text-blue-900 text-xs font-bold"
                        >
                          {names.get(p.committeeId) ?? "Deleted committee"}
                          <select
                            value={p.points}
                            disabled={readOnly}
                            aria-label={`Points for ${names.get(p.committeeId) ?? "committee"}`}
                            onChange={(e) =>
                              setAnswer({
                                ...a,
                                points: a.points.map((x) =>
                                  x.committeeId === p.committeeId ? { ...x, points: Number(e.target.value) } : x,
                                ),
                              })
                            }
                            className="bg-transparent font-black"
                          >
                            {[1, 2, 3, 4, 5].map((n) => (
                              <option key={n} value={n}>
                                +{n}
                              </option>
                            ))}
                          </select>
                          {!readOnly && (
                            <button
                              type="button"
                              aria-label={`Remove ${names.get(p.committeeId) ?? "committee"}`}
                              onClick={() =>
                                setAnswer({ ...a, points: a.points.filter((x) => x.committeeId !== p.committeeId) })
                              }
                              className="p-1 rounded-lg hover:bg-blue-100"
                            >
                              <X size={12} />
                            </button>
                          )}
                        </span>
                      ))}
                      {!readOnly && unused.length > 0 && a.points.length < MAX_POINTS && (
                        <select
                          value=""
                          aria-label="Give points to a committee"
                          onChange={(e) =>
                            e.target.value &&
                            setAnswer({ ...a, points: [...a.points, { committeeId: e.target.value, points: 2 }] })
                          }
                          className="text-xs font-bold text-slate-500 bg-slate-50 border border-dashed border-slate-300 rounded-xl px-2 py-1"
                        >
                          <option value="">+ Points to…</option>
                          {unused.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>
                );
              })}
              {!readOnly && q.answers.length < MAX_ANSWERS && (
                <button
                  type="button"
                  onClick={() => setQuestion(i, { ...q, answers: [...q.answers, newAnswer()] })}
                  className="inline-flex items-center gap-1 text-xs font-black text-blue-900 hover:text-orange-600"
                >
                  <Plus size={14} /> Add answer
                </button>
              )}
            </div>
          </Card>
        ))}

        {!readOnly && value.questions.length < MAX_QUESTIONS && (
          <button
            type="button"
            onClick={() => setQuestions([...value.questions, newQuestion()])}
            className="w-full p-4 rounded-2xl border-2 border-dashed border-slate-300 text-sm font-black text-blue-900 hover:border-blue-900"
          >
            <Plus size={16} className="inline -mt-0.5" /> Add question
          </button>
        )}
      </div>

      <Coverage questions={value.questions} committees={committees} />
    </div>
  );
}

/** How much each committee can score; flags ones that can never be suggested. */
function Coverage({ questions, committees }: { questions: PathQuestion[]; committees: Committee[] }) {
  const max = maxScores(
    questions,
    committees.map((c) => c.id),
  );
  return (
    <Card className="p-5 xl:sticky xl:top-6">
      <h3 className="text-sm font-black uppercase tracking-widest text-slate-500 mb-1">Coverage</h3>
      <p className="text-xs text-slate-500 mb-4">The most points each committee can get. Keep them roughly even.</p>
      {committees.length === 0 && <p className="text-sm text-slate-500">This season has no committees yet.</p>}
      <ul className="space-y-2">
        {committees.map((c) => (
          <li key={c.id} className="text-sm">
            <div className="flex justify-between gap-2">
              <span className="font-bold text-slate-700">{c.name}</span>
              <span className={`font-black ${max[c.id] ? "text-blue-900" : "text-red-600"}`}>{max[c.id]}</span>
            </div>
            {!max[c.id] && (
              <p className="flex gap-1 text-xs text-red-600 mt-0.5">
                <TriangleAlert size={12} className="shrink-0 mt-0.5" />
                No answer gives points to this committee, so it can never be suggested.
              </p>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function IconBtn({
  label,
  danger,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; danger?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...props}
      className={`p-2 rounded-xl text-slate-500 disabled:opacity-30 ${
        danger ? "hover:text-red-600 hover:bg-red-50" : "hover:text-blue-900 hover:bg-slate-100"
      }`}
    />
  );
}
