"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CopyPlus, Eye, Plus, Save } from "lucide-react";
import PathTestEditor, { type Draft, newQuestion } from "@/components/dashboard/PathTestEditor";
import { Badge, Button, Card, Empty, ErrorText, inputCls, labelCls, Modal, PageTitle } from "@/components/dashboard/ui";
import PathTestRunner from "@/components/path-test/PathTestRunner";
import { useAuth } from "@/lib/auth";
import type { AdminPathTest, AdminPathTestView, PathQuestion, PathResult, PathTestSeason } from "@/lib/path-test";

const STATUS: Record<PathTestSeason["status"], { tone: "slate" | "green" | "orange"; label: string }> = {
  draft: { tone: "slate", label: "Draft" },
  current: { tone: "green", label: "Current" },
  archived: { tone: "orange", label: "Archived" },
};

/** Default: the current season, else the newest draft, else the newest. */
const pickDefault = (list: PathTestSeason[]) =>
  list.find((s) => s.status === "current") ?? list.find((s) => s.status === "draft") ?? list[0];

/** Drops points for committees that no longer exist in the season; counts what it removed. */
function stripDangling(questions: PathQuestion[], ids: Set<string>) {
  let removed = 0;
  const clean = questions.map((q) => ({
    ...q,
    answers: q.answers.map((a) => {
      const points = a.points.filter((p) => ids.has(p.committeeId));
      removed += a.points.length - points.length;
      return { ...a, points };
    }),
  }));
  return { clean, removed };
}

const toDraft = (t: AdminPathTest): Draft => ({ intro: t.intro, questions: t.questions });

