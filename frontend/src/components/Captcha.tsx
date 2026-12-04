"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * "Are you human?" check for the public forms (Cloudflare Turnstile). On only
 * when NEXT_PUBLIC_TURNSTILE_SITE_KEY is set (with the matching secret key on
 * the API); otherwise nothing is shown and forms work as before.
 */
const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export const captchaEnabled = SITE_KEY.length > 0;

type Turnstile = {
  render: (
    el: HTMLElement,
    opts: {
      sitekey: string;
      theme?: "auto" | "light" | "dark";
      size?: "normal" | "flexible" | "compact";
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ) => string;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let loading: Promise<Turnstile> | null = null;
function loadTurnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("unavailable")));
    s.onerror = () => {
      loading = null;
      reject(new Error("unavailable"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

function Widget({ onToken, theme }: { onToken: (token: string | null) => void; theme: "auto" | "light" | "dark" }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let id: string | undefined;
    let gone = false;
    void loadTurnstile()
      .then((t) => {
        if (gone || !box.current) return;
        id = t.render(box.current, {
          sitekey: SITE_KEY,
          theme,
          size: "flexible",
          callback: (token) => onToken(token),
          "expired-callback": () => onToken(null),
          "error-callback": () => onToken(null),
        });
      })
      .catch(() => {});
    return () => {
      gone = true;
      if (id) window.turnstile?.remove(id);
    };
  }, [onToken, theme]);
  return <div ref={box} />;
}

export const CAPTCHA_WAIT = "Please wait a moment for the “I’m human” check to finish, then try again.";

/**
 * For a public form: show `widget` near the submit button, send `token` as
 * `captchaToken`, and call `reset()` after every attempt (a token works once).
 * `ready` is false while the check is on and hasn't finished yet.
 */
export function useCaptcha(theme: "auto" | "light" | "dark" = "auto") {
  const [token, setToken] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const reset = useCallback(() => {
    setToken(null);
    setRound((n) => n + 1);
  }, []);
  return {
    token: token ?? undefined,
    ready: !captchaEnabled || token !== null,
    reset,
    widget: captchaEnabled ? <Widget key={round} onToken={setToken} theme={theme} /> : null,
  };
}
