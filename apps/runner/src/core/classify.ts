import type { Shell } from "@prism/protocol";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import nodePath from "node:path";
import { isInside } from "./paths.ts";

export type Classification = { highRisk: false } | { highRisk: true; reason: string };

interface Context {
  shell: Shell;
  api: typeof nodePath.posix;
  root: string;
  cwd: string;
}

/** Inspects one simple command's arguments; returns why it is high-risk, if it is. */
type Rule = (args: string[], context: Context) => string | undefined;

/**
 * Flags the commands that need approval under `auto`: recursive deletes and overwriting
 * moves, privilege escalation, OS package installs, and paths outside the root directory.
 * A guardrail against mistakes, not a security boundary. git is exempt, and what the
 * classifier cannot see into (eval, a pipe into sh, Invoke-Expression, variables) passes.
 */
export function classifyCommand(
  command: string,
  shell: Shell,
  root: string,
  cwd: string = root,
): Classification {
  const context: Context = {
    shell,
    api: shell === "powershell" ? nodePath.win32 : nodePath.posix,
    root,
    cwd,
  };
  for (const words of simpleCommands(command, shell)) {
    const reason = classifySimpleCommand(words, context);
    if (reason !== undefined) return { highRisk: true, reason };
  }
  return { highRisk: false };
}

/**
 * Splits a command line into simple commands (word lists) at `;`, `&&`, `||`, `|`, `&`
 * and newlines. Brackets open a nested command, so `{ Remove-Item -Recurse }` and
 * `$(rm -rf x)` are inspected too. Quotes group words; their contents are not parsed.
 */
function simpleCommands(command: string, shell: Shell): string[][] {
  const escape = shell === "bash" ? "\\" : "`";
  const done: string[][] = [];
  const open: { words: string[]; word: string; inWord: boolean }[] = [];
  let current = { words: [] as string[], word: "", inWord: false };
  let quote: string | undefined;

  const endWord = (): void => {
    if (current.inWord) current.words.push(current.word);
    current.word = "";
    current.inWord = false;
  };
  const endCommand = (): void => {
    endWord();
    if (current.words.length > 0) done.push(current.words);
    current.words = [];
  };
  const append = (text: string): void => {
    current.word += text;
    current.inWord = true;
  };

  for (let i = 0; i < command.length; i++) {
    const char = command[i]!;
    const next = command[i + 1];
    if (quote !== undefined) {
      if (char === quote) quote = undefined;
      else if (
        char === escape &&
        quote === '"' &&
        next !== undefined &&
        escapesInDoubleQuotes(shell, next)
      )
        append(command[++i]!);
      else append(char);
      continue;
    }
    if (char === escape && next !== undefined) {
      i++;
      if (next !== "\n") append(next);
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current.inWord = true;
    } else if (char === "#" && !current.inWord) {
      while (i + 1 < command.length && command[i + 1] !== "\n") i++;
    } else if (char === " " || char === "\t" || char === "\r") {
      endWord();
    } else if (char === "&" && (/[<>]$/.test(current.word) || next === ">")) {
      append(char); // 2>&1, &>file
    } else if ("\n;|&".includes(char)) {
      endCommand(); // `&&` and `||` end it twice, harmlessly
    } else if (char === "(" || char === "{") {
      // The outer word stays open, so `$(pwd)/build` stays one word, not the path /build.
      open.push(current);
      current = { words: [], word: "", inWord: false };
    } else if ((char === ")" || char === "}") && open.length > 0) {
      endCommand();
      current = open.pop()!;
    } else {
      append(char);
    }
  }
  endCommand();
  while (open.length > 0) {
    current = open.pop()!;
    endCommand();
  }
  return done;
}

function escapesInDoubleQuotes(shell: Shell, next: string): boolean {
  return shell === "powershell" || '$`"\\\n'.includes(next);
}

const WRAPPERS = new Set(["command", "env", "exec", "nohup", "time", "xargs"]);

/** Drops leading `VAR=value` assignments and wrappers such as `env` or `xargs -0`. */
function unwrap(words: string[], shell: Shell): string[] {
  let start = 0;
  let wrapped = false;
  for (; start < words.length; start++) {
    const word = words[start]!;
    if (/^[A-Z_]\w*=/i.test(word) || (wrapped && word.startsWith("-"))) continue;
    if (!WRAPPERS.has(commandName(word, shell))) break;
    wrapped = true;
  }
  return words.slice(start);
}

