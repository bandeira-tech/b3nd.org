/**
 * /api/v1/* — a b3nd node in one file.
 * ------------------------------------
 * A second, independent implementation of the b3nd HTTP binding, written
 * from the protocol document and nothing else. It imports no b3nd package.
 * It exists so the demo has a node a visitor can reach with no setup, and
 * so "anyone can implement a node" is a thing you can run, not a claim.
 *
 *   GET  /api/v1/status
 *   POST /api/v1/receive?u=<url-list>   body: bytes-list(4) of payloads, or an
 *                                       outputs-frame when a payload is null
 *                                       (a delete)
 *   POST /api/v1/read?u=<url-list>      response: outputs-frame
 *   POST /api/v1/observe                501 — this node does not observe
 *
 * Storage is one D1 (SQLite) table bound as DEMO_DB: uri, payload, expires.
 * It started on a key-value store and moved: that store's listings lag
 * its writes by up to a minute, so a note could be written, read back,
 * and still be missing from the listing a move depends on.
 *
 * It is a demo node and it says so in status():
 *   - it only accepts URIs under the prefixes in ACCEPTS;
 *   - payloads are capped, batches are capped;
 *   - everything expires a day after it was written;
 *   - a listing must sit inside one space, never at the shared root.
 * It has no authentication: whoever knows a space's address can read and
 * change what is in it. The random id in that address is all that keeps
 * two visitors apart.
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
const MAX_ROWS = 5000; // the whole node; writes are refused past it
const MAX_LOCATORS = 64; // per read: each one is a query
// A receive body can hold MAX_BATCH payloads, their URIs (frame form) and
// their length prefixes. Anything larger is refused before it is read.
const MAX_BODY_BYTES = MAX_BATCH * (MAX_PAYLOAD_BYTES + MAX_URI_BYTES + 16);
const TTL_SECONDS = 24 * 60 * 60;

const OUTPUTS_FRAME_TYPE = "application/vnd.b3nd.outputs-frame";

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
    if (!Object.hasOwn(methods, op)) throw new WireError(404, "Not Found");
    if (request.method !== methods[op]) {
      return text("Method Not Allowed", 405, { Allow: methods[op] });
    }
    if (op === "status") return status(env);
    if (op === "observe") throw new WireError(501, "This node does not serve observe");
    if (!env.DEMO_DB) throw new WireError(503, "This deployment has no store bound");
    const u = new URL(request.url).searchParams.get("u");
    if (!u) throw new WireError(400, "Missing ?u= URL list");
    const strings = decodeUrlList(u);
    const limit = op === "receive" ? MAX_BATCH : MAX_LOCATORS;
    if (strings.length > limit) {
      throw new WireError(400, `At most ${limit} per ${op} on this node`);
    }
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > MAX_BODY_BYTES) {
      throw new WireError(413, `Body exceeds ${MAX_BODY_BYTES} bytes`);
    }
    const db = await ready(env.DEMO_DB);
    return op === "receive"
      ? await receive(db, strings, request)
      : await read(db, strings);
  } catch (e) {
    if (e instanceof WireError) return text(e.message, e.status);
    // Never hand a stranger the store's own error text.
    console.error("demo node:", e);
    return text("Internal error", 500);
  }
}

// ── the four operations ─────────────────────────────────────────────

function status(env) {
  const ok = Boolean(env.DEMO_DB);
  const patterns = ACCEPTS.map((p) => `${p}**`);
  const body = {
    status: ok ? "healthy" : "unhealthy",
    ...(ok ? {} : { message: "This deployment has no store bound" }),
    schema: ["sqlite:bytes"],
    fns: ["read", "ls", "find", "count"],
    resources: { read: patterns, receive: patterns },
    // Proposed in protocol draft 0, section 8.1: a node names what it speaks.
    wire: { binding: "b3nd-http/draft-0", codec: "outputs-frame" },
    details: {
      implementation: "b3nd.org demo node, written from the protocol document",
      limits: {
        payloadBytes: MAX_PAYLOAD_BYTES,
        batch: MAX_BATCH,
        locatorsPerRead: MAX_LOCATORS,
        expiresAfterSeconds: TTL_SECONDS,
      },
    },
  };
  return json(body, ok ? 200 : 503);
}

async function receive(db, uris, request) {
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > MAX_BODY_BYTES) {
    throw new WireError(413, `Body exceeds ${MAX_BODY_BYTES} bytes`);
  }
  // Two body forms. The bytes-list carries bytes only. The frame carries a
  // flag per slot, so a slot can be null: a delete.
  const framed = (request.headers.get("content-type") ?? "").split(";")[0]
    .trim().toLowerCase() === OUTPUTS_FRAME_TYPE;
  const payloads = framed ? decodeFramedPayloads(body, uris) : decodeBytesList(body, 4);
  if (payloads.length !== uris.length) {
    throw new WireError(
      400,
      `Payload count (${payloads.length}) does not match URI count (${uris.length})`,
    );
  }
  if (uris.length > MAX_BATCH) {
    throw new WireError(400, `Batch exceeds ${MAX_BATCH} outputs`);
  }
  const now = Math.floor(Date.now() / 1000);
  const results = uris.map((uri, i) => {
    const refusal = refuse(uri, payloads[i]);
    return refusal ? { accepted: false, error: refusal } : { accepted: true };
  });
  if (!results.some((r) => r.accepted)) return json(results, 200);

  // Expired rows go first, on their own: inside the transaction below, a
  // full database would roll the purge back together with the writes.
  await db.prepare("DELETE FROM outputs WHERE expires <= ?1").bind(now).run();

  // The size cap lives inside the write itself, so two requests racing at
  // the limit cannot both get in: a new uri is stored only while the table
  // is under the cap; a uri that is already there may always be rewritten.
  const put = db.prepare(
    "INSERT INTO outputs (uri, payload, expires) SELECT ?1, ?2, ?3 " +
      "WHERE (SELECT COUNT(*) FROM outputs) < ?4 " +
      "OR EXISTS (SELECT 1 FROM outputs WHERE uri = ?1) " +
      "ON CONFLICT(uri) DO UPDATE SET payload = excluded.payload, expires = excluded.expires",
  );
  const drop = db.prepare("DELETE FROM outputs WHERE uri = ?1");
  const slots = [];
  const statements = [];
  uris.forEach((uri, i) => {
    if (!results[i].accepted) return;
    slots.push(i);
    statements.push(
      payloads[i] === null
        ? drop.bind(uri)
        // A copy: the slot is a view into the request body.
        : put.bind(uri, payloads[i].slice().buffer, now + TTL_SECONDS, MAX_ROWS),
    );
  });
  // One transaction, in order. Each statement says how many rows it
  // changed, so `accepted: true` below means stored (or, for a delete,
  // gone), and a put the cap turned away says so.
  const done = await db.batch(statements);
  slots.forEach((i, k) => {
    if (payloads[i] !== null && done[k]?.meta?.changes === 0) {
      results[i] = { accepted: false, error: "This demo node is full; try again later" };
    }
  });
  return json(results, 200);
}

function refuse(uri, payload) {
  if (!ACCEPTS.some((p) => uri.startsWith(p) && uri.length > p.length)) {
    return `This node only accepts URIs under ${ACCEPTS.join(" or ")}`;
  }
  if (/[*?#]/.test(uri)) return "A URI cannot contain *, ? or #";
  if (uri.endsWith("/")) return "A URI cannot end with /";
  if (payload === null) return null; // a delete
  if (te.encode(uri).length > MAX_URI_BYTES) {
    return `URI exceeds ${MAX_URI_BYTES} bytes`;
  }
  if (payload.length > MAX_PAYLOAD_BYTES) {
    return `Payload exceeds ${MAX_PAYLOAD_BYTES} bytes on this node`;
  }
  return null;
}

async function read(db, locators) {
  const now = Math.floor(Date.now() / 1000);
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
      const row = await db
        .prepare("SELECT payload FROM outputs WHERE uri = ?1 AND expires > ?2")
        .bind(uri, now)
        .first();
      return [locator, row ? bytesOf(row.payload) : null];
    }
    if (fn !== "ls" && fn !== "find" && fn !== "count") {
      throw new WireError(400, `Unknown read function: ${fn}`);
    }
    const prefix = uri.replace(/\/+$/, "") + "/";
    // A listing must sit inside one space: an accepted prefix plus at
    // least one more segment. Listing the shared root would hand anyone
    // every space on the node, and the random id in a space's address is
    // the only thing that keeps two visitors apart.
    if (!ACCEPTS.some((p) => prefix.startsWith(p) && prefix.length > p.length)) {
      throw new WireError(400, "List inside a space, for example " + ACCEPTS[0] + "<your id>/");
    }
    // `count`, like `ls`, is about direct children, as on the b3nd stores.
    if (fn === "count") return [locator, await count(db, prefix, now)];
    const uris = await list(db, prefix, fn === "ls", now);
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

// Everything that starts with the prefix is a byte range: the prefix ends in
// "/" and "0" is the next byte after it. "Direct child" is decided in SQL,
// before the limit, so a deep subtree cannot push direct children out.
const DIRECT = " AND instr(substr(uri, length(?1) + 1), '/') = 0";

async function list(db, prefix, directOnly, now) {
  const { results } = await db
    .prepare(
      "SELECT uri FROM outputs WHERE uri >= ?1 AND uri < ?2 AND expires > ?3" +
        (directOnly ? DIRECT : "") + " ORDER BY uri LIMIT ?4",
    )
    .bind(prefix, prefix.slice(0, -1) + "0", now, MAX_LISTED)
    .all();
  return results.map((row) => row.uri);
}

async function count(db, prefix, now) {
  const row = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM outputs WHERE uri >= ?1 AND uri < ?2 AND expires > ?3" + DIRECT,
    )
    .bind(prefix, prefix.slice(0, -1) + "0", now)
    .first();
  return row.n;
}

/** D1 hands a BLOB back as an ArrayBuffer or as an array of numbers. */
function bytesOf(blob) {
  return blob instanceof ArrayBuffer ? new Uint8Array(blob) : Uint8Array.from(blob);
}

