import { z } from "zod";

const bytes = new TextEncoder();
const byteLength = (text: string): number => bytes.encode(text).length;
const maxCliCount = 32;

export const RunnerCliName = z
  .string()
  .max(128)
  .regex(/^cli-anything-[a-z0-9][a-z0-9._-]*$/);
export const Sha256 = z.string().regex(/^[a-f0-9]{64}$/);

const Cli = z.object({
  name: RunnerCliName,
  path: z
    .string()
    .min(1)
    .max(4096)
    .regex(/^(?:\/|[A-Z]:[\\/]|\\\\)/i)
    .refine(
      (path) =>
        byteLength(path) <= 4096 &&
        !Array.from(path).some((char) => char.charCodeAt(0) < 32 || char === "\x7F"),
    ),
});
const MissingSkill = z.strictObject({
  status: z.literal("missing"),
  reason: z.enum([
    "metadata-not-found",
    "skill-not-found",
    "skill-too-large",
    "skill-unreadable",
    "report-too-large",
  ]),
});
const AvailableSkill = z.strictObject({
  status: z.literal("available"),
  text: z
    .string()
    .min(1)
    .max(65_536)
    .refine((text) => byteLength(text) <= 65_536),
  sha256: Sha256,
});
const ReportedCli = z.strictObject({
  ...Cli.shape,
  skill: z.discriminatedUnion("status", [AvailableSkill, MissingSkill]),
});

export const RunnerCliReport = z
  .array(ReportedCli)
  .max(maxCliCount)
  .refine((clis) => new Set(clis.map(({ name }) => name)).size === clis.length)
  .refine(
    (clis) =>
      clis.reduce(
        (total, { name, path, skill }) =>
          total +
          byteLength(name) +
          byteLength(path) +
          (skill.status === "available"
            ? byteLength(skill.text) + skill.sha256.length
            : skill.reason.length),
        0,
      ) <= 262_144,
  );
export type RunnerCliReport = z.infer<typeof RunnerCliReport>;

export const RunnerCliViews = z
  .array(
    Cli.extend({
      imported: z.boolean(),
      skill: z.discriminatedUnion("status", [
        z.object({ status: z.literal("available") }),
        MissingSkill,
      ]),
    }),
  )
  .max(maxCliCount);
