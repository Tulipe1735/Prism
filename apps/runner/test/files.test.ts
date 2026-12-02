import { mkdtemp, readFile as read, rm, writeFile as write } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { editFile, READ_CHAR_LIMIT, readFile, writeFile } from "../src/core/files.ts";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "prism-files-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const numbered = (count: number): string =>
  Array.from({ length: count }, (_, i) => `line ${i + 1}\n`).join("");

describe("readFile", () => {
  it("returns a small file whole", async () => {
    const file = path.join(dir, "a.txt");
    await write(file, "one\ntwo\n");
    expect(await readFile(file)).toEqual({ outcome: "ok", text: "one\ntwo" });
  });

  it("reads from a 1-based offset up to a line limit and says how to continue", async () => {
    const file = path.join(dir, "a.txt");
    await write(file, numbered(10));
    expect(await readFile(file, 3, 2)).toEqual({
      outcome: "ok",
      text: "line 3\nline 4\n\n[Showing lines 3-4 of 10. Continue with offset 5.]",
    });
  });

  it("stops at the character cap on a line boundary", async () => {
    const file = path.join(dir, "big.txt");
    const line = "x".repeat(999);
    await write(file, `${line}\n`.repeat(100));
    const result = await readFile(file);
    const shown = READ_CHAR_LIMIT / 1_000;
    expect(result).toEqual({
      outcome: "ok",
      text: `${Array.from({ length: shown }, () => line).join("\n")}\n\n[Showing lines 1-${shown} of 100. Continue with offset ${shown + 1}.]`,
    });
  });

  it("says how long the file is when the offset is past the end", async () => {
    const file = path.join(dir, "a.txt");
    await write(file, numbered(3));
    expect(await readFile(file, 10)).toEqual({
      outcome: "ok",
      text: `[${file} has 3 lines.]`,
    });
  });

  it("refuses a binary file", async () => {
    const file = path.join(dir, "a.bin");
    await write(file, Uint8Array.from([1, 0, 2]));
    expect(await readFile(file)).toMatchObject({ outcome: "error" });
  });

  it("rejects a missing file", async () => {
    await expect(readFile(path.join(dir, "missing.txt"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});

describe("writeFile", () => {
  it("creates missing parent directories", async () => {
    const file = path.join(dir, "a", "b", "c.txt");
    expect(await writeFile(file, "héllo")).toMatchObject({ outcome: "ok" });
    expect(await read(file, "utf8")).toBe("héllo");
  });

  it("replaces an existing file", async () => {
    const file = path.join(dir, "a.txt");
    await write(file, "old");
    await writeFile(file, "new");
    expect(await read(file, "utf8")).toBe("new");
  });
});

describe("editFile", () => {
  it("replaces exactly one occurrence", async () => {
    const file = path.join(dir, "a.ts");
    await write(file, "const a = 1;\nconst b = 2;\n");
    expect(await editFile(file, "b = 2", "b = 3")).toMatchObject({ outcome: "ok" });
    expect(await read(file, "utf8")).toBe("const a = 1;\nconst b = 3;\n");
  });

  it("refuses when oldText is missing and leaves the file alone", async () => {
    const file = path.join(dir, "a.ts");
    await write(file, "const a = 1;\n");
    expect(await editFile(file, "const z", "x")).toEqual({
      outcome: "error",
      message: expect.stringContaining("0 times"),
    });
    expect(await read(file, "utf8")).toBe("const a = 1;\n");
  });

  it("refuses when oldText occurs twice and leaves the file alone", async () => {
    const file = path.join(dir, "a.ts");
    await write(file, "x = 1;\nx = 1;\n");
    expect(await editFile(file, "x = 1;", "x = 2;")).toEqual({
      outcome: "error",
      message: expect.stringContaining("2 times"),
    });
    expect(await read(file, "utf8")).toBe("x = 1;\nx = 1;\n");
  });

  it("inserts newText literally", async () => {
    const file = path.join(dir, "a.ts");
    await write(file, "price\n");
    await editFile(file, "price", "$& $1 $$");
    expect(await read(file, "utf8")).toBe("$& $1 $$\n");
  });

  it("keeps a CRLF file's line endings", async () => {
    const file = path.join(dir, "a.ps1");
    await write(file, "a\r\nb\r\nc\r\n");
    expect(await editFile(file, "a\nb", "a\nB\nb")).toMatchObject({ outcome: "ok" });
    expect(await read(file, "utf8")).toBe("a\r\nB\r\nb\r\nc\r\n");
  });
});
