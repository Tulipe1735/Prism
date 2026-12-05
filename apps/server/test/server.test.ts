/**
 * Every suite that needs a database runs from this one file, so one worker holds
 * one PGlite instance (about 450 MB) instead of one per file.
 */
import { beforeAll } from "vitest";
import { database } from "./harness.ts";
import "./agent.suite.ts";
import "./auth.suite.ts";
import "./isolation.suite.ts";
import "./m2.suite.ts";
import "./runner-e2e.suite.ts";
import "./runners.suite.ts";
import "./settings.suite.ts";

beforeAll(async () => {
  await database();
}, 120_000);
