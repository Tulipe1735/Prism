import type { LookupAddress } from "node:dns";
import type { IncomingMessage } from "node:http";
import { Buffer } from "node:buffer";
import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { TextDecoder } from "node:util";
import ipaddr from "ipaddr.js";
import { extractHtml } from "./html.ts";

const MAX_BYTES = 2_000_000;
const MAX_TEXT = 50_000;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export interface WebPage {
  url: string;
  title: string;
  text: string;
  truncated: boolean;
}

function publicAddress(address: string): boolean {
  const ip = ipaddr.process(address);
  if (ip.range() !== "unicast" || ip.toString() === "168.63.129.16") return false;
  // Only global IPv6 unicast assignments, excluding special-use ranges.
  return (
    ip.kind() === "ipv4" ||
    ((ip.toByteArray()[0]! & 0xe0) === 0x20 &&
      !ip.toNormalizedString().startsWith("3fff:"))
  );
}

type Resolve = (hostname: string) => Promise<LookupAddress[]>;
const resolveAll: Resolve = (hostname) => lookup(hostname, { all: true });
type Get = (
  url: URL,
  address: LookupAddress,
  signal: AbortSignal,
) => Promise<IncomingMessage>;

async function publicTarget(
  url: URL,
  resolve: Resolve,
  signal: AbortSignal,
): Promise<LookupAddress> {
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port
  )
    throw new Error(
      "web_fetch requires an HTTP or HTTPS URL with no credentials or custom port.",
    );
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (/^(?:localhost|.*\.(?:localhost|local|internal))\.?$/i.test(hostname))
    throw new Error("web_fetch only connects to public addresses.");
  const family = isIP(hostname);
  const addresses = family
    ? [{ address: hostname, family }]
    : await withAbort(resolve(hostname), signal);
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address)))
    throw new Error("web_fetch only connects to public addresses.");
  return addresses[0]!;
}

async function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let abort!: () => void;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

// Keep the URL hostname for TLS and Host, but connect only to the validated address.
const get: Get = (url, { address, family }, signal) =>
  new Promise((resolve, reject) => {
    const request = url.protocol === "https:" ? httpsRequest : httpRequest;
    request(
      url,
      {
        agent: false,
        family,
        signal,
        lookup: (_hostname, _options, done) => done(null, address, family),
        headers: {
          accept: "text/html,text/plain,text/markdown",
          "user-agent": "Prism",
        },
      },
      resolve,
    )
      .once("error", reject)
      .end();
  });

export async function webFetch(
  input: string,
  abortSignal: AbortSignal,
  transport: { resolve: Resolve; get: Get } = {
    resolve: resolveAll,
    get,
  },
): Promise<WebPage> {
  const signal = AbortSignal.any([abortSignal, AbortSignal.timeout(20_000)]);
  let url = new URL(input);
  for (let redirects = 0; ; redirects++) {
    signal.throwIfAborted();
    const address = await publicTarget(url, transport.resolve, signal);
    const response = await transport.get(url, address, signal);
    try {
      const { statusCode = 0, headers } = response;
      if (REDIRECTS.has(statusCode)) {
        if (!headers.location || redirects >= 5)
          throw new Error("Invalid or excessive redirects.");
        url = new URL(headers.location, url);
        continue;
      }
      if (statusCode < 200 || statusCode >= 300)
        throw new Error(`Page returned HTTP ${statusCode}.`);
      const contentType = headers["content-type"] ?? "";
      if (
        !/^(?:text\/(?:html|plain|markdown)|application\/xhtml\+xml)(?:\s*;|$)/i.test(
          contentType,
        )
      )
        throw new Error("web_fetch only reads HTML and text pages.");
      if (headers["content-encoding"] && headers["content-encoding"] !== "identity")
        throw new Error("The server returned an unsupported content encoding.");

      const chunks: Buffer[] = [];
      let size = 0;
      let truncated = false;
      for await (const chunk of response as AsyncIterable<Buffer>) {
        const remaining = MAX_BYTES - size;
        chunks.push(chunk.subarray(0, remaining));
        if (chunk.length > remaining) {
          truncated = true;
          break;
        }
        size += chunk.length;
      }
      const bytes = Buffer.concat(chunks);
      const charset = /charset\s*=\s*"?([^";\s]+)/i.exec(contentType)?.[1];
      let decoder: TextDecoder;
      try {
        decoder = new TextDecoder(charset);
      } catch {
        decoder = new TextDecoder();
      }
      const body = decoder.decode(bytes);
      const { title, text } = /html/i.test(contentType)
        ? extractHtml(body, url.href)
        : { title: "", text: body.trim() };
      return {
        url: url.href,
        title: title.slice(0, 512),
        text: text.slice(0, MAX_TEXT),
        truncated: truncated || text.length > MAX_TEXT,
      };
    } finally {
      response.destroy();
    }
  }
}

/** Fetch adapter for MCP and its OAuth discovery. Check and pin every request. */
export async function publicFetch(
  input: string | URL,
  init: RequestInit = {},
): Promise<Response> {
  const url = new URL(input);
  if (url.protocol !== "https:") throw new Error("Remote MCP requires HTTPS.");
  const signal = AbortSignal.any([
    AbortSignal.timeout(30_000),
    ...(init.signal ? [init.signal] : []),
  ]);
  const { address, family } = await publicTarget(url, resolveAll, signal);
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((value, name) => {
    headers[name] = value;
  });
  const body =
    init.body == null
      ? undefined
      : Buffer.from(await new Response(init.body).arrayBuffer());
  const res = await new Promise<IncomingMessage>((resolve, reject) => {
    httpsRequest(
      url,
      {
        method: init.method,
        agent: false,
        family,
        signal,
        headers,
        lookup: (_hostname, _options, done) => done(null, address, family),
      },
      resolve,
    )
      .once("error", reject)
      .end(body);
  });
  const status = res.statusCode ?? 502;
  const resultHeaders = new Headers();
  for (const [name, value] of Object.entries(res.headers)) {
    if (Array.isArray(value)) value.forEach((item) => resultHeaders.append(name, item));
    else if (value !== undefined) resultHeaders.set(name, value);
  }
  if (REDIRECTS.has(status) && init.redirect !== "manual") {
    res.destroy();
    throw new Error("Remote MCP redirected the request. Use the final HTTPS endpoint.");
  }
  if ([204, 205, 304].includes(status) || init.method?.toUpperCase() === "HEAD") {
    res.destroy();
    return new Response(null, { status, headers: resultHeaders });
  }
  const bounded = async function* (): AsyncGenerator<Buffer> {
    let size = 0;
    try {
      for await (const chunk of res as AsyncIterable<Buffer>) {
        size += chunk.length;
        if (size > 5_000_000) throw new Error("Remote MCP response is too large.");
        yield chunk;
      }
    } finally {
      res.destroy();
    }
  };
  return new Response(
    Readable.toWeb(Readable.from(bounded())) as ReadableStream<Uint8Array>,
    {
      status,
      headers: resultHeaders,
    },
  );
}
