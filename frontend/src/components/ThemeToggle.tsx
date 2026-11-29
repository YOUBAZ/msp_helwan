"use client";

import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

type Choice = "system" | "dark" | "light";
const KEY = "msp_theme";
const NEXT: Record<Choice, Choice> = { system: "dark", dark: "light", light: "system" };
const LABEL: Record<Choice, string> = {
  system: "Theme: same as your device",
  dark: "Theme: dark",
  light: "Theme: light",
};

/** Resolve a choice to the theme actually shown and put it on <html>. */
function apply(choice: Choice) {
  const dark =
    choice === "dark" || (choice === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

/** Cycles System → Dark → Light; remembered in this browser. */
export default function ThemeToggle({ className = "" }: { className?: string }) {
  const [choice, setChoice] = useState<Choice>("system");

  useEffect(() => {
    let saved: Choice = "system";
    try {
      const v = localStorage.getItem(KEY);
      if (v === "dark" || v === "light") saved = v;
    } catch {}
    setChoice(saved);
  }, []);

  // Follow the device while on "system".
  useEffect(() => {
    if (choice !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => apply("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [choice]);

  const next = () => {
    const c = NEXT[choice];
    setChoice(c);
    try {
      if (c === "system") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, c);
    } catch {}
    apply(c);
  };

  const Icon = choice === "dark" ? Moon : choice === "light" ? Sun : Monitor;
  return (
    <button
      type="button"
      onClick={next}
      aria-label={`${LABEL[choice]}. Click to change.`}
      title={LABEL[choice]}
      className={`p-2 rounded-xl text-slate-600 hover:text-orange-600 hover:bg-slate-100 transition-colors ${className}`}
    >
      <Icon size={18} />
    </button>
  );
}
