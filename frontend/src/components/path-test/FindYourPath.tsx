"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import type { PathResult, PublicPathTest } from "@/lib/path-test";
import PathTestRunner from "./PathTestRunner";

/** The public test: results are recorded (anonymously) by the API. */
export default function FindYourPath({ test: initial }: { test: PublicPathTest }) {
  const [test, setTest] = useState(initial);
  const submit = async (answers: Record<string, string>) =>
    (
      await api<{ results: PathResult[] }>("/path-test/result", {
        method: "POST",
        body: JSON.stringify({ season: test.season.number, version: test.version, answers }),
      })
    ).results;
  // The page is cached for a minute, so load the latest test straight from the API.
  const reload = () => {
    api<PublicPathTest>("/path-test", { cache: "no-store" }).then(setTest, () => {});
  };
  return <PathTestRunner test={test} submit={submit} onStale={reload} />;
}
