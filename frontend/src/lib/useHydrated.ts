import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False in the HTML the server sends, true once the page's script has taken
 * over in the browser. Until then a form is still a plain HTML form: the
 * browser would send it by itself, skipping our submit handler.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
