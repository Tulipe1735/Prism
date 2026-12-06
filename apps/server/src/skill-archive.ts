import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import {
  type ArchiveSkillSource,
  GitHubSkillSource,
  NpmSkillSource,
  NpmSkillSpec,
  SkillCandidate,
  type SkillSource,
} from "@prism/protocol";
import { extract } from "tar-stream";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

const MAX_SKILL_BYTES = 5_000_000;
const MAX_ARCHIVE_BYTES = 40_000_000;
type Source =
  Omit<z.infer<typeof GitHubSkillSource>, "commit"> | z.infer<typeof NpmSkillSpec>;
const REGISTRY = "https://registry.npmjs.org";
const NPM_LINKS = new Set([
  "https://npmx.dev",
  "https://www.npmjs.com",
  "https://npmjs.com",
]);
const NpmMetadata = z.object({
  name: z.string(),
  version: NpmSkillSource.shape.version,
  dist: z.object({ tarball: z.url(), integrity: NpmSkillSource.shape.integrity }),
});

export interface SkillBundle {
  candidate: ReturnType<typeof SkillCandidate.parse>;
  source: ReturnType<typeof SkillSource.parse>;
  contentHash: string;
  files: Record<string, string>;
}

export function parseSkillSource(input: string): Source {
  const raw = input.trim();
  if (/^[\w-]+\/[\w.-]+$/.test(raw))
    return { repository: raw, ref: null, directory: "" };
  if (raw.startsWith("npm:") || !raw.includes("://"))
    return parseNpmSpec(raw.replace(/^npm:/, ""));
  const link = new URL(raw);
  if (NPM_LINKS.has(link.origin) && !link.username && !link.password) {
    const path = decodeURIComponent(link.pathname)
      .replace(/^\//, "")
      .replace(/\/$/, "");
    const spec = path.replace(/^package\//, "").replace(/\/v\/([^/]+)$/, "@$1");
    return parseNpmSpec(spec);
  }
  if (link.origin !== "https://github.com" || link.username || link.password)
    throw new Error(
      "Enter a public GitHub repository, npm package name, or package URL.",
    );
  const [owner, repo, tree, ref, ...parts] = link.pathname
    .split("/")
    .filter(Boolean)
    .map(decodeURIComponent);
  if (!owner || !repo || (tree !== undefined && (tree !== "tree" || !ref)))
    throw new Error("Enter a public GitHub repository or directory URL.");
  const { commit: _commit, ...source } = GitHubSkillSource.parse({
    repository: `${owner}/${repo.replace(/\.git$/, "")}`,
    ref: ref ?? null,
    directory: parts.join("/"),
    commit: "0".repeat(40),
  });
  return source;
}

function parseNpmSpec(spec: string): z.infer<typeof NpmSkillSpec> {
  const at = spec.lastIndexOf("@");
  return NpmSkillSpec.parse({
    packageName: at > 0 ? spec.slice(0, at) : spec,
    selector: at > 0 ? spec.slice(at + 1) : "latest",
    directory: "",
  });
}

async function npmMetadata(
  packageName: string,
  selector: string,
  signal: AbortSignal,
): Promise<z.infer<typeof NpmMetadata>> {
  const response = await fetch(
    `${REGISTRY}/${encodeURIComponent(packageName)}/${encodeURIComponent(selector)}`,
    { redirect: "error", signal },
  );
  if (!response.ok) throw new Error(`npm Registry returned HTTP ${response.status}.`);
  const metadata = NpmMetadata.parse(await response.json());
  if (metadata.name !== packageName)
    throw new Error("npm Registry returned a different package.");
  return metadata;
}

async function github(path: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(`https://${path}`, {
    redirect: "error",
    headers: { accept: "application/vnd.github+json", "user-agent": "Prism" },
    signal,
  });
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}.`);
  return response;
}

export async function resolveSkillSource(
  source: Source,
  signal: AbortSignal,
): Promise<ArchiveSkillSource> {
  if ("packageName" in source) {
    const { version, dist } = await npmMetadata(
      source.packageName,
      source.selector,
      signal,
    );
    return NpmSkillSource.parse({ ...source, version, integrity: dist.integrity });
  }
  const repo = `api.github.com/repos/${source.repository}`;
  let ref = source.ref;
  if (ref === null) {
    const metadata = (await (await github(repo, signal)).json()) as {
      default_branch: string;
    };
    ref = metadata.default_branch;
  }
  const head = (await (
    await github(`${repo}/commits/${encodeURIComponent(ref)}`, signal)
  ).json()) as { sha: string };
  return GitHubSkillSource.parse({ ...source, commit: head.sha });
}

async function sourceArchive(
  source: ArchiveSkillSource,
  signal: AbortSignal,
): Promise<Response> {
  if ("repository" in source)
    return github(
      `codeload.github.com/${source.repository}/tar.gz/${source.commit}`,
      signal,
    );
  const metadata = await npmMetadata(source.packageName, source.version, signal);
  if (
    metadata.version !== source.version ||
    metadata.dist.integrity !== source.integrity
  )
    throw new Error("npm package metadata no longer matches the selected version.");
  const tarball = new URL(metadata.dist.tarball);
  if (tarball.origin !== REGISTRY || tarball.username || tarball.password)
    throw new Error("npm Skill archives must be hosted on the npm Registry.");
  const response = await fetch(tarball, { redirect: "error", signal });
  if (!response.ok)
    throw new Error(`npm Registry returned HTTP ${response.status} for the archive.`);
  return response;
}

/** Reads the source archive into memory. Archive paths never reach the filesystem. */
export async function skillBundles(
  source: ArchiveSkillSource,
  signal: AbortSignal,
): Promise<SkillBundle[]> {
  const response = await sourceArchive(source, signal);
  if (response.body === null) throw new Error("Skill archive has no body.");
  const files = new Map<string, Buffer>();
  const tar = extract();
  tar.on("entry", (header, stream, next) => {
    const path = header.name.split("/").slice(1).join("/");
    if (
      header.type !== "file" ||
      !safeArchivePath(path) ||
      (source.directory && !path.startsWith(`${source.directory}/`))
    ) {
      stream.once("end", next).resume();
      return;
    }
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.once("end", () => {
      if (files.size >= 10_000 || files.has(path)) {
        next(new Error("Skill archive contains too many files or duplicate paths."));
        return;
      }
      files.set(path, Buffer.concat(chunks));
      next();
    });
  });
  let size = 0;
  const bound = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      if (size > MAX_ARCHIVE_BYTES) done(new Error("Skill archive exceeds 40 MB."));
      else done(null, chunk);
    },
  });
  const hash = createHash("sha512");
  let compressedSize = 0;
  const compressed = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      compressedSize += chunk.length;
      if (compressedSize > MAX_ARCHIVE_BYTES)
        return done(new Error("Compressed Skill archive exceeds 40 MB."));
      hash.update(chunk);
      done(null, chunk);
    },
  });
  await pipeline(
    Readable.fromWeb(response.body),
    compressed,
    createGunzip(),
    bound,
    tar,
    {
      signal,
    },
  );
  if ("integrity" in source && `sha512-${hash.digest("base64")}` !== source.integrity)
    throw new Error("npm Skill archive did not pass its integrity check.");

  return [...files].flatMap(([path, file]) => {
    if (path !== "SKILL.md" && !path.endsWith("/SKILL.md")) return [];
    const directory = path.slice(0, -"SKILL.md".length).replace(/\/$/, "");
    const prefix = directory ? `${directory}/` : "";
    const entries = [...files].filter(([name]) => name.startsWith(prefix));
    const candidate = skillCandidate(file.toString("utf8"), directory, path);
    if (entries.reduce((sum, [, bytes]) => sum + bytes.length, 0) > MAX_SKILL_BYTES)
      throw new Error(`${path} exceeds 5 MB.`);
    for (const [name, bytes] of entries) {
      const magic = bytes.subarray(0, 4).toString("hex");
      if (
        /\.(?:exe|dll|so|dylib|com|msi)$/i.test(name) ||
        /^(?:4d5a|7f454c46|feedfac[ef]|c[ef]faedfe|cafebabe)/.test(magic)
      )
        throw new Error(`${name} is a binary executable.`);
    }
    const bundle = Object.fromEntries(
      entries
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, bytes]) => [name.slice(prefix.length), bytes.toString("base64")]),
    );
    return [
      {
        candidate,
        source: { ...source, directory },
        contentHash: createHash("sha256").update(JSON.stringify(bundle)).digest("hex"),
        files: bundle,
      },
    ];
  });
}

export function skillCandidate(
  text: string,
  directory = "",
  path = "SKILL.md",
): SkillCandidate {
  const meta = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!meta) throw new Error(`${path} is missing YAML frontmatter.`);
  return SkillCandidate.parse({
    ...parseYaml(meta[1]!, { maxAliasCount: 0 }),
    directory,
  });
}

function safeArchivePath(path: string): boolean {
  return (
    path.length <= 1024 &&
    path
      .split("/")
      .every(
        (part) =>
          part.length > 0 && part !== "." && part !== ".." && !/[\\:\0]/.test(part),
      )
  );
}
