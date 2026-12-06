import { z } from "zod";
import { RunnerCliName, Sha256 } from "./runner-cli.ts";
import { RunnerId } from "./runner-id.ts";

export const SkillName = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(64);
export const SkillId = z.string().uuid();

export const GitHubSkillSource = z.object({
  repository: z.string().regex(/^[\w-]+\/[\w.-]+$/),
  ref: z.string().min(1).max(240).nullable(),
  directory: z.string().max(1024),
  commit: z.string().regex(/^[a-f0-9]{40}$/),
});

export const NpmSkillSpec = z.object({
  packageName: z
    .string()
    .max(214)
    .regex(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/),
  selector: z
    .string()
    .max(128)
    .regex(/^[a-z0-9][\w.+-]*$/i),
  directory: z.string().max(1024),
});
export const NpmSkillSource = NpmSkillSpec.extend({
  version: z
    .string()
    .max(128)
    .regex(/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/),
  integrity: z.string().regex(/^sha512-[A-Za-z0-9+/]{86}==$/),
});
export const ArchiveSkillSource = z.union([GitHubSkillSource, NpmSkillSource]);
export type ArchiveSkillSource = z.infer<typeof ArchiveSkillSource>;
export const RunnerSkillSource = z.object({
  type: z.literal("runner"),
  runnerId: RunnerId,
  cliName: RunnerCliName,
  sha256: Sha256,
});
export type RunnerSkillSource = z.infer<typeof RunnerSkillSource>;
export const SkillSource = z.union([ArchiveSkillSource, RunnerSkillSource]);

export const SkillCandidate = z.object({
  name: SkillName,
  description: z.string().min(1).max(1024),
  directory: z.string(),
});
export type SkillCandidate = z.infer<typeof SkillCandidate>;

export const SkillView = SkillCandidate.omit({ directory: true }).extend({
  id: SkillId,
  enabled: z.boolean(),
  source: SkillSource,
  contentHash: Sha256,
});
export type SkillView = z.infer<typeof SkillView>;

export const DiscoverSkillsRequest = z.object({ source: z.string().min(1).max(2048) });
export const DiscoverSkillsResponse = z.object({
  source: ArchiveSkillSource,
  skills: z.array(SkillCandidate),
});
export type DiscoverSkillsResponse = z.infer<typeof DiscoverSkillsResponse>;

export const InstallSkillsRequest = z.object({
  source: ArchiveSkillSource,
  directories: z.array(z.string().max(1024)).min(1).max(50),
});
export const UpdateSkillRequest = z.object({ enabled: z.boolean() });

const maxSkillFiles = 10_000;
const maxSkillFileCharacters = 6_710_000;

export const SkillFiles = z
  .record(z.string().min(1).max(1024), z.string())
  .refine(
    (files) =>
      Object.keys(files).length <= maxSkillFiles &&
      Object.values(files).reduce((length, file) => length + file.length, 0) <=
        maxSkillFileCharacters,
  )
  .meta({ maxProperties: maxSkillFiles, maxTotalStringLength: maxSkillFileCharacters });
export const CachedSkill = z.object({
  name: SkillName,
  revision: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  files: SkillFiles,
});
export type CachedSkill = z.infer<typeof CachedSkill>;
