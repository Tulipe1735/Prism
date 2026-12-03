import type { IncomingMessage } from "node:http";
import { Buffer } from "node:buffer";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { webFetch } from "../src/web/fetch.ts";

const PUBLIC = { address: "93.184.216.34", family: 4 };

function page(
  statusCode: number,
  headers: IncomingMessage["headers"],
  text = "",
): IncomingMessage {
  return Object.assign(Readable.from([Buffer.from(text)]), {
    statusCode,
    headers,
  }) as unknown as IncomingMessage;
}

describe("web_fetch", () => {
  it.each([
    "http://127.9.8.7",
    "http://10.0.0.1",
    "http://172.31.0.1",
    "http://192.168.3.2",
    "http://169.254.169.254",
    "http://168.63.129.16",
    "http://[::1]",
    "http://[::ffff:127.0.0.1]",
    "http://[fc00::1]",
    "http://[fe80::1]",
    "http://[fec0::1]",
    "http://localhost",
  ])("blocks %s before connecting", async (url) => {
    const transport = { resolve: vi.fn(), get: vi.fn() };
    await expect(
      webFetch(url, new AbortController().signal, transport),
    ).rejects.toThrow("public addresses");
    expect(transport.get).not.toHaveBeenCalled();
  });

  it("rejects mixed public and private DNS answers", async () => {
    const transport = {
      resolve: vi
        .fn()
        .mockResolvedValue([PUBLIC, { address: "192.168.0.1", family: 4 }]),
      get: vi.fn(),
    };
    await expect(
      webFetch("https://example.org", new AbortController().signal, transport),
    ).rejects.toThrow("public addresses");
    expect(transport.get).not.toHaveBeenCalled();
  });

  it("validates every redirect before opening a socket", async () => {
    const transport = {
      resolve: vi.fn().mockResolvedValue([PUBLIC]),
      get: vi
        .fn()
        .mockResolvedValue(page(302, { location: "http://169.254.169.254/" })),
    };
    await expect(
      webFetch("https://example.org", new AbortController().signal, transport),
    ).rejects.toThrow("public addresses");
    expect(transport.get).toHaveBeenCalledTimes(1);
  });

  it("pins DNS to the address it validated and extracts readable HTML", async () => {
    const transport = {
      resolve: vi.fn().mockResolvedValue([PUBLIC]),
      get: vi
        .fn()
        .mockResolvedValue(
          page(
            200,
            { "content-type": "text/html" },
            "<title>Prism &amp; tools</title><body><h1>Example</h1><script>ignored()</script></body>",
          ),
        ),
    };
    const result = await webFetch(
      "https://example.org",
      new AbortController().signal,
      transport,
    );
    expect(transport.get).toHaveBeenCalledWith(
      new URL("https://example.org"),
      PUBLIC,
      expect.any(AbortSignal),
    );
    expect(result).toMatchObject({
      title: "Prism & tools",
      text: "Example",
      truncated: false,
    });
  });

  it("reports a truncated response", async () => {
    const transport = {
      resolve: vi.fn().mockResolvedValue([PUBLIC]),
      get: vi
        .fn()
        .mockResolvedValue(
          page(200, { "content-type": "text/plain" }, "a".repeat(2_000_010)),
        ),
    };
    const result = await webFetch(
      "https://example.org",
      new AbortController().signal,
      transport,
    );
    expect(result.truncated).toBe(true);
    expect(result.text).toHaveLength(50_000);
  });

  it("cancels while DNS resolution is pending", async () => {
    const controller = new AbortController();
    const transport = {
      resolve: vi.fn(() => new Promise<never>(() => {})),
      get: vi.fn(),
    };
    const result = webFetch("https://example.org", controller.signal, transport);
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(transport.get).not.toHaveBeenCalled();
  });
});
