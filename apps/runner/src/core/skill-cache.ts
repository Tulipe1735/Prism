import type { CachedSkill } from "@prism/protocol";
import { Buffer } from "node:buffer";
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

export async function cacheSkill(skill: CachedSkill): Promise<string> {
  const root = path.join(homedir(), ".prism-runner", "skills");
  const target = path.join(root, `${skill.name}@${skill.revision}`);
  const exists = await stat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (exists?.isDirectory()) return target;
  const files = Object.entries(skill.files);
  for (const [name, data] of files) {
    if (
      name.split("/").some(
        (part) =>
          !part ||
          part === "." ||
          part === ".." ||
          // Windows forbids device names and control characters in file names.
          // eslint-disable-next-line no-control-regex
          /[\\:<>|?*"\x00-\x1F]|[. ]$|^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(
            part,
          ),
      ) ||
      !/^[a-z0-9+/]*={0,2}$/i.test(data)
    )
      throw new Error("Skill contains an invalid file path or encoding.");
  }
  await mkdir(root, { recursive: true, mode: 0o700 });
  const temporary = await mkdtemp(path.join(root, ".install-"));
  try {
    for (const [name, data] of files) {
      const destination = path.join(temporary, ...name.split("/"));
      await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
      await writeFile(destination, Buffer.from(data, "base64"), {
        flag: "wx",
        mode: 0o600,
      });
    }
    try {
      await rename(temporary, target);
    } catch (error) {
      if (!(await stat(target).catch(() => undefined))?.isDirectory()) throw error;
    }
    return target;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
