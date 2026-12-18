/**
 * /api/v1/* — a b3nd node in one file.
 * ------------------------------------
 * A second, independent implementation of the b3nd HTTP binding, written
 * from the protocol document and nothing else. It imports no b3nd package.
 * It exists so the demo has a node a visitor can reach with no setup, and
 * so "anyone can implement a node" is a thing you can run, not a claim.
 *
 *   GET  /api/v1/status
 *   POST /api/v1/receive?u=<url-list>   body: bytes-list(4) of payloads
 *   POST /api/v1/read?u=<url-list>      response: outputs-frame
 *   POST /api/v1/observe                501 — this node does not observe
 *
 * Storage is one KV namespace bound as DEMO_NODE: key = the URI, value =
 * one marker byte followed by the payload (KV refuses empty values).
 *
 * It is a demo node and it says so in status():
 *   - it only accepts URIs under the prefixes in ACCEPTS;
 *   - payloads are capped, batches are capped;
 *   - everything expires a day after it was written.
 * The binding is declared for preview deployments only (wrangler.toml), so
 * a production deployment answers `unhealthy` until someone decides
 * otherwise.
 *
 * Check it with the runner in b3nd-move:
 *   deno run --allow-net conformance/run.ts https://<this deployment>
 */

const ACCEPTS = ["mutable://open/b3nd-demo/", "mutable://open/b3nd-conformance/"];
const MAX_PAYLOAD_BYTES = 16 * 1024;
const MAX_BATCH = 64;
const MAX_URI_BYTES = 480; // KV keys cap at 512 bytes
const MAX_LISTED = 1000;
const TTL_SECONDS = 24 * 60 * 60;
const STORED = 1; // marker byte in front of every stored payload

const te = new TextEncoder();
const td = new TextDecoder("utf-8", { fatal: true });

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

class WireError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function onRequest({ request, env, params }) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }
  const op = Array.isArray(params.path) ? params.path.join("/") : String(params.path ?? "");
  const methods = { status: "GET", receive: "POST", read: "POST", observe: "POST" };
  try {
    if (!(op in methods)) throw new WireError(404, "Not Found");
    if (request.method !== methods[op]) {
      return text("Method Not Allowed", 405, { Allow: methods[op] });
    }
    if (op === "status") return status(env);
    if (op === "observe") throw new WireError(501, "This node does not serve observe");
    if (!env.DEMO_NODE) throw new WireError(503, "This deployment has no store bound");
    const u = new URL(request.url).searchParams.get("u");
    if (!u) throw new WireError(400, "Missing ?u= URL list");
    const strings = decodeUrlList(u);
    return op === "receive"
      ? await receive(env.DEMO_NODE, strings, request)
      : await read(env.DEMO_NODE, strings);
  } catch (e) {
    if (e instanceof WireError) return text(e.message, e.status);
    return text(e instanceof Error ? e.message : String(e), 500);
  }
}

// ── the four operations ─────────────────────────────────────────────

function status(env) {
  const ok = Boolean(env.DEMO_NODE);
  const patterns = ACCEPTS.map((p) => `${p}**`);
  const body = {
    status: ok ? "healthy" : "unhealthy",
    ...(ok ? {} : { message: "This deployment has no store bound" }),
    schema: ["kv:bytes"],
    fns: ["read", "ls", "find", "count"],
    resources: { read: patterns, receive: patterns },
    // Proposed in protocol draft 0, section 8.1: a node names what it speaks.
    wire: { binding: "b3nd-http/draft-0", codec: "outputs-frame" },
    details: {
      implementation: "b3nd.org demo node, written from the protocol document",
      limits: {
        payloadBytes: MAX_PAYLOAD_BYTES,
        batch: MAX_BATCH,
        expiresAfterSeconds: TTL_SECONDS,
      },
    },
  };
  return json(body, ok ? 200 : 503);
}

async function receive(kv, uris, request) {
  const payloads = decodeBytesList(new Uint8Array(await request.arrayBuffer()), 4);
  if (payloads.length !== uris.length) {
    throw new WireError(
      400,
      `Payload count (${payloads.length}) does not match URI count (${uris.length})`,
    );
  }
  if (uris.length > MAX_BATCH) {
    throw new WireError(400, `Batch exceeds ${MAX_BATCH} outputs`);
  }
  const results = await Promise.all(uris.map(async (uri, i) => {
    const refusal = refuse(uri, payloads[i]);
    if (refusal) return { accepted: false, error: refusal };
    const value = new Uint8Array(payloads[i].length + 1);
    value[0] = STORED;
    value.set(payloads[i], 1);
    await kv.put(uri, value, { expirationTtl: TTL_SECONDS });
    return { accepted: true };
  }));
  return json(results, 200);
}

