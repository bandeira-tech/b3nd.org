// core.js: what every /learn page shares. No build step, no dependencies
// beyond the small client files in ./lib/.
//
//   loadManifest()        the nodes and the rungs (manifest.json)
//   probe(node)           connect to a node and ask its status()
//   compat(rung, probed)  can this rung run on this node, and if not, why
//   tap(pin, hear)        the same node, with every call reported
//   spaceId()             the visitor's space: a random id only they hold
//
// Which node a page talks to is the rig's business: see rig.js.

import { fromBytes, httpPin, serves, toBytes } from "./lib/pin.js";
import { localPin } from "./lib/local-pin.js";

export { fromBytes, serves, toBytes };

export const $ = (id) => document.getElementById(id);

/** A DOM element. `text` sets textContent; other keys are attributes. */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(child));
  }
  return node;
}

/** Children for the native append and replaceChildren, which print null. */
export const kids = (...nodes) => nodes.flat().filter((n) => n !== null && n !== undefined && n !== false);

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The theme chip. Same contract as the rest of the site. */
export function wireTheme(button) {
  button?.addEventListener("click", () => {
    const root = document.documentElement;
    const dark = root.dataset.theme
      ? root.dataset.theme === "dark"
      : !matchMedia("(prefers-color-scheme: light)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    try {
      localStorage.setItem("b3nd-theme", root.dataset.theme);
    } catch { /* storage blocked: the choice lasts for this page */ }
  });
}

export async function loadManifest() {
  const res = await fetch("/learn/manifest.json", { cache: "no-cache" });
  if (!res.ok) throw new Error(`manifest.json answered ${res.status}`);
  return await res.json();
}

const store = (area) => {
  try {
    return globalThis[area];
  } catch {
    return null;
  }
};

// ── addresses ───────────────────────────────────────────────────────

/**
 * Where a rung lives: one page for each. The rig decides which node it
 * runs on; `node` asks the page to open connected to one of the nodes in
 * the manifest, for a link meant to land on the same node.
 */
export const lessonHref = (rung, node) => `/learn/run/?rung=${rung}${node ? `&node=${node}` : ""}`;
/** The same as a full URL, for links meant to be handed to someone else. */
export const lessonUrl = (rung, node) => `${location.origin}${lessonHref(rung, node)}`;
/** The rung this page was asked for. */
export const lessonFromLocation = () => ({ rung: new URLSearchParams(location.search).get("rung") });

// ── the visitor's space ─────────────────────────────────────────────

const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join("");

const SHARED = /space=([a-z0-9]{6,16})/;
/** True when the address opened someone else's space (`#space=<id>`). */
export const spaceIsShared = () => SHARED.test(location.hash);

/**
 * The space this visitor writes in. `#space=<id>` opens someone else's
 * (that is all sharing an address means here); otherwise one is made on
 * first use and kept in this browser. `scope` keeps a separate id for a
 * node outside the manifest, so an address the visitor typed never learns
 * the id of the space they keep on the other nodes.
 */
export function spaceId(scope = "") {
  const fromHash = location.hash.match(SHARED);
  if (fromHash) return fromHash[1];
  const key = `b3nd-learn.space${scope ? `.${scope}` : ""}`;
  const local = store("localStorage");
  let id = local?.getItem(key);
  if (!id || !/^[a-z0-9]{8}$/.test(id)) {
    id = newId();
    try {
      local?.setItem(key, id);
    } catch { /* storage blocked: the id lasts for this page */ }
  }
  return id;
}
export const freshId = newId;
export const baseOf = (space, scheme = "mutable") => `${scheme}://open/learn/${space}`;

// ── nodes ───────────────────────────────────────────────────────────

// A request to a node that never answers should not hang the page.
const patientFetch = (input, init = {}) =>
  fetch(input, init.signal || !AbortSignal.timeout ? init : { ...init, signal: AbortSignal.timeout(8000) });

export const pinAt = (address) => httpPin(address, { fetch: patientFetch });

/**
 * The node in this page, mounted as the manifest says. If its entry carries
 * `search`, the page hands it those index declarations: a store cannot say
 * what its records' text is, so whoever mounts the node does.
 */
export const homePin = (node) =>
  localPin({ namespace: "b3nd-learn", search: node?.search ? { ...node.search, decoders: {} } : undefined });

/**
 * Connect to a node and ask what it is. Answers
 * { node, pin, address, status, health, ms } where health is one of
 * healthy, unhealthy, unreachable, none (no address in the manifest yet).
 */
export async function probe(node) {
  if (node.transport === "in-process") {
    const pin = homePin(node);
    const started = performance.now();
    const status = await pin.status();
    return {
      node,
      pin,
      address: null,
      status,
      health: status.status === "healthy" ? "healthy" : "unhealthy",
      ms: Math.round(performance.now() - started),
    };
  }
  const addresses = node.addresses ?? [];
  if (addresses.length === 0) return { node, pin: null, address: null, status: null, health: "none", ms: null };
  let last = { node, pin: null, address: addresses[0], status: null, health: "unreachable", ms: null };
  for (const address of addresses) {
    const pin = pinAt(address);
    const started = performance.now();
    try {
      const status = await pin.status();
      const ms = Math.round(performance.now() - started);
      const health = status?.status === "healthy" ? "healthy" : "unhealthy";
      last = { node, pin, address, status, health, ms };
      if (health === "healthy") return last;
    } catch { /* nothing answered as a node at this address; try the next */ }
  }
  return last;
}

