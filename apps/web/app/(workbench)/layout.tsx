import type { ReactNode } from "react";
import { RequireSignIn } from "../../components/require-sign-in.tsx";

export default function WorkbenchLayout({ children }: { children: ReactNode }) {
  return <RequireSignIn>{children}</RequireSignIn>;
}
