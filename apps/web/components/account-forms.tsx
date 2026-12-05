"use client";

import type { FormEvent, ReactNode } from "react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiRequestError, errorMessage } from "../lib/api.ts";
import { clearToken, returnPath, saveToken } from "../lib/auth-token.ts";
import { SERVER_URL, usePublicApi } from "../lib/use-api.ts";

const inputClass =
  "mt-1 h-11 w-full rounded-lg border border-border bg-background px-3 text-base outline-none focus:border-accent disabled:text-muted";
const buttonClass =
  "h-11 rounded-lg bg-accent text-sm font-medium text-accent-foreground disabled:opacity-50";

/** Messages for the account errors a user can act on; anything else shows as is. */
export function accountError(error: unknown, link: "invite" | "reset" | null): string {
  if (error instanceof ApiRequestError) {
    if (error.code === "invalid_credentials") return "邮箱或密码不正确。";
    if (error.code === "rate_limited") return "尝试次数过多，请 15 分钟后再试。";
    if (error.code === "account_exists") return "这个邮箱已经注册，请直接登录。";
    if (error.status === 404 && link === "invite")
      return "邀请链接无效、已使用或已过期，请向管理员重新获取。";
    if (error.status === 404 && link === "reset")
      return "重置链接无效、已使用或已过期，请向管理员重新获取。";
  }
  return errorMessage(error);
}

function AccountPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4 text-foreground">
      <div className="w-full max-w-sm">
        <h1 className="text-lg font-semibold">{title}</h1>
        {SERVER_URL ? (
          children
        ) : (
          <p className="mt-4 text-sm text-danger">
            未配置 NEXT_PUBLIC_PRISM_SERVER_URL
          </p>
        )}
      </div>
    </main>
  );
}

function Failure({ message }: { message: string }) {
  return message ? (
    <p role="alert" className="text-sm break-all text-danger">
      {message}
    </p>
  ) : null;
}

function PasswordInput({
  label,
  value,
  onChange,
  autoComplete,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
}) {
  return (
    <label className="block text-sm font-medium">
      {label}
      <input
        type="password"
        required
        minLength={8}
        maxLength={128}
        autoComplete={autoComplete}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={inputClass}
      />
    </label>
  );
}

export function SignInForm({ next }: { next: string | undefined }) {
  const api = usePublicApi();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      saveToken(await api.signIn(email, password));
      location.replace(returnPath(next));
    } catch (caught) {
      setError(accountError(caught, null));
      setBusy(false);
    }
  }

  return (
    <AccountPage title="登录 Prism">
      <form
        onSubmit={(event) => void submit(event)}
        className="mt-6 flex flex-col gap-4"
      >
        <label className="block text-sm font-medium">
          邮箱
          <input
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={inputClass}
          />
        </label>
        <PasswordInput
          label="密码"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
        />
        <button type="submit" disabled={busy} className={buttonClass}>
          登录
        </button>
        <Failure message={error} />
      </form>
    </AccountPage>
  );
}

type Invite =
  | { state: "loading" }
  | { state: "ready"; email: string }
  | { state: "invalid"; message: string };

export function AcceptInviteForm({ token }: { token: string }) {
  const api = usePublicApi();
  const [invite, setInvite] = useState<Invite>({ state: "loading" });
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.getInvite(token).then(
      ({ email }) => setInvite({ state: "ready", email }),
      (caught: unknown) =>
        setInvite({ state: "invalid", message: accountError(caught, "invite") }),
    );
  }, [api, token]);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      saveToken(await api.acceptInvite(token, { name, password }));
      location.replace("/");
    } catch (caught) {
      setError(accountError(caught, "invite"));
      setBusy(false);
    }
  }

  return (
    <AccountPage title="接受邀请">
      {invite.state === "loading" && (
        <p className="mt-4 text-sm text-muted">读取邀请…</p>
      )}
      {invite.state === "invalid" && (
        <div className="mt-4 flex flex-col gap-3">
          <Failure message={invite.message} />
          <Link href="/sign-in" className="text-sm text-accent">
            去登录
          </Link>
        </div>
      )}
      {invite.state === "ready" && (
        <form
          onSubmit={(event) => void submit(event)}
          className="mt-6 flex flex-col gap-4"
        >
          <label className="block text-sm font-medium">
            邮箱
            <input
              type="email"
              autoComplete="username"
              value={invite.email}
              readOnly
              disabled
              className={inputClass}
            />
          </label>
          <label className="block text-sm font-medium">
            名字
            <input
              required
              autoComplete="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={inputClass}
            />
          </label>
          <PasswordInput
            label="密码（至少 8 位）"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
          />
          <button type="submit" disabled={busy} className={buttonClass}>
            创建账号
          </button>
          <Failure message={error} />
        </form>
      )}
    </AccountPage>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const api = usePublicApi();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.resetPassword(token, password);
      // The reset signed out every session, including one stored here.
      clearToken();
      setDone(true);
    } catch (caught) {
      setError(accountError(caught, "reset"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AccountPage title="重置密码">
      {done ? (
        <div className="mt-4 flex flex-col gap-3">
          <p className="text-sm text-success">密码已更新，所有设备都已退出登录。</p>
          <Link
            href="/sign-in"
            className={`${buttonClass} flex items-center justify-center`}
          >
            用新密码登录
          </Link>
        </div>
      ) : (
        <form
          onSubmit={(event) => void submit(event)}
          className="mt-6 flex flex-col gap-4"
        >
          <PasswordInput
            label="新密码（至少 8 位）"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
          />
          <button type="submit" disabled={busy} className={buttonClass}>
            更新密码
          </button>
          <Failure message={error} />
        </form>
      )}
    </AccountPage>
  );
}
