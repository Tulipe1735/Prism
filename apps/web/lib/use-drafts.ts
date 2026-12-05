import { useCallback, useEffect, useState } from "react";

const PREFIX = "prism:draft:";

/**
 * Unsent text per session (`new` before the session exists). Kept in memory and in
 * sessionStorage, so a draft survives switching views and a reload of the tab.
 */
export function useDrafts(): [
  drafts: Readonly<Record<string, string>>,
  setDraft: (key: string, text: string) => void,
] {
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    const stored: Record<string, string> = {};
    try {
      for (let i = 0; i < sessionStorage.length; i++) {
        const key = sessionStorage.key(i);
        if (key?.startsWith(PREFIX))
          stored[key.slice(PREFIX.length)] = sessionStorage.getItem(key) ?? "";
      }
    } catch {
      // Storage blocked: drafts still live in memory.
    }
    setDrafts((current) => ({ ...stored, ...current }));
  }, []);

  const setDraft = useCallback((key: string, text: string) => {
    setDrafts(({ [key]: _old, ...rest }) => (text ? { ...rest, [key]: text } : rest));
    try {
      if (text) sessionStorage.setItem(PREFIX + key, text);
      else sessionStorage.removeItem(PREFIX + key);
    } catch {
      // Storage blocked: drafts still live in memory.
    }
  }, []);

  return [drafts, setDraft];
}

/** Drops every stored draft, so the next account on this tab starts empty. */
export function clearDrafts(): void {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(PREFIX)) sessionStorage.removeItem(key);
    }
  } catch {
    // Storage blocked: drafts lived only in memory.
  }
}
