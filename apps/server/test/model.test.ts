import type { AddressInfo } from "node:net";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { ModelToolCall } from "@prism/protocol";
import { afterEach, describe, expect, it } from "vitest";
import {
  type ChatEvent,
  type ChatRequest,
  ModelError,
  openAiChat,
} from "../src/model.ts";

let server: Server | undefined;
afterEach(() => {
  server?.close();
});

interface Received {
  authorization: string | undefined;
  path: string | undefined;
  body: any;
}

/** An OpenAI-compatible endpoint that replays `chunks` as one SSE stream. */
async function endpoint(
  chunks: string[],
  status = 200,
): Promise<{ baseUrl: string; received: Received[] }> {
  const received: Received[] = [];
  server = createServer((request: IncomingMessage, response) => {
    let text = "";
    request.on("data", (chunk) => (text += chunk));
    request.on("end", () => {
      received.push({
        authorization: request.headers.authorization,
        path: request.url,
        body: JSON.parse(text),
      });
      if (status !== 200) {
        response.writeHead(status).end('{"error":{"message":"invalid key"}}');
        return;
      }
      response.writeHead(200, { "content-type": "text/event-stream" });
      // Split each event across writes to exercise reassembly.
      for (const chunk of chunks) {
        const frame = `data: ${chunk}\r\n\r\n`;
        response.write(frame.slice(0, 7));
        response.write(frame.slice(7));
      }
      response.end(": keep-alive\n\ndata: [DONE]\n\n");
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/`,
    received,
  };
}

function delta(value: Record<string, unknown>): string {
  return JSON.stringify({ choices: [{ delta: value }] });
}

async function collect(request: ChatRequest): Promise<ChatEvent[]> {
  const events: ChatEvent[] = [];
  for await (const event of openAiChat(request)) events.push(event);
  return events;
}

function request(baseUrl: string, overrides: Partial<ChatRequest> = {}): ChatRequest {
  return {
    model: { baseUrl, model: "deepseek-flash", apiKey: "sk-secret" },
    messages: [{ role: "user", content: "hi" }],
    tools: [],
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe("openAiChat", () => {
  it("streams reasoning, text and assembled tool calls", async () => {
    const { baseUrl } = await endpoint([
      delta({ reasoning_content: "Think" }),
      delta({ reasoning_content: "ing." }),
      delta({ content: "Let me look." }),
      delta({
        tool_calls: [
          {
            index: 0,
            id: "call_a",
            function: { name: "run_command", arguments: '{"comm' },
          },
        ],
      }),
      delta({ tool_calls: [{ index: 0, function: { arguments: 'and":"ls"}' } }] }),
      delta({
        tool_calls: [{ index: 1, function: { name: "read_file", arguments: "{}" } }],
      }),
    ]);
    const events = await collect(request(baseUrl));
    expect(events.slice(0, 3)).toEqual([
      { type: "reasoning", text: "Think" },
      { type: "reasoning", text: "ing." },
      { type: "text", text: "Let me look." },
    ]);
    expect(events[3]).toEqual({
      type: "tool_call",
      call: { id: "call_a", name: "run_command", arguments: '{"command":"ls"}' },
    });
    // A provider that omits the id still yields a usable one.
    expect(events[4]).toMatchObject({
      type: "tool_call",
      call: {
        id: expect.stringMatching(/^call_1_/),
        name: "read_file",
        arguments: "{}",
      },
    });
  });

  it("sends the key, the tools and the history, reasoning included", async () => {
    const { baseUrl, received } = await endpoint([delta({ content: "ok" })]);
    const toolCall = ModelToolCall.parse({
      id: "call_a",
      name: "run_command",
      arguments: '{"command":"ls"}',
    });
    await collect(
      request(baseUrl, {
        messages: [
          { role: "system", content: "You are Prism." },
          { role: "user", content: "list" },
          {
            role: "assistant",
            content: "",
            reasoning: "Use ls.",
            toolCalls: [toolCall],
          },
          { role: "tool", toolCallId: "call_a", content: "README.md" },
          {
            role: "assistant",
            content: "One file.",
            reasoning: "Done.",
            toolCalls: [],
          },
        ],
        tools: [
          { name: "run_command", description: "Run.", parameters: { type: "object" } },
        ],
      }),
    );
    expect(received).toHaveLength(1);
    expect(received[0]!.authorization).toBe("Bearer sk-secret");
    expect(received[0]!.body).toEqual({
      model: "deepseek-flash",
      stream: true,
      tools: [
        {
          type: "function",
          function: {
            name: "run_command",
            description: "Run.",
            parameters: { type: "object" },
          },
        },
      ],
      messages: [
        { role: "system", content: "You are Prism." },
        { role: "user", content: "list" },
        {
          role: "assistant",
          content: null,
          reasoning_content: "Use ls.",
          tool_calls: [
            {
              id: "call_a",
              type: "function",
              function: { name: "run_command", arguments: '{"command":"ls"}' },
            },
          ],
        },
        { role: "tool", tool_call_id: "call_a", content: "README.md" },
        { role: "assistant", content: "One file.", reasoning_content: "Done." },
      ],
    });
  });

  it("throws a ModelError with the provider's answer on failure", async () => {
    const { baseUrl } = await endpoint([], 401);
    const failure = collect(request(baseUrl));
    await expect(failure).rejects.toBeInstanceOf(ModelError);
    await expect(failure).rejects.toThrow("HTTP 401");
  });

  it("uses a Magpie gateway model ID and bearer token over Chat Completions", async () => {
    const { baseUrl, received } = await endpoint([delta({ content: "Via Magpie" })]);
    const model = { baseUrl, model: "office/group/coding", apiKey: "magpie-prism" };
    await expect(collect(request(baseUrl, { model }))).resolves.toEqual([
      { type: "text", text: "Via Magpie" },
    ]);
    expect(received[0]).toMatchObject({
      path: "/v1/chat/completions",
      authorization: "Bearer magpie-prism",
      body: { model: "office/group/coding", stream: true },
    });
  });
});
