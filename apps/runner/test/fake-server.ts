import type { IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { RunnerFrame, type ServerFrame } from "@prism/protocol";
import { type WebSocket, WebSocketServer } from "ws";

/** Items in arrival order; `next()` waits for one. */
export class Queue<T> {
  private items: T[] = [];
  private waiting: ((item: T) => void)[] = [];

  push(item: T): void {
    const waiter = this.waiting.shift();
    if (waiter) waiter(item);
    else this.items.push(item);
  }

  next(): Promise<T> {
    if (this.items.length > 0) return Promise.resolve(this.items.shift()!);
    return new Promise((resolve) => this.waiting.push(resolve));
  }
}

/** One Runner connection, as the Server sees it. */
export interface RunnerSocket {
  headers: IncomingHttpHeaders;
  /** Every frame the Runner sent, validated against the protocol. */
  frames: Queue<RunnerFrame>;
  /** Resolves with the close code. */
  closed: Promise<number>;
  send: (frame: ServerFrame) => void;
  ws: WebSocket;
}

export interface FakeServerOptions {
  /** Refuse the WebSocket upgrade with this HTTP status. */
  rejectUpgrade?: number;
  autoPong?: boolean;
  /** Answers JSON POSTs such as /runner/device; undefined means 404. */
  http?: (path: string, body: unknown) => unknown;
}

export interface FakeServer {
  url: string;
  connections: Queue<RunnerSocket>;
  close: () => Promise<void>;
}

export async function startFakeServer(
  options: FakeServerOptions = {},
): Promise<FakeServer> {
  const connections = new Queue<RunnerSocket>();
  const wss = new WebSocketServer({
    noServer: true,
    autoPong: options.autoPong ?? true,
  });
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    const reply = options.http?.(request.url ?? "", JSON.parse(body || "null"));
    if (reply === undefined) response.writeHead(404).end();
    else
      response
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify(reply));
  });
  server.on("upgrade", (request, socket, head) => {
    if (request.url !== "/runner/connect") return socket.destroy();
    if (options.rejectUpgrade !== undefined) {
      socket.end(
        `HTTP/1.1 ${options.rejectUpgrade} Refused\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`,
      );
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      const frames = new Queue<RunnerFrame>();
      ws.on("message", (data) =>
        frames.push(RunnerFrame.parse(JSON.parse(String(data)))),
      );
      connections.push({
        headers: request.headers,
        frames,
        closed: new Promise((resolve) => ws.on("close", resolve)),
        send: (frame) => ws.send(JSON.stringify(frame)),
        ws,
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    connections,
    close: async () => {
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** Frames up to and including the call's result. */
export async function framesUntilResult(socket: RunnerSocket): Promise<RunnerFrame[]> {
  const frames: RunnerFrame[] = [];
  for (;;) {
    const frame = await socket.frames.next();
    frames.push(frame);
    if (frame.type === "result") return frames;
  }
}
