// local-pin.js — a b3nd node that lives in this browser.
//
// No build step and no b3nd package. One import: the search contract
// (/search/core.js), used only when the node is mounted to answer searches.
// It keeps outputs in localStorage and answers the same four functions as a
// node reached over HTTP (./pin.js):
//
//   receive(outputs)          -> Promise<{accepted, error?}[]>   (this node's agreement: a null payload takes a URI back)
//   read(locators)            -> Promise<[locator, payload][]>
//   observe(locators, signal) -> AsyncIterable<string[]>
//   status()                  -> Promise<{status, ...}>
//
// Its answers mirror what a reference node gave when it was probed over
// the HTTP binding (an in-memory bytes store, December 2026):
//
//   receive  one {accepted: true} per output, in order. Payloads are
//            bytes; a zero-length payload is stored as empty bytes.
//   read     one [locator, payload] per locator, in order. A hit is the
//            bytes, a miss is null.
//            <prefix>?fn=find&format=uris  every uri that starts with the
//                                          prefix, at any depth
//            <dir>?fn=ls&format=uris       direct children of <dir>/ only
//            Listings come back in the order the uris were first written.
//   observe  yields one [uri] per output received that matches a pattern.
//            A pattern is compared one path segment at a time: "*" is any
//            one segment, a final "**" is one or more segments.
//   status   {status, schema, fns, resources}
//
// What it does not serve, it refuses out loud instead of answering
// differently: listings without format=uris, any other read parameter,
// any other fn, and wildcards other than a final "/*" (ls) or "/**" (find).
//
// Search is one of those parameters unless the node is mounted with
// `search`. A store keeps payloads it does not read, so it cannot say what a
// record's text is; whoever mounts the node says so, as index declarations:
//
//   localPin({ namespace, search: { declarations, decoders, unnamed } })
//
// Then read also takes <template or listing>?search=<words>, answered by
// reading every record under the locator's literal prefix (a scan; nothing
// more is stored), and status() says so under details.search. The contract
// is /search/core.js, a port of b3nd-save's search module, which is on a
// branch and not released. Search answers come in code-point order of uri.

import { isSearch, searchNode } from "../../search/core.js";

const SERVES = {
  schema: ["entity:bytes"],
  fns: ["read", "ls", "find"],
  resources: { read: ["**"], observe: ["**"], receive: ["**"] },
};

// ── bytes <-> base64 (localStorage holds strings) ───────────────────

function toBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function fromBase64(text) {
  const bin = atob(text);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// ── observe patterns ────────────────────────────────────────────────

/** "*" is any one segment; a final "**" is one or more segments. */
export function matches(pattern, uri) {
  const want = pattern.split("/");
  const have = uri.split("/");
  for (let i = 0; i < want.length; i++) {
    if (want[i] === "**" && i === want.length - 1) return have.length > i;
    if (i >= have.length) return false;
    if (want[i] !== "*" && want[i] !== have[i]) return false;
  }
  return want.length === have.length;
}

// One set of listeners per storage area, so every node object over the
// same storage in this page hears the same writes. Each listener is told
// the storage key that was written.
const hubs = new WeakMap();

function hubFor(area) {
  if (hubs.has(area)) return hubs.get(area);
  const listeners = new Set();
  hubs.set(area, listeners);
  // Another tab on the same origin wrote here: the storage event is the
  // only word of it this tab gets.
  globalThis.addEventListener?.("storage", (event) => {
    if (event.storageArea !== area || !event.key || event.newValue === null) return;
    for (const hear of listeners) hear(event.key);
  });
  return listeners;
}

// ── the node ────────────────────────────────────────────────────────

export function localPin(options = {}) {
  const namespace = options.namespace ?? "b3nd-node";
  const recordKey = `${namespace}:`; // + uri -> "<seq> <base64>"
  const seqKey = `${namespace}#seq`; // first-write counter, for listing order

  // Reached lazily: a browser that blocks storage throws on access.
  const storage = () => options.storage ?? globalThis.localStorage;

  /** Every stored uri, in the order each was first written. */
  const uris = () => {
    const area = storage();
    const rows = [];
    for (let i = 0; i < area.length; i++) {
      const key = area.key(i);
      if (!key.startsWith(recordKey)) continue;
      rows.push([key.slice(recordKey.length), parseInt(area.getItem(key), 10)]);
    }
    rows.sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
    return rows.map(([uri]) => uri);
  };

  /** Every stored output under a literal prefix, as [uri, bytes]. */
  const rowsUnder = (scope) => {
    const area = storage();
    const rows = [];
    for (let i = 0; i < area.length; i++) {
      const key = area.key(i);
      if (!key.startsWith(recordKey + scope)) continue;
      const stored = area.getItem(key);
      rows.push([key.slice(recordKey.length), fromBase64(stored.slice(stored.indexOf(" ") + 1))]);
    }
    return rows;
  };

  // The search side, when the node is mounted with one. A search that names
  // no index and is passed on meets the store, which refuses it.
  const search = options.search ? searchNode({ behind: null, ...options.search, records: rowsUnder }) : null;

  const answer = (locator) => {
    if (search !== null && isSearch(locator)) return search.slot(locator);
    const q = locator.indexOf("?");
    let path = q < 0 ? locator : locator.slice(0, q);
    const params = new URLSearchParams(q < 0 ? "" : locator.slice(q + 1));
    for (const name of params.keys()) {
      if (name !== "fn" && name !== "format") {
        throw new Error(`read failed: local node: unsupported parameter '${name}'`);
      }
    }
    const wild = path.includes("*");
    if (wild && !params.has("fn")) {
      throw new Error("read failed: local node: a locator with wildcards needs ?fn=");
    }
    const fn = params.get("fn") ?? (path.endsWith("/") ? "ls" : "read");

    if (fn === "read") {
      if (wild) throw new Error("read failed: local node: ?fn=read rejects wildcards");
      const stored = storage().getItem(recordKey + path);
      return stored === null ? null : fromBase64(stored.slice(stored.indexOf(" ") + 1));
    }
    if (fn !== "ls" && fn !== "find") {
      throw new Error(`read failed: local node: unsupported fn '${fn}'`);
    }
    if (params.get("format") !== "uris") {
      throw new Error(
        `read failed: local node: ?fn=${fn} is served with format=uris only; read each uri for its bytes`,
      );
    }
    // The spelled-out forms: <dir>/*?fn=ls and <prefix>/**?fn=find.
    const tail = fn === "ls" ? "/*" : "/**";
    if (path.endsWith(tail)) path = path.slice(0, 1 - tail.length);
    if (path.includes("*")) {
      throw new Error(`read failed: local node: ?fn=${fn} takes a plain prefix or a final "${tail}"`);
    }
    if (fn === "find") return uris().filter((uri) => uri.startsWith(path) && uri !== path);
    const dir = path.endsWith("/") ? path : `${path}/`;
    return uris().filter((uri) => {
      const rest = uri.startsWith(dir) ? uri.slice(dir.length) : "";
      return rest !== "" && !rest.includes("/");
    });
  };

  // A node says what it serves. One that answers searches says that too.
  const serves = search === null ? SERVES : { ...SERVES, details: search.details() };

  return {
    url: `localstorage:${namespace}`,

    async status() {
      try {
        if (typeof storage().length !== "number") throw new Error("no storage");
        return { status: "healthy", ...serves };
      } catch (e) {
        return { status: "unhealthy", ...serves, message: String(e?.message ?? e) };
      }
    },

    async receive(outputs) {
      for (const [uri, payload] of outputs) {
        if (typeof uri !== "string" || uri === "") {
          throw new TypeError("Output URI must be a non-empty string");
        }
        if (payload !== null && !(payload instanceof Uint8Array)) {
          throw new TypeError("Payload must be bytes, or null to take the URI back");
        }
      }
      return outputs.map(([uri, payload]) => {
        try {
          const area = storage();
          const key = recordKey + uri;
          // This node's agreement with its callers: a null payload takes the
          // URI back. In process that can be said; over HTTP it cannot.
          if (payload === null) {
            area.removeItem(key);
            for (const hear of hubFor(area)) hear(key);
            return { accepted: true };
          }
          // A rewrite keeps the place the uri took when it was first written.
          let seq = parseInt(area.getItem(key) ?? "", 10);
          if (!Number.isFinite(seq)) {
            seq = (parseInt(area.getItem(seqKey) ?? "", 10) || 0) + 1;
            area.setItem(seqKey, String(seq));
          }
          area.setItem(key, `${seq} ${toBase64(payload)}`);
          for (const hear of hubFor(area)) hear(key);
          return { accepted: true };
        } catch (e) {
          // Storage full or blocked: this output was not stored.
          return { accepted: false, error: String(e?.message ?? e) };
        }
      });
    },

    async read(locators) {
      return locators.map((locator) => [locator, answer(locator)]);
    },

    async *observe(locators, signal) {
      if (locators.length === 0 || signal?.aborted) return;
      const frames = [];
      let wake = null;
      const hear = (key) => {
        if (!key.startsWith(recordKey)) return;
        const uri = key.slice(recordKey.length);
        if (!locators.some((pattern) => matches(pattern, uri))) return;
        frames.push([uri]);
        wake?.();
      };
      const stop = () => wake?.();
      const listeners = hubFor(storage());
      listeners.add(hear);
      signal?.addEventListener("abort", stop);
      try {
        while (!signal?.aborted) {
          if (frames.length > 0) {
            yield frames.shift();
            continue;
          }
          await new Promise((resolve) => (wake = resolve));
          wake = null;
        }
      } finally {
        listeners.delete(hear);
        signal?.removeEventListener("abort", stop);
      }
    },
  };
}
