import { readlink, realpath } from "node:fs/promises";
import nodePath from "node:path";

/** A file tool's path, or a command's cwd, resolved against the Runner's root directory. */
export interface Target {
  /** Absolute, with symbolic links resolved as far as the path exists. */
  path: string;
  inside: boolean;
}

type PathApi = typeof nodePath.posix;

/** Whether absolute `target` is `root` or below it. win32 compares case-insensitively. */
export function isInside(
  root: string,
  target: string,
  api: PathApi = nodePath,
): boolean {
  const relative = api.relative(root, target);
  return (
    relative === "" ||
    (!api.isAbsolute(relative) &&
      relative !== ".." &&
      !relative.startsWith(`..${api.sep}`))
  );
}

/**
 * Resolves `input` (relative to the root, or absolute) and decides whether it stays inside
 * the root once `..` and symbolic links are followed, including links that dangle.
 */
export async function resolveInRoot(root: string, input: string): Promise<Target> {
  const realRoot = await canonical(root);
  const path = await canonical(nodePath.resolve(realRoot, input));
  return { path, inside: isInside(realRoot, path) };
}

const MAX_LINKS = 40;

/** Resolves links in the longest existing prefix of an absolute path; keeps the rest. */
async function canonical(path: string): Promise<string> {
  let current = path;
  const missing: string[] = [];
  for (let links = 0; links <= MAX_LINKS;) {
    try {
      return nodePath.join(await realpath(current), ...missing);
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    // A dangling link still decides where a write lands.
    const link = await readlink(current).catch(() => undefined);
    if (link !== undefined) {
      current = nodePath.resolve(nodePath.dirname(current), link);
      links++;
      continue;
    }
    const parent = nodePath.dirname(current);
    if (parent === current) return nodePath.join(current, ...missing);
    missing.unshift(nodePath.basename(current));
    current = parent;
  }
  throw new Error(`Too many symbolic links: ${path}`);
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}
