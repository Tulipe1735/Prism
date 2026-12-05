const KEY = "prism:session-token";

/** Kept in memory too, so a blocked localStorage still signs in for this page. */
let memory: string | null = null;

export function readToken(): string | null {
  try {
    return localStorage.getItem(KEY) ?? memory;
  } catch {
    return memory;
  }
}

export function saveToken(token: string): void {
  memory = token;
  try {
    localStorage.setItem(KEY, token);
  } catch {
    // Storage blocked: the token lives in memory until the page unloads.
  }
}

export function clearToken(): void {
  memory = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: nothing was stored.
  }
}

/** The sign-in page, returning to `next` after signing in. */
export function signInPath(next: string): string {
  return next === "/" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(next)}`;
}

/** A same-origin path to return to; anything else falls back to the workbench. */
export function returnPath(next: string | undefined): string {
  return next && /^\/(?![/\\])/.test(next) ? next : "/";
}