function commandName(word: string, shell: Shell): string {
  const base = word.split(/[\\/]/).pop() ?? word;
  return shell === "powershell"
    ? base.toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, "")
    : base;
}

/** `-rf`, `-R`, `--recursive`: short flags may be clustered. */
function hasShortFlag(args: string[], letters: string, long: string): boolean {
  for (const arg of args) {
    if (arg === "--") return false;
    if (arg === long) return true;
    if (/^-[a-z]+$/i.test(arg) && [...letters].some((letter) => arg.includes(letter)))
      return true;
  }
  return false;
}

/** PowerShell accepts any unambiguous prefix of a parameter, and `-Name:value`. */
function isParameter(word: string, name: string, minLength: number): boolean {
  const flag = word.toLowerCase().split(":")[0]!;
  return flag.length >= minLength && name.startsWith(flag);
}

const PRIVILEGE_ESCALATION: Rule = () => "Privilege escalation";

const PACKAGE_VERBS = new Set([
  "add",
  "autoremove",
  "del",
  "dist-upgrade",
  "erase",
  "full-upgrade",
  "in",
  "install",
  "purge",
  "refresh",
  "reinstall",
  "remove",
  "rm",
  "uninstall",
  "upgrade",
]);
const OS_PACKAGES: Rule = (args) =>
  args.some((arg) => PACKAGE_VERBS.has(arg.toLowerCase()))
    ? "OS package install or removal"
    : undefined;

const PACMAN: Rule = (args) =>
  args.some(
    (arg) => /^-[SRU]/.test(arg) || ["--sync", "--remove", "--upgrade"].includes(arg),
  )
    ? "OS package install or removal"
    : undefined;

const NODE_VERBS = new Set([
  "add",
  "i",
  "in",
  "install",
  "link",
  "ln",
  "r",
  "remove",
  "rm",
  "un",
  "uninstall",
  "up",
  "update",
  "upgrade",
]);
const NODE_GLOBAL: Rule = (args) =>
  args.some((arg) => ["-g", "--global", "--location=global"].includes(arg)) &&
  args.some((arg) => NODE_VERBS.has(arg))
    ? "Global package install or removal"
    : undefined;

const YARN_GLOBAL: Rule = (args) =>
  args[0] === "global" && ["add", "remove", "upgrade"].includes(args[1] ?? "")
    ? "Global package install or removal"
    : undefined;

const SHARED_RULES: Record<string, Rule> = {
  apk: OS_PACKAGES,
  apt: OS_PACKAGES,
  "apt-get": OS_PACKAGES,
  brew: OS_PACKAGES,
  choco: OS_PACKAGES,
  dnf: OS_PACKAGES,
  doas: PRIVILEGE_ESCALATION,
  npm: NODE_GLOBAL,
  pacman: PACMAN,
  pnpm: NODE_GLOBAL,
  runas: PRIVILEGE_ESCALATION,
  scoop: OS_PACKAGES,
  snap: OS_PACKAGES,
  su: PRIVILEGE_ESCALATION,
  sudo: PRIVILEGE_ESCALATION,
  winget: OS_PACKAGES,
  yarn: YARN_GLOBAL,
  yum: OS_PACKAGES,
  zypper: OS_PACKAGES,
};

const BASH_RULES: Record<string, Rule> = {
  ...SHARED_RULES,
  rm: (args) =>
    hasShortFlag(args, "rR", "--recursive") ? "Recursive delete" : undefined,
  mv: (args, context) => {
    if (hasShortFlag(args, "f", "--force")) return "Forced move";
    const operands = args.filter((arg) => !arg.startsWith("-"));
    const destination = operands.pop();
    return destination !== undefined &&
      operands.length > 0 &&
      overwrites(operands, destination, context)
      ? "Move onto an existing destination"
      : undefined;
  },
};

const REMOVE_ITEM: Rule = (args) =>
  args.some((arg) => isParameter(arg, "-recurse", 2) || arg.toLowerCase() === "/s")
    ? "Recursive delete"
    : undefined;

