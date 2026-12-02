import { randomUUID } from "node:crypto";
import { ModelToolCall } from "@prism/protocol";

/** The user's OpenAI-compatible endpoint, with the key already opened. */
export interface ModelConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
}

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | {
      role: "assistant";
      content: string;
      /** Provider reasoning; DeepSeek needs it sent back on every assistant turn. */
      reasoning?: string;
      toolCalls: ModelToolCall[];
    }
  | { role: "tool"; toolCallId: string; content: string };

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatRequest {
  model: ModelConfig;
  messages: ChatMessage[];
  tools: ToolDefinition[];
  signal: AbortSignal;
}

export type ChatEvent =
  | { type: "text"; text: string }
  /** Thinking streamed before the answer: transport state, never shown as a result. */
  | { type: "reasoning"; text: string }
  /** A complete tool call, assembled from the stream fragments. */
  | { type: "tool_call"; call: ModelToolCall };

/** Streams one model turn. Injected so tests can script the model. */
export type StreamChat = (request: ChatRequest) => AsyncIterable<ChatEvent>;

/** Thrown when the provider refuses or the stream cannot be read. */
export class ModelError extends Error {
  override name = "ModelError";
}

/**
 * One Chat Completions turn from an OpenAI-compatible endpoint. No retries: a
 * failure reaches the agent loop, which reports it.
 */
export async function* openAiChat(request: ChatRequest): AsyncGenerator<ChatEvent> {
  const response = await fetch(
    `${request.model.baseUrl.replace(/\/+$/, "")}/chat/completions`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${request.model.apiKey}`,
      },
      body: JSON.stringify({
        model: request.model.model,
        messages: request.messages.map(wireMessage),
        ...(request.tools.length === 0
          ? {}
          : {
              tools: request.tools.map((tool) => ({
                type: "function",
                function: tool,
              })),
            }),
        stream: true,
      }),
      signal: request.signal,
    },
  );
  if (!response.ok)
    throw new ModelError(
      `Model request failed with HTTP ${response.status}: ${(await response.text().catch(() => "")).slice(0, 300)}`,
    );
  if (response.body === null) throw new ModelError("Model response has no body.");

  const calls = new Map<number, { id: string; name: string; arguments: string }>();
  for await (const data of readSseData(response.body)) {
    if (data === "[DONE]") break;
    yield* readChunk(data, calls);
  }
  for (const [index, call] of [...calls.entries()].sort(([a], [b]) => a - b))
    yield {
      type: "tool_call",
      call: ModelToolCall.parse({
        ...call,
        // Some providers omit ids; the log and the next request still need one.
        id: call.id === "" ? `call_${index}_${randomUUID()}` : call.id,
      }),
    };
}

interface DeltaPayload {
  choices?: {
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      tool_calls?: {
        index: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
  }[];
}

function* readChunk(
  data: string,
  calls: Map<number, { id: string; name: string; arguments: string }>,
): Generator<ChatEvent> {
  let payload: DeltaPayload;
  try {
    payload = JSON.parse(data) as DeltaPayload;
  } catch {
    throw new ModelError(
      `Model sent an unreadable stream chunk: ${data.slice(0, 200)}`,
    );
  }
  const delta = payload.choices?.[0]?.delta;
  if (delta === undefined) return;
  if (typeof delta.reasoning_content === "string" && delta.reasoning_content !== "")
    yield { type: "reasoning", text: delta.reasoning_content };
  if (typeof delta.content === "string" && delta.content !== "")
    yield { type: "text", text: delta.content };
  for (const fragment of delta.tool_calls ?? []) {
    const call = calls.get(fragment.index) ?? { id: "", name: "", arguments: "" };
    calls.set(fragment.index, {
      id: fragment.id ?? call.id,
      name: call.name || (fragment.function?.name ?? ""),
      arguments: call.arguments + (fragment.function?.arguments ?? ""),
    });
  }
}

function wireMessage(message: ChatMessage): Record<string, unknown> {
  switch (message.role) {
    case "system":
    case "user":
      return message;
    case "tool":
      return {
        role: "tool",
        tool_call_id: message.toolCallId,
        content: message.content,
      };
    case "assistant":
      return {
        role: "assistant",
        content:
          message.content === "" && message.toolCalls.length > 0
            ? null
            : message.content,
        ...(message.toolCalls.length === 0
          ? {}
          : {
              tool_calls: message.toolCalls.map((call) => ({
                id: call.id,
                type: "function",
                function: { name: call.name, arguments: call.arguments },
              })),
            }),
        ...(message.reasoning === undefined
          ? {}
          : { reasoning_content: message.reasoning }),
      };
  }
}

/** The `data:` payloads of a server-sent event stream, one per event. */
async function* readSseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer = (buffer + decoder.decode(chunk, { stream: true })).replaceAll(
      "\r\n",
      "\n",
    );
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const data = buffer
        .slice(0, boundary)
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice("data:".length).trim())
        .join("\n");
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf("\n\n");
      // `:` lines are keep-alive comments; an event without data is skipped.
      if (data !== "") yield data;
    }
  }
}