export default function PathTestAdminPage() {
  const { call, can } = useAuth();
  const allowed = can("pathtest.manage");
  const [seasons, setSeasons] = useState<PathTestSeason[] | null>(null);
  const [seasonId, setSeasonId] = useState("");
  const [data, setData] = useState<AdminPathTestView | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);

  useEffect(() => {
    if (!allowed) return;
    call<PathTestSeason[]>("/admin/path-tests/seasons").then(
      (list) => {
        setSeasons(list);
        setSeasonId((id) => id || pickDefault(list)?.id || "");
      },
      (e: Error) => setError(e.message),
    );
  }, [call, allowed]);

  // Only the latest request may update the page (switching seasons quickly).
  const latest = useRef(0);
  const load = useCallback(
    async (keepNotice = false) => {
      if (!seasonId) return;
      const ticket = ++latest.current;
      try {
        const d = await call<AdminPathTestView>(`/admin/seasons/${seasonId}/path-test`);
        if (ticket !== latest.current) return;
        setData(d);
        setDirty(false);
        if (!keepNotice) setNotice("");
        if (!d.test) {
          setDraft(null);
          return;
        }
        const { clean, removed } = stripDangling(d.test.questions, new Set(d.committees.map((c) => c.id)));
        setDraft({ intro: d.test.intro, questions: clean });
        if (removed > 0 && d.season.status !== "archived") {
          setDirty(true);
          setNotice(`Points for a deleted committee were removed: ${removed} point entries. Save to keep this.`);
        }
      } catch (e) {
        if (ticket === latest.current) setError((e as Error).message);
      }
    },
    [call, seasonId],
  );
  useEffect(() => {
    void load();
  }, [load]);

  // Warn before leaving the page with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const act = async (fn: () => Promise<unknown>, keepNotice = false) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      await load(keepNotice);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!allowed) return <Empty text="You don't have permission to manage the path test." />;
  if (!seasons) return error ? <Empty text={error} /> : null;
  if (seasons.length === 0) {
    return (
      <>
        <PageTitle eyebrow="Find your path page" title="Path Test" />
        <Empty text="There are no seasons yet. Create one in Team Hierarchy first." />
      </>
    );
  }

  const season = data?.season;
  const readOnly = season?.status === "archived";
  const test = data?.test ?? null;
  const base = `/admin/seasons/${seasonId}/path-test`;

  const switchSeason = (id: string) => {
    if (dirty && !window.confirm("You have unsaved changes. Leave them?")) return;
    setData(null);
    setDraft(null);
    setSeasonId(id);
  };

  const save = () =>
    act(() => call(base, { method: "PUT", body: JSON.stringify(draft) }));
  const publish = (published: boolean) =>
    act(() => call(`${base}/publish`, { method: "POST", body: JSON.stringify({ published }) }));
  const copy = () =>
    act(async () => {
      const r = await call<{ dropped: string[] }>(`${base}/copy`, { method: "POST" });
      setNotice(
        r.dropped.length
          ? `Copied. These committees aren't in this season, so their points were dropped: ${r.dropped.join(", ")}.`
          : "Copied. Every committee matched.",
      );
    }, true);
  const previewSubmit = async (answers: Record<string, string>) =>
    (
      await call<{ results: PathResult[] }>(`${base}/preview`, {
        method: "POST",
        body: JSON.stringify({ answers }),
      })
    ).results;

  return (
    <>
      <PageTitle
        eyebrow="Find your path page"
        title="Path Test"
        action={
          season &&
          test &&
          !readOnly && (
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" disabled={busy || dirty} onClick={() => setPreview(true)} title={dirty ? "Save your changes first" : undefined}>
                <Eye size={16} /> Preview
              </Button>
              <Button
                variant={test.published ? "danger" : "ghost"}
                disabled={busy || dirty}
                title={dirty ? "Save your changes first" : undefined}
                onClick={() => publish(!test.published)}
              >
                {test.published ? "Unpublish" : "Publish"}
              </Button>
              <Button variant="accent" disabled={busy || !dirty} onClick={save}>
                <Save size={16} /> Save
              </Button>
            </div>
          )
        }
      />

      <div className="flex flex-wrap items-end gap-3 mb-6">
        <label className="space-y-1.5">
          <span className={labelCls}>Season</span>
          <select value={seasonId} onChange={(e) => switchSeason(e.target.value)} className={`${inputCls} min-w-56`}>
            {seasons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({STATUS[s.status].label.toLowerCase()})
              </option>
            ))}
          </select>
        </label>
        {season && <Badge tone={STATUS[season.status].tone}>{STATUS[season.status].label}</Badge>}
        {test && <Badge tone={test.published ? "green" : "slate"}>{test.published ? "Published" : "Not published"}</Badge>}
        {test?.published && !readOnly && (
          <span className="text-xs font-bold text-orange-700 pb-3">This test is live — saving updates the public page.</span>
        )}
        {dirty && <span className="text-xs font-bold text-slate-500 pb-3">Unsaved changes</span>}
      </div>

      {readOnly && (
        <p className="mb-6 p-4 rounded-2xl bg-orange-50 border border-orange-200 text-orange-800 text-sm font-bold">
          {season.name} is archived, so its test can&apos;t be changed. Copy it into the new season instead.
        </p>
      )}
      {notice && (
        <p className="mb-6 p-4 rounded-2xl bg-blue-50 border border-blue-200 text-blue-900 text-sm font-bold">{notice}</p>
      )}
      <div className="mb-4">
        <ErrorText error={error} />
      </div>

      {data && (
        <Card className="p-5 mb-6 flex flex-wrap gap-x-8 gap-y-3 items-start">
          <div>
            <p className={labelCls}>Usage</p>
            <p className="text-2xl font-black text-blue-900">
              {data.usage.finished} <span className="text-sm font-bold text-slate-500">finished this season</span>
            </p>
          </div>
          {data.usage.top.length > 0 && (
            <div>
              <p className={labelCls}>Top match</p>
              <ul className="mt-1 flex flex-wrap gap-2">
                {data.usage.top.map((t) => (
                  <li key={t.committeeId ?? "deleted"}>
                    <Badge tone="blue">
                      {t.name} · {t.count}
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      )}

      {data && !test && (
        <Card className="p-8 text-center space-y-4">
          <p className="font-black text-blue-900">{season?.name} has no path test yet.</p>
          {readOnly ? (
            <p className="text-sm text-slate-500">This season is archived.</p>
          ) : (
            <div className="flex flex-wrap justify-center gap-2">
              {data.previous?.hasTest && (
                <Button variant="accent" disabled={busy} onClick={copy}>
                  <CopyPlus size={16} /> Copy from {data.previous.name}
                </Button>
              )}
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setDraft({ intro: "", questions: [newQuestion()] });
                  setDirty(true);
                  setData({ ...data, test: { published: false, intro: "", questions: [], updatedAt: "" } });
                }}
              >
                <Plus size={16} /> Create the test
              </Button>
            </div>
          )}
          {data.committees.length === 0 && (
            <p className="text-sm text-slate-500">
              This season has no committees yet.{" "}
              <Link href="/dashboard/committees" className="font-black text-blue-900 underline">
                Add them in Committees
              </Link>{" "}
              first, so answers can give them points.
            </p>
          )}
        </Card>
      )}

      {data && test && draft && (
        <PathTestEditor
          value={draft}
          committees={data.committees}
          // Locked while saving: the reload afterwards replaces the draft.
          readOnly={readOnly || busy}
          onChange={(d) => {
            setDraft(d);
            setDirty(true);
          }}
        />
      )}

      {preview && data?.test && season && (
        <Modal title="Preview" onClose={() => setPreview(false)}>
          <p className="text-xs text-slate-500 mb-4">Previews aren&apos;t counted in usage.</p>
          <PathTestRunner
            preview
            test={{
              season: { number: season.number, name: season.name },
              version: data.test.updatedAt,
              ...toDraft(data.test),
            }}
            submit={previewSubmit}
          />
        </Modal>
      )}
    </>
  );
}
