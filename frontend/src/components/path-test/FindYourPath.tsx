"use client";

import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import type { PathResult, PublicPathTest } from "@/lib/path-test";
import PathTestRunner from "./PathTestRunner";

/** The public test: results are recorded (anonymously) by the API. */
export default function FindYourPath({ test }: { test: PublicPathTest }) {
  const router = useRouter();
  const submit = async (answers: Record<string, string>) =>
    (
      await api<{ results: PathResult[] }>("/path-test/result", {
        method: "POST",
        body: JSON.stringify({ season: test.season.number, version: test.version, answers }),
      })
    ).results;
  return <PathTestRunner test={test} submit={submit} onStale={() => router.refresh()} />;
}
