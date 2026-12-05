"use client";

import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { readToken, signInPath } from "../lib/auth-token.ts";

/** Shows the workbench only with a stored session token; otherwise goes to sign-in. */
export function RequireSignIn({ children }: { children: ReactNode }) {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    if (readToken()) setSignedIn(true);
    else location.replace(signInPath(location.pathname + location.search));
  }, []);
  return signedIn ? children : null;
}
