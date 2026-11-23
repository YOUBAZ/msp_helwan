"use client";

import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import type { PathResult, PublicPathTest } from "@/lib/path-test";
import PathTestRunner from "./PathTestRunner";

/** The public test: results are recorded (anonymously) by the API. */
export default function FindYourPath({ test: initial }: { test: PublicPathTest }) {
  const [test, setTest] = useState(initial);
  const [gone, setGone] = useState(false);
  const submit = async (answers: Record<string, string>) =>
    (
      await api<{ results: PathResult[] }>("/path-test/result", {
        method: "POST",
        body: JSON.stringify({ season: test.season.number, version: test.version, answers }),
      })
    ).results;
  // The page is cached for a minute, so load the latest test straight from the
  // API. If there's none any more (unpublished), say so instead of retrying.
  const reload = () => {
    api<PublicPathTest>("/path-test", { cache: "no-store" }).then(setTest, () => setGone(true));
  };
  if (gone) {
    return (
      <div className="text-center space-y-6">
        <h1 className="text-4xl font-black text-blue-900 tracking-tight">Find your path</h1>
        <p className="text-lg text-slate-600">The path test is coming soon.</p>
        <Link
          href="/committees"
          className="inline-block bg-blue-900 text-white px-8 py-4 rounded-2xl font-black hover:bg-orange-600 transition-colors"
        >
          Explore our committees
        </Link>
      </div>
    );
  }
  return <PathTestRunner test={test} submit={submit} onStale={reload} />;
}