let schema;
/** Create the table once per isolate. Cheap, and it makes a fresh database work. */
function ready(db) {
  schema ??= db
    .batch([
      db.prepare(
        "CREATE TABLE IF NOT EXISTS outputs " +
          "(uri TEXT PRIMARY KEY, payload BLOB NOT NULL, expires INTEGER NOT NULL)",
      ),
      // The purge on every write looks rows up by expiry.
      db.prepare("CREATE INDEX IF NOT EXISTS outputs_expires ON outputs (expires)"),
    ])
    .catch((e) => {
      schema = undefined;
      throw e;
    });
  return schema.then(() => db);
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

/**
 * A receive body in frame form: slot = flag, uri, payload. Bytes stay
 * bytes; a zero-length JSON slot is null. This node stores bytes only, so
 * any other JSON payload is a wire error. The frame's URIs must equal ?u=.
 */
function decodeFramedPayloads(buf, uris) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const payloads = [];
  let off = 0;
  while (off < buf.length) {
    if (off + 3 > buf.length) throw new WireError(400, "Truncated slot");
    const flag = buf[off];
    const uriLen = view.getUint16(off + 1, false);
    if (off + 7 + uriLen > buf.length) throw new WireError(400, "Truncated slot");
    let uri;
    try {
      uri = td.decode(buf.subarray(off + 3, off + 3 + uriLen));
    } catch {
      throw new WireError(400, "Invalid UTF-8 in URI");
    }
    const len = view.getUint32(off + 3 + uriLen, false);
    const start = off + 7 + uriLen;
    if (start + len > buf.length) throw new WireError(400, "Truncated payload");
    if (uri !== uris[payloads.length]) {
      throw new WireError(400, "The frame's URIs do not match the ?u= list");
    }
    if (flag === 1) payloads.push(buf.subarray(start, start + len));
    else if (flag === 0 && (len === 0 || isNullText(buf, start, len))) payloads.push(null);
    else throw new WireError(400, "This node stores bytes: a payload is bytes or null");
    off = start + len;
  }
  return payloads;
}

/** The JSON text `null`: how current b3nd encoders write "no payload". */
function isNullText(buf, start, len) {
  return len === 4 && buf[start] === 0x6e && buf[start + 1] === 0x75 &&
    buf[start + 2] === 0x6c && buf[start + 3] === 0x6c;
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