function refuse(uri, payload) {
  if (!ACCEPTS.some((p) => uri.startsWith(p) && uri.length > p.length)) {
    return `This node only accepts URIs under ${ACCEPTS.join(" or ")}`;
  }
  if (/[*?#]/.test(uri)) return "A URI cannot contain *, ? or #";
  if (te.encode(uri).length > MAX_URI_BYTES) {
    return `URI exceeds ${MAX_URI_BYTES} bytes`;
  }
  if (payload.length > MAX_PAYLOAD_BYTES) {
    return `Payload exceeds ${MAX_PAYLOAD_BYTES} bytes on this node`;
  }
  return null;
}

async function read(kv, locators) {
  const slots = await Promise.all(locators.map(async (locator) => {
    const q = locator.indexOf("?");
    const uri = q < 0 ? locator : locator.slice(0, q);
    const params = new URLSearchParams(q < 0 ? "" : locator.slice(q + 1));
    const fn = params.get("fn");
    if (/[*]/.test(uri)) {
      throw new WireError(
        400,
        fn
          ? "This node lists by prefix only; drop the wildcard"
          : "A locator with wildcards must name its function with ?fn=",
      );
    }
    if (!fn || fn === "read") {
      const stored = await kv.get(uri, { type: "arrayBuffer" });
      return [locator, stored === null ? null : new Uint8Array(stored).subarray(1)];
    }
    if (fn !== "ls" && fn !== "find" && fn !== "count") {
      throw new WireError(400, `Unknown read function: ${fn}`);
    }
    const uris = await list(kv, uri.replace(/\/+$/, "") + "/", fn === "ls");
    if (fn === "count") return [locator, uris.length];
    if (params.get("format") !== "uris") {
      throw new WireError(400, "This node lists with format=uris only");
    }
    return [locator, uris];
  }));
  return new Response(encodeOutputsFrame(slots), {
    status: 200,
    headers: { ...CORS, "Content-Type": "application/octet-stream" },
  });
}

async function list(kv, prefix, directOnly) {
  const uris = [];
  let cursor;
  do {
    const page = await kv.list({ prefix, cursor });
    for (const { name } of page.keys) {
      if (directOnly && name.slice(prefix.length).includes("/")) continue;
      uris.push(name);
      if (uris.length >= MAX_LISTED) return uris;
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return uris;
}

// ── framing, as the binding document defines it ─────────────────────

function decodeBytesList(buf, lenSize) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const slots = [];
  let off = 0;
  while (off < buf.length) {
    if (off + lenSize > buf.length) throw new WireError(400, "Truncated slot length prefix");
    const len = lenSize === 2 ? view.getUint16(off, false) : view.getUint32(off, false);
    off += lenSize;
    if (off + len > buf.length) throw new WireError(400, "Truncated slot body");
    slots.push(buf.subarray(off, off + len));
    off += len;
    if (slots.length > 1024) throw new WireError(400, "List exceeds 1024 slots");
  }
  return slots;
}

function decodeUrlList(param) {
  let bytes;
  try {
    const std = param.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(std + "=".repeat((4 - (std.length % 4)) % 4));
    bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    throw new WireError(400, "Malformed url-list base64");
  }
  const slots = decodeBytesList(bytes, 2);
  if (slots.length === 0) throw new WireError(400, "URL list is empty");
  return slots.map((slot) => {
    if (slot.length === 0) throw new WireError(400, "Empty URL in list");
    try {
      return td.decode(slot);
    } catch {
      throw new WireError(400, "Invalid UTF-8 in URL");
    }
  });
}

function encodeOutputsFrame(outputs) {
  const parts = outputs.map(([uri, payload]) => {
    const u = te.encode(uri);
    const isBytes = payload instanceof Uint8Array;
    // flag 1: raw bytes. flag 0: JSON, where zero length means null.
    const p = isBytes
      ? payload
      : payload === null
      ? new Uint8Array(0)
      : te.encode(JSON.stringify(payload));
    return { flag: isBytes ? 1 : 0, u, p };
  });
  const total = parts.reduce((n, { u, p }) => n + 1 + 2 + u.length + 4 + p.length, 0);
  const buf = new Uint8Array(total);
  const view = new DataView(buf.buffer);
  let off = 0;
  for (const { flag, u, p } of parts) {
    buf[off] = flag;
    view.setUint16(off + 1, u.length, false);
    buf.set(u, off + 3);
    view.setUint32(off + 3 + u.length, p.length, false);
    buf.set(p, off + 7 + u.length);
    off += 7 + u.length + p.length;
  }
  return buf;
}

// ── responses ───────────────────────────────────────────────────────

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function text(message, status, extra = {}) {
  return new Response(message, {
    status,
    headers: { ...CORS, ...extra, "Content-Type": "text/plain;charset=UTF-8" },
  });
}