export const HEALTH_WORDS = {
  healthy: "answering",
  unhealthy: "answering, not healthy",
  unreachable: "not answering",
  none: "not deployed yet",
};

/**
 * Does the node offer what a scheme means? Storing under mutable:// asks
 * only that the node accept the address. Every other scheme is a behaviour
 * (write-once, priced, …), and accepting the address is not the same as
 * enforcing it: a plain store takes immutable:// and lets you rewrite it.
 * So a behaviour counts only when the node declares it in its status.
 */
export function offers(status, scheme) {
  const accepted = serves(status?.resources?.receive ?? [], `${scheme}://open/learn/x/y`);
  if (scheme === "mutable") return accepted;
  const declared = status?.details?.profile?.behaviours ?? [];
  return accepted && declared.some((b) => b.scheme === scheme);
}

/**
 * Does the node answer `?search=`? A node that does says so in its status,
 * as a line under details.search; a plain store says nothing and refuses
 * the parameter.
 */
export const answersSearch = (status) => typeof status?.details?.search === "string";

/**
 * Can this rung run on this node? Decided from the rung's needs in the
 * manifest and the node's own status(), never from a table kept by hand.
 */
export function compat(rung, probed) {
  const { node, status, health } = probed;
  if (health === "none") return { ok: false, why: "this node is not deployed yet", need: "a node that is deployed" };
  if (health !== "healthy") return { ok: false, why: "this node is not answering", need: "a node that answers" };
  const needs = rung.needs ?? {};
  if (needs.network && node.transport === "in-process") {
    return { ok: false, why: "it lives in this browser only", need: "a node on the network" };
  }
  for (const scheme of needs.schemes ?? []) {
    if (!offers(status, scheme)) {
      return { ok: false, why: `it does not offer ${scheme}://`, need: `a node that offers ${scheme}://` };
    }
  }
  for (const fn of needs.fns ?? []) {
    if (!(status.fns ?? []).includes(fn)) {
      return { ok: false, why: `it does not offer fn=${fn}`, need: `a node that offers fn=${fn}` };
    }
  }
  if (needs.search && !answersSearch(status)) {
    return { ok: false, why: "it does not offer ?search=", need: "a node that offers ?search=" };
  }
  return { ok: true, why: "", need: "" };
}

// ── the wire, made visible ──────────────────────────────────────────

const sumReceive = (results) => {
  const accepted = results.filter((r) => r?.accepted).length;
  if (accepted === results.length) return accepted === 1 ? "accepted" : `${accepted} accepted`;
  const why = results.find((r) => !r?.accepted)?.error;
  return `${results.length - accepted} of ${results.length} refused${why ? `: ${why}` : ""}`;
};
const sumRead = (results) => {
  const parts = [];
  let payloads = 0, bytes = 0, misses = 0;
  for (const [, payload] of results) {
    if (payload instanceof Uint8Array) {
      payloads++;
      bytes += payload.length;
    } else if (Array.isArray(payload)) {
      // A paged answer ends in its cursor slot: [locator, { next }].
      const slot = payload[payload.length - 1];
      const paged = Array.isArray(slot) && slot[1] !== null && typeof slot[1] === "object" && "next" in slot[1];
      parts.push(plural(payload.length - (paged ? 1 : 0), "uri") + (paged ? (slot[1].next ? ", more after" : ", the last page") : ""));
    } else if (typeof payload?.refused?.code === "string") parts.push(`refused: ${payload.refused.code}`);
    else if (payload === null || payload === undefined) misses++;
    else parts.push(typeof payload === "number" ? `the number ${payload}` : "a value");
  }
  if (payloads) parts.push(`${plural(payloads, "payload")}, ${plural(bytes, "byte")}`);
  if (misses) parts.push(plural(misses, "miss", "misses"));
  return parts.join(", ") || "nothing";
};

/** The same node, with every receive and read reported to `hear`. */
export function tap(pin, label, hear) {
  const told = async (verb, targets, work, sum, isOk = () => true) => {
    const started = performance.now();
    const call = { node: label, verb, targets, ms: null, ok: true, summary: "…" };
    hear(call, "start");
    try {
      const results = await work();
      Object.assign(call, {
        ms: Math.round(performance.now() - started),
        ok: isOk(results),
        summary: sum(results),
      });
      hear(call, "done");
      return results;
    } catch (error) {
      Object.assign(call, {
        ms: Math.round(performance.now() - started),
        ok: false,
        summary: `error: ${error?.message ?? error}`,
      });
      hear(call, "done");
      throw error;
    }
  };
  return {
    url: pin.url,
    status: () => pin.status(),
    receive: (outputs) =>
      told("receive", outputs.map(([uri]) => uri), () => pin.receive(outputs), sumReceive, (r) =>
        r.every((x) => x?.accepted)),
    read: (locators) => told("read", locators, () => pin.read(locators), sumRead),
    observe: (locators, signal) => pin.observe(locators, signal),
  };
}

// ── small things the rungs share ────────────────────────────────────

export const stamp = () => Date.now().toString(36);
export const today = (offsetDays = 0) =>
  new Date(Date.now() - offsetDays * 86400000).toISOString().slice(0, 10);
export const hex = (bytes) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
export const sameBytes = (a, b) =>
  a instanceof Uint8Array && b instanceof Uint8Array && a.length === b.length && a.every((x, i) => x === b[i]);
export async function shortHash(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return hex(digest).slice(0, 8);
}
