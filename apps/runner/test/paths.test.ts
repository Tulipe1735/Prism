import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isInside, resolveInRoot } from "../src/core/paths.ts";

let sandbox: string;
let root: string;
let outside: string;

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(path.join(tmpdir(), "prism-paths-")));
  root = path.join(sandbox, "root");
  outside = path.join(sandbox, "outside");
  await mkdir(path.join(root, "src"), { recursive: true });
  await mkdir(outside);
  await writeFile(path.join(root, "src", "a.ts"), "a");
  await writeFile(path.join(outside, "secret.txt"), "s");
});

afterEach(async () => {
  await rm(sandbox, { recursive: true, force: true });
});

describe("resolveInRoot", () => {
  it("resolves a relative path against the root", async () => {
    expect(await resolveInRoot(root, "src/a.ts")).toEqual({
      path: path.join(root, "src", "a.ts"),
      inside: true,
    });
  });

  it("accepts the root itself", async () => {
    expect(await resolveInRoot(root, ".")).toEqual({ path: root, inside: true });
  });

  it("accepts an absolute path inside the root", async () => {
    const target = await resolveInRoot(root, path.join(root, "src", "a.ts"));
    expect(target.inside).toBe(true);
  });

  it("accepts a file that does not exist yet", async () => {
    expect(await resolveInRoot(root, "new/dir/file.ts")).toEqual({
      path: path.join(root, "new", "dir", "file.ts"),
      inside: true,
    });
  });

  it("rejects .. that climbs out of the root", async () => {
    expect(await resolveInRoot(root, "src/../../outside/secret.txt")).toEqual({
      path: path.join(outside, "secret.txt"),
      inside: false,
    });
  });

  it("rejects an absolute path outside the root", async () => {
    expect((await resolveInRoot(root, "/etc/passwd")).inside).toBe(false);
  });

  it("rejects a sibling whose name starts with the root's name", async () => {
    await mkdir(`${root}-evil`);
    expect((await resolveInRoot(root, `${root}-evil/x`)).inside).toBe(false);
  });

  it("rejects a symlinked directory that points outside", async () => {
    await symlink(outside, path.join(root, "escape"));
    expect(await resolveInRoot(root, "escape/secret.txt")).toEqual({
      path: path.join(outside, "secret.txt"),
      inside: false,
    });
  });

  it("rejects a new file under a symlinked directory that points outside", async () => {
    await symlink(outside, path.join(root, "escape"));
    expect((await resolveInRoot(root, "escape/new/file.txt")).inside).toBe(false);
  });

  it("rejects a dangling symlink whose target is outside", async () => {
    await symlink(path.join(outside, "not-yet.txt"), path.join(root, "dangling"));
    expect(await resolveInRoot(root, "dangling")).toEqual({
      path: path.join(outside, "not-yet.txt"),
      inside: false,
    });
  });

  it("accepts a symlink that stays inside", async () => {
    await symlink(path.join(root, "src"), path.join(root, "alias"));
    expect(await resolveInRoot(root, "alias/a.ts")).toEqual({
      path: path.join(root, "src", "a.ts"),
      inside: true,
    });
  });

  it("follows a root that is itself a symlink", async () => {
    const linkedRoot = path.join(sandbox, "linked-root");
    await symlink(root, linkedRoot);
    expect(await resolveInRoot(linkedRoot, "src/a.ts")).toEqual({
      path: path.join(root, "src", "a.ts"),
      inside: true,
    });
  });
});

describe("isInside on Windows paths", () => {
  const win = path.win32;

  it("compares case-insensitively", () => {
    expect(isInside("C:\\Users\\Me\\Work", "c:\\users\\me\\WORK\\a.txt", win)).toBe(
      true,
    );
  });

  it("rejects another drive", () => {
    expect(isInside("C:\\Users\\Me\\Work", "D:\\Work\\a.txt", win)).toBe(false);
  });

  it("rejects a sibling with a longer name", () => {
    expect(isInside("C:\\Users\\Me\\Work", "C:\\Users\\Me\\Workshop", win)).toBe(false);
  });

  it("rejects the parent", () => {
    expect(isInside("C:\\Users\\Me\\Work", "C:\\Users\\Me", win)).toBe(false);
  });
});
