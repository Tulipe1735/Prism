import { readFile, writeFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";
import { z } from "zod";
import {
  DeviceStartResponse,
  DeviceTokenResponse,
  ServerFrame,
} from "../src/runner.ts";

const filename = fileURLToPath(
  new URL("../../../apps/runner/native/server-schemas.json", import.meta.url),
);
// Use the output shape the Server emits, so unknown fields cannot be
// interpreted as Go struct fields when the validated payload is decoded.
const options: z.core.ToJSONSchemaParams = {
  override({ jsonSchema }): void {
    if (typeof jsonSchema.maxLength === "number") {
      jsonSchema.maxUTF16Length = jsonSchema.maxLength;
    }
  },
};
const schemas = {
  serverFrame: z.toJSONSchema(ServerFrame, options),
  deviceStart: z.toJSONSchema(DeviceStartResponse, options),
  deviceToken: z.toJSONSchema(DeviceTokenResponse, options),
};
const generated = await format(JSON.stringify(schemas), {
  ...(await resolveConfig(filename)),
  filepath: filename,
});
if (process.argv.includes("--check")) {
  if ((await readFile(filename, "utf8")) !== generated) {
    throw new Error("Runner schemas have drifted. Run pnpm runner:schema.");
  }
} else {
  await writeFile(filename, generated);
}
