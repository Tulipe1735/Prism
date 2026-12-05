import { writeFileSync } from "node:fs";
import process from "node:process";
import { createInterface } from "node:readline";

const inputSchema = { type: "object", properties: {} };
const tools = [
  ...["inspect", "wait"].map((name) => ({
    name,
    description: `Test tool ${name}`,
    inputSchema,
    annotations: { readOnlyHint: true },
  })),
  { name: "mutate", inputSchema, annotations: { readOnlyHint: false } },
  { name: "exit", inputSchema },
  ...Array.from(
    { length: Number(process.env.PRISM_MCP_TEST_EXTRA_TOOLS ?? 0) },
    (_, i) => ({
      name: `extra-${i}`,
      inputSchema,
    }),
  ),
];
const waits = new Map();

function reply(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
}

const lines = createInterface({ input: process.stdin });
for await (const line of lines) {
  const { id, method, params } = JSON.parse(line);
  if (method === "initialize") {
    reply(id, {
      protocolVersion: params.protocolVersion,
      serverInfo: { name: "prism-test", version: "1" },
      capabilities: { tools: {} },
    });
  } else if (method === "tools/list") {
    // Exercise discovery across pages.
    reply(
      id,
      params?.cursor
        ? { tools: tools.slice(2) }
        : {
            tools: tools.slice(0, 2),
            nextCursor: "second",
          },
    );
  } else if (method === "tools/call") {
    const { name, arguments: args } = params;
    switch (name) {
      case "inspect":
        reply(id, {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                cwd: process.cwd(),
                label: process.env.PRISM_MCP_TEST_LABEL,
                args,
              }),
            },
            { type: "image", mimeType: "image/png", data: "aGk=" },
            { type: "resource_link", uri: "file:///notes.txt", name: "notes.txt" },
          ],
        });
        break;
      case "mutate":
        writeFileSync("mutated", "yes");
        reply(id, {
          isError: true,
          content: [{ type: "text", text: "test tool error" }],
        });
        break;
      case "wait":
        waits.set(id, args.marker);
        writeFileSync(`started-${args.marker}`, "yes");
        break;
      case "exit":
        process.exit(7);
    }
  } else if (method === "notifications/cancelled" && waits.has(params.requestId)) {
    writeFileSync(`cancelled-${waits.get(params.requestId)}`, params.reason);
    waits.delete(params.requestId);
  }
}