const MOVE_ITEM: Rule = (args, context) => {
  if (args.some((arg) => isParameter(arg, "-force", 3))) return "Forced move";
  const sources: string[] = [];
  const positional: string[] = [];
  let destination: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith("-")) {
      positional.push(arg);
      continue;
    }
    const takesValue = ["-path", "-literalpath", "-destination"].some((name) =>
      isParameter(arg, name, 2),
    );
    if (!takesValue) continue;
    const value = arg.includes(":") ? arg.slice(arg.indexOf(":") + 1) : args[++i];
    if (value === undefined) continue;
    if (isParameter(arg, "-destination", 2)) destination = value;
    else sources.push(value);
  }
  if (sources.length === 0 && positional.length > 0) sources.push(positional.shift()!);
  destination ??= positional.shift();
  return destination !== undefined &&
    sources.length > 0 &&
    overwrites(sources, destination, context)
    ? "Move onto an existing destination"
    : undefined;
};

const START_PROCESS: Rule = (args) =>
  args.some((arg, i) => {
    const lower = arg.toLowerCase();
    return (
      lower === "-verb:runas" ||
      (lower === "-verb" && args[i + 1]?.toLowerCase() === "runas")
    );
  })
    ? "Privilege escalation"
    : undefined;

const POWERSHELL_RULES: Record<string, Rule> = {
  ...SHARED_RULES,
  del: REMOVE_ITEM,
  erase: REMOVE_ITEM,
  mi: MOVE_ITEM,
  move: MOVE_ITEM,
  "move-item": MOVE_ITEM,
  mv: MOVE_ITEM,
  rd: REMOVE_ITEM,
  "remove-item": REMOVE_ITEM,
  ri: REMOVE_ITEM,
  rm: REMOVE_ITEM,
  rmdir: REMOVE_ITEM,
  saps: START_PROCESS,
  start: START_PROCESS,
  "start-process": START_PROCESS,
};

function classifySimpleCommand(words: string[], context: Context): string | undefined {
  const [first, ...args] = unwrap(words, context.shell);
  if (first === undefined) return undefined;
  const name = commandName(first, context.shell);
  if (name === "git") return undefined;
  const rules = context.shell === "powershell" ? POWERSHELL_RULES : BASH_RULES;
  return rules[name]?.(args, context) ?? outsidePath(args, context);
}

/** Whether moving `sources` to `destination` replaces something that exists. */
function overwrites(sources: string[], destination: string, context: Context): boolean {
  const target = resolveWord(destination, context);
  if (!existsSync(target)) return false;
  if (!statSync(target).isDirectory()) return true;
  return sources.some((source) =>
    existsSync(context.api.join(target, context.api.basename(source))),
  );
}

const DEVICES = new Set([
  "/dev/null",
  "/dev/stdin",
  "/dev/stdout",
  "/dev/stderr",
  "/dev/tty",
]);

function outsidePath(args: string[], context: Context): string | undefined {
  for (const arg of args) {
    const word = pathPart(arg);
    if (!looksLikePath(word, context.shell) || DEVICES.has(word)) continue;
    if (!isInside(context.root, resolveWord(word, context), context.api)) {
      return `Path outside the root directory: ${word}`;
    }
  }
  return undefined;
}

/** Strips a redirection (`2>`, `>>`, `&>`) or a `--flag=` prefix. */
function pathPart(arg: string): string {
  const redirected = arg.replace(/^(?:\d*|&)(?:>>?|<)&?/, "");
  if (redirected !== arg) return redirected;
  return arg.startsWith("-") && arg.includes("=")
    ? arg.slice(arg.indexOf("=") + 1)
    : arg;
}

function looksLikePath(word: string, shell: Shell): boolean {
  if (word === "~" || /^~[\\/]/.test(word)) return true;
  if (word.split(/[\\/]/).includes("..")) return true;
  return shell === "powershell"
    ? /^(?:[a-z]:[\\/]|\\\\)/i.test(word)
    : word.startsWith("/");
}

function resolveWord(word: string, context: Context): string {
  const expanded =
    word === "~" || /^~[\\/]/.test(word)
      ? context.api.join(homedir(), word.slice(1))
      : word;
  return context.api.resolve(context.cwd, expanded);
}
