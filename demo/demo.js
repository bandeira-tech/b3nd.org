// demo.js — one notes app, two nodes, one move.
//
// Read it in this order:
//
//   1. the app    notesApp()  knows a node only as receive, read, observe
//   2. the move   move()      find, read, receive, read back, compare
//   3. the wire   tap()       wraps a node so every call it gets is listed
//   4. the page   node cards, status polling, rendering
//
// Neither node is special here. Both are plain objects with the same
// four functions, and the app is handed one or the other.

import { fromBytes, httpPin, toBytes } from "./pin.js";
import { localPin } from "./local-pin.js";
import { matcher, plan } from "./template.js";

const DEFAULT_ADDRESS = "http://127.0.0.1:9942";
const BATCH = 16; // uris per call; a read carries its locators in the URL

const chunks = (list, size) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sameBytes = (a, b) => a.length === b.length && a.every((byte, i) => byte === b[i]);
const newId = (length) =>
  Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36])
    .join("");

const $ = (id) => document.getElementById(id);

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name === "text") node.textContent = value;
    else node.setAttribute(name, value);
  }
  node.append(...children);
  return node;
}

// What this page remembers between visits. None of it is the notes.
const prefs = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch { /* storage blocked: the choice lasts for this visit only */ }
  },
};

// Your space: a random id made here, and the prefix every note sits under.
let spaceId = prefs.get("b3nd-demo.space") ?? "";
if (!/^[a-z0-9]{8,32}$/.test(spaceId)) {
  spaceId = newId(12);
  prefs.set("b3nd-demo.space", spaceId);
}
const SPACE = `mutable://open/b3nd-demo/${spaceId}/`;

// ── 1. the app ──────────────────────────────────────────────────────
//
// A note is one output: [<space>notes/<id>, bytes of {text, created, updated}].
// The app lists the notes, reads them, and observes for changes. When it
// stores a note it does not touch its own list: the node says the uri
// changed, the app reads it, and that is what you see.

function notesApp(node, space, onChange) {
  const dir = `${space}notes/`;
  const notes = new Map(); // uri -> note
  const gone = new AbortController();
  let stopped = false;
  let state = "loading"; // loading | live | down
  let reason = "";
  let line = Promise.resolve(); // reads are applied one at a time, in order
  let watching = true; // false on a node whose status() lists no observe

  const publish = () => {
    if (stopped) return;
    const list = [...notes].map(([uri, note]) => ({ uri, id: uri.slice(dir.length), ...note }));
    list.sort((a, b) => b.created - a.created || (a.uri < b.uri ? 1 : -1));
    onChange({ state, reason, watching, notes: list });
  };

  const pull = (uris) =>
    (line = line.then(async () => {
      for (const group of chunks(uris, BATCH)) {
        for (const [uri, payload] of await node.read(group)) {
          if (payload instanceof Uint8Array) notes.set(uri, decodeNote(payload));
          else notes.delete(uri);
        }
      }
      publish();
    }));

  const watch = async () => {
    for await (const uris of node.observe([`${dir}*`], gone.signal)) await pull(uris);
  };

  const run = async () => {
    // A node says what it serves. One that does not serve observe still
    // runs the app: the list is then re-read after each of its own writes.
    const serves = await node.status();
    watching = (serves?.resources?.observe?.length ?? 0) > 0;
    const stream = watching ? watch() : Promise.resolve(); // listen first, so nothing lands unseen
    stream.catch(() => {}); // its failure is reported below, once
    const [[, uris]] = await node.read([`${dir}?fn=ls&format=uris`]);
    await pull(Array.isArray(uris) ? uris : []);
    state = "live";
    publish();
    await stream;
    if (watching && !gone.signal.aborted) throw new Error("the observe stream ended");
  };

  run().catch((error) => {
    if (stopped) return;
    gone.abort();
    state = "down";
    reason = error?.message ?? String(error);
    publish();
  });

  return {
    stop() {
      stopped = true;
      gone.abort();
    },
    /** Store a new note (no id) or a new text for an existing one. */
    async save(id, text) {
      const uri = `${dir}${id ?? Date.now().toString(36) + newId(4)}`;
      const now = Date.now();
      const note = { text, created: notes.get(uri)?.created || now, updated: now };
      const [result] = await node.receive([[uri, toBytes(note)]]);
      if (!result?.accepted) throw new Error(result?.error || "the node refused the output");
      if (!watching) await pull([uri]);
    },
  };
}

function decodeNote(payload) {
  const size = payload.length;
  try {
    const value = fromBytes(payload);
    if (value && typeof value.text === "string") {
      return { text: value.text, created: Number(value.created) || 0, updated: Number(value.updated) || 0, size };
    }
  } catch { /* bytes that are not JSON */ }
  return { text: null, created: 0, updated: 0, size };
}

// ── 2. the move ─────────────────────────────────────────────────────
//
// Copy every output under a prefix from one node to another, then prove
// it: read each one back from the destination and compare the bytes.
// It asks for uris only and reads each one, never a listing with
// payloads inside it. There is no delete in here, because the protocol
// has none: what happens to the old copy is settled after the move, by
// whatever the old node and this page agreed (see retractionFor).

async function move(from, to, prefix, report) {
  const [[, found]] = await from.read([`${prefix}?fn=find&format=uris`]);
  const rows = (Array.isArray(found) ? found : []).map((uri) => ({ uri, size: null, state: "waiting", detail: "" }));
  const fail = (row, detail) => Object.assign(row, { state: "failed", detail });
  report(rows);

  for (const group of chunks(rows, BATCH)) {
    const held = await from.read(group.map((row) => row.uri));
    const sent = [];
    group.forEach((row, i) => {
      const payload = held[i]?.[1];
      if (!(payload instanceof Uint8Array)) return fail(row, "not found on the source");
      row.bytes = payload;
      row.size = payload.length;
      sent.push(row);
    });

    const answers = sent.length ? await to.receive(sent.map((row) => [row.uri, row.bytes])) : [];
    const landed = [];
    sent.forEach((row, i) => {
      if (answers[i]?.accepted) landed.push(row);
      else fail(row, `refused: ${answers[i]?.error || "no reason given"}`);
    });

    const back = landed.length ? await to.read(landed.map((row) => row.uri)) : [];
    landed.forEach((row, i) => {
      const [uri, payload] = back[i] ?? [];
      if (uri !== row.uri || !(payload instanceof Uint8Array)) fail(row, "missing on the destination");
      else if (!sameBytes(payload, row.bytes)) fail(row, "the bytes read back differ");
      else row.state = "verified";
    });
    report(rows);
  }
  return rows;
}

// ── 3. the wire ─────────────────────────────────────────────────────

/** A uri or locator, with the part every one of them shares set back. */
function uriEl(locator) {
  if (!locator.startsWith(SPACE)) return el("span", { class: "uri", text: locator });
  return el("span", { class: "uri" }, el("span", { class: "uri-space", text: SPACE }), locator.slice(SPACE.length));
}

const wire = {
  list: $("calls"),
  calls: 0,

  append(row) {
    const list = this.list;
    const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
    list.append(row);
    while (list.children.length > 400) list.firstElementChild.remove();
    if (atEnd) list.scrollTop = list.scrollHeight;
  },

  /** List one call now; the returned function fills in how it ended. */
  call(tag, verb, targets, kind = "call") {
    const result = el("span", { class: "call-result" });
    const row = el(
      "li",
      { class: `call is-${kind}`, "data-state": "pending" },
      el(
        "div",
        { class: "call-head" },
        el("span", { class: "call-n", text: kind === "call" ? String(++this.calls) : "" }),
        el("span", { class: `call-node is-${tag}`, text: tag }),
        el("span", { class: "call-verb", text: verb }),
        result,
      ),
      el("div", { class: "call-args" }, ...targets.map(uriEl)),
    );
    this.append(row);
    $("wire-count").textContent = plural(this.calls, "call");
    return (text, ok = true) => {
      result.textContent = text;
      row.dataset.state = ok ? "ok" : "fail";
    };
  },

  mark(text) {
    this.append(el("li", { class: "mark", text }));
  },

  clear() {
    this.list.replaceChildren();
    this.calls = 0;
    $("wire-count").textContent = plural(0, "call");
  },
};

function sumReceive(results) {
  const accepted = results.filter((r) => r?.accepted).length;
  if (accepted === results.length) return results.length === 1 ? "accepted" : `${accepted} accepted`;
  const why = results.find((r) => !r?.accepted)?.error;
  return `${results.length - accepted} of ${results.length} refused${why ? `: ${why}` : ""}`;
}

function sumRead(results) {
  const parts = [];
  let payloads = 0, bytes = 0, misses = 0;
  for (const [, payload] of results) {
    if (payload instanceof Uint8Array) {
      payloads++;
      bytes += payload.length;
    } else if (Array.isArray(payload)) parts.push(plural(payload.length, "uri"));
    else if (payload === null) misses++;
    else parts.push("a value");
  }
  if (payloads) parts.push(`${plural(payloads, "payload")}, ${plural(bytes, "byte")}`);
  if (misses) parts.push(plural(misses, "miss", "misses"));
  return parts.join(", ") || "nothing";
}

/** The same node, with every receive, read and observe listed. */
function tap(pin, tag, afterReceive) {
  const listed = async (verb, targets, work, sum, isOk = () => true) => {
    const done = wire.call(tag, verb, targets);
    try {
      const results = await work();
      done(sum(results), isOk(results));
      return results;
    } catch (error) {
      done(`error: ${error?.message ?? error}`, false);
      throw error;
    }
  };
  return {
    status: () => pin.status(),
    receive: (outputs) =>
      listed(
        "receive",
        outputs.map(([uri]) => uri),
        () => pin.receive(outputs),
        sumReceive,
        (results) => results.every((r) => r?.accepted),
      ).finally(afterReceive),
    read: (locators) => listed("read", locators, () => pin.read(locators), sumRead),
    async *observe(locators, signal) {
      const done = wire.call(tag, "observe", locators);
      done("listening");
      try {
        for await (const uris of pin.observe(locators, signal)) {
          wire.call(tag, "observe", uris, "frame")("changed");
          yield uris;
        }
        done(signal?.aborted ? "closed" : "ended");
      } catch (error) {
        done(`error: ${error?.message ?? error}`, false);
        throw error;
      }
    },
  };
}

// ── 4. the page ─────────────────────────────────────────────────────

const nodes = {
  local: { key: "local", name: "this browser", tag: "browser" },
  http: { key: "http", name: "a node over HTTP", tag: "http" },
};
const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const otherOf = (key) => (key === "local" ? nodes.http : nodes.local);

let selected = prefs.get("b3nd-demo.selected") === "http" ? "http" : "local";
let app = null;
let appState = "loading";
let appReason = "";
let appWatching = true;
let moving = false;
let notice = ""; // the last thing that went wrong in the notes panel

/** Put a node object behind a card. */
function mount(node, pin) {
  clearTimeout(node.timer);
  node.pin = pin; // asked directly by the card: status and a count
  node.tapped = tap(pin, node.tag, () => soon(node)); // what the app and the move get
  node.health = "checking";
  node.serves = null;
  node.count = null;
  node.wait = 0;
}

// A request to a node that never answers should not hang the page.
// observe passes its own signal and is left alone.
const patientFetch = (input, init = {}) =>
  fetch(input, init.signal || !AbortSignal.timeout ? init : { ...init, signal: AbortSignal.timeout(8000) });

function cleanAddress(text) {
  try {
    const url = new URL(text.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.href.replace(/\/+$/, "") : null;
  } catch {
    return null;
  }
}

// ── status ──

async function check(node) {
  const pin = node.pin;
  let health = "unreachable", serves = null, count = null;
  try {
    serves = await pin.status();
    health = serves?.status === "healthy" ? "healthy" : "unhealthy";
  } catch { /* nothing answered as a node */ }
  if (health === "healthy") {
    try {
      const [[, uris]] = await pin.read([`${SPACE}?fn=find&format=uris`]);
      if (Array.isArray(uris)) count = uris.length;
    } catch { /* the count is a nicety; the status stands without it */ }
  }
  if (pin !== node.pin) return; // the address changed while this was out
  Object.assign(node, { health, serves, count });
  renderNode(node);
  renderMove();
  // The app gave up on this node earlier and it is back: start again.
  if (node.key === selected && appState === "down" && health === "healthy") attach(selected);
}

function schedule(node, now = false) {
  clearTimeout(node.timer);
  node.timer = setTimeout(async () => {
    // A tab nobody is looking at stops asking, unless it was just told to.
    if (now || !document.hidden) await check(node);
    // Ask a healthy node often; ask a silent one less and less.
    node.wait = node.health === "healthy" ? 4000 : Math.min(Math.max(node.wait, 2000) * 2, 20000);
    schedule(node);
  }, now ? 0 : node.wait || 4000);
}
const hurry = (node) => ((node.wait = 0), schedule(node, true));
const soon = (node) => {
  clearTimeout(node.soon);
  node.soon = setTimeout(() => check(node), 150);
};

// What a status() answer says the node serves, in the order it is shown.
const SERVES = [
  ["schema", (s) => s.schema],
  ["fns", (s) => s.fns],
  ["receive", (s) => s.resources?.receive],
  ["read", (s) => s.resources?.read],
  ["observe", (s) => s.resources?.observe],
];

function renderNode(node) {
  const card = $(`node-${node.key}`);
  const isSelected = node.key === selected;
  // Polling calls this every few seconds; leave the card alone when nothing changed.
  const showing = JSON.stringify([node.health, node.serves, node.count, node.badAddress, isSelected, moving]);
  if (node.showing === showing) return;
  node.showing = showing;
  const wasHealth = card.dataset.health;
  card.dataset.health = node.health;
  card.classList.toggle("is-selected", isSelected);
  $(`health-${node.key}`).textContent = node.health;

  const rows = [];
  if (node.serves && node.health !== "unreachable") {
    for (const [name, pick] of SERVES) {
      const value = pick(node.serves);
      rows.push(el("dt", { text: name }), el("dd", { text: Array.isArray(value) ? value.join(", ") : "not stated" }));
    }
    if (node.count !== null) rows.push(el("dt", { text: "yours here" }), el("dd", { text: plural(node.count, "output") }));
  }
  $(`serves-${node.key}`).replaceChildren(...rows);

  let why = "";
  if (node.key === "http") {
    if (node.badAddress) why = "That is not an http or https address.";
    else if (node.health === "unreachable") {
      why = "Nothing answers as a node at this address. Start one with the two commands below, or point this at a node you already run.";
    } else if (node.health === "unhealthy") why = "A node answers here and says it is not healthy.";
    if (wasHealth !== node.health && node.health !== "checking") $("start").open = node.health !== "healthy";
  } else if (node.health !== "healthy" && node.health !== "checking") {
    why = "This browser is not letting the page use localStorage, so there is no node here.";
  }
  $(`why-${node.key}`).textContent = why;

  const pick = $(`pick-${node.key}`);
  const radio = pick.querySelector("input");
  radio.checked = isSelected;
  radio.disabled = !isSelected && (moving || node.health !== "healthy");
  pick.classList.toggle("is-off", radio.disabled);
  pick.querySelector("span").textContent = isSelected ? "The app runs here" : "Run the app here";
}

// ── the notes panel ──

const noteRows = new Map(); // uri -> { li, text, where, facts, edit, note, form }

function clockTime(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function makeNoteRow(note) {
  const text = el("p", { class: "note-text" });
  const where = el("code");
  const facts = el("span");
  const edit = el("button", { class: "link", type: "button", text: "Edit" });
  const li = el("li", { class: "note" }, text, el("div", { class: "note-meta" }, where, facts, edit));
  const row = { li, text, where, facts, edit, note, form: null };
  edit.addEventListener("click", () => openEditor(row));
  noteRows.set(note.uri, row);
  return row;
}

function openEditor(row) {
  if (row.form) return;
  const area = el("textarea", { rows: "3", maxlength: "2000", "aria-label": "Note text" });
  area.value = row.note.text ?? "";
  const save = el("button", { class: "btn primary small", type: "submit", text: "Save" });
  const cancel = el("button", { class: "btn quiet small", type: "button", text: "Cancel" });
  const form = el("form", { class: "note-edit" }, area, el("div", { class: "note-edit-row" }, save, cancel));
  const close = () => {
    form.remove();
    row.form = null;
    row.li.classList.remove("is-editing");
    row.edit.focus();
  };
  cancel.addEventListener("click", close);
  area.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) form.requestSubmit();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const value = area.value.trim();
    if (!value) return;
    save.disabled = true;
    try {
      await app.save(row.note.id, value);
      setNotice("");
      close();
    } catch (error) {
      save.disabled = false;
      setNotice(`The note was not stored: ${error?.message ?? error}`);
    }
  });
  row.form = form;
  row.li.classList.add("is-editing");
  row.text.after(form);
  area.focus();
}

function renderNotes(view) {
  appState = view.state;
  appReason = view.reason;
  appWatching = view.watching;
  const list = $("note-list");
  const alive = new Set(view.notes.map((note) => note.uri));
  for (const [uri, row] of noteRows) {
    if (alive.has(uri)) continue;
    row.li.remove();
    noteRows.delete(uri);
  }
  view.notes.forEach((note, i) => {
    const row = noteRows.get(note.uri) ?? makeNoteRow(note);
    row.note = note;
    const isNote = note.text !== null;
    row.li.classList.toggle("is-opaque", !isNote);
    row.text.textContent = isNote ? note.text : "This output is not a note this app can show.";
    row.where.textContent = `notes/${note.id}`;
    const when = !isNote ? "" : note.updated > note.created ? `, edited ${clockTime(note.updated)}` : `, added ${clockTime(note.created)}`;
    row.facts.textContent = `${plural(note.size, "byte")}${when}`;
    row.edit.hidden = !isNote;
    if (list.children[i] !== row.li) list.insertBefore(row.li, list.children[i] ?? null);
  });
  renderNotesStatus();
}

function setNotice(text) {
  notice = text;
  renderNotesStatus();
}

function renderNotesStatus() {
  const node = nodes[selected];
  const status = $("notes-status");
  let text = "", bad = false;
  if (appState === "down") {
    text = `${node.name} is not answering (${appReason}). ` +
      (selected === "http" ? "Start it again, or run the app on this browser." : "Run the app on a node over HTTP instead.");
    bad = true;
  } else if (notice) {
    text = notice;
    bad = true;
  } else if (appState === "loading") text = `Reading from ${node.name}.`;
  else if (!appWatching) text = `${node.name} does not serve observe, so this list is read again after each of your own writes.`;
  else if (noteRows.size === 0) text = `No notes on ${node.name} yet. Each note you add is stored there as one output.`;
  status.textContent = text.charAt(0).toUpperCase() + text.slice(1);
  status.dataset.tone = bad ? "bad" : "plain";
  $("notes-on").textContent = node.name;
  $("add-text").disabled = appState !== "live";
  $("add-btn").disabled = appState !== "live";
}

/** Run the app on a node. This is the whole of "switching". */
function attach(key) {
  selected = key;
  prefs.set("b3nd-demo.selected", key);
  app?.stop();
  for (const row of noteRows.values()) row.li.remove();
  noteRows.clear();
  appState = "loading";
  appReason = "";
  appWatching = true;
  notice = "";
  wire.mark(`notes app on ${nodes[key].name}`);
  app = notesApp(nodes[key].tapped, SPACE, renderNotes);
  $("nodes").dataset.selected = key;
  renderNotesStatus();
  renderNode(nodes.local);
  renderNode(nodes.http);
  renderMove();
}

// ── the move panel ──

function renderMove() {
  const from = nodes[selected];
  const to = otherOf(selected);
  let why = "";
  if (moving) why = "Moving.";
  else if (from.health !== "healthy") why = `${from.name} is not answering, so there is nothing to read from.`;
  else if (to.health !== "healthy") {
    why = to.key === "http"
      ? "No node answers at that address yet, so there is nowhere to move to. Start one with the two commands above."
      : `${to.name} is not answering, so there is nowhere to move to.`;
  }
  $("move-btn").textContent = `Move notes to ${to.name}`;
  $("move-btn").disabled = why !== "";
  $("move-note").textContent = why.charAt(0).toUpperCase() + why.slice(1);
  renderNode(to); // its "run the app here" waits while a move is in flight
}

function renderMoveResult(summary, rows, bad = false) {
  const kids = [];
  if (summary) kids.push(el("p", { class: "move-sum", "data-tone": bad ? "bad" : "plain", text: summary }));
  if (rows.length > 0) {
    kids.push(el(
      "ul",
      { class: "moved", "aria-label": "Result for each output" },
      ...rows.map((row) =>
        el(
          "li",
          { "data-state": row.state },
          el("span", { class: "moved-uri", text: row.uri.slice(SPACE.length) }),
          el("span", { class: "moved-size", text: row.size === null ? "" : plural(row.size, "byte") }),
          el("span", {
            class: "moved-what",
            text: row.state === "verified" ? "copied, read back, bytes equal" : row.detail || "waiting",
          }),
        )
      ),
    ));
  }
  $("move-result").replaceChildren(...kids);
}

// There is no delete in b3nd: a sender cannot make a node forget, or check
// that it has. What two parties can do is agree on an output that means
// "stop serving this", and each node has its own. The browser node lives
// in this page's process, where a payload can be null, and takes that. A
// node over HTTP says in its status() what it takes; this page knows the
// one spelling this site's node uses (the same URI under another scheme).
// A node that names none keeps serving its copy.
function retractionFor(node) {
  if (node.key === "local") return (uri) => [uri, null];
  const scheme = node.serves?.details?.retract?.scheme;
  if (typeof scheme !== "string" || !/^[a-z][a-z0-9+.-]*$/.test(scheme)) return null;
  const moved = new TextEncoder().encode("moved");
  return (uri) => [uri.replace(/^[^:]+:/, `${scheme}:`), moved];
}

async function runMove() {
  if (moving) return;
  const from = nodes[selected];
  const to = otherOf(selected);
  moving = true;
  renderMove();
  wire.mark(`move from ${from.name} to ${to.name}`);
  let rows = [];
  let summary = "";
  let bad = false;
  try {
    await move(from.tapped, to.tapped, SPACE, (progress) => renderMoveResult("", rows = progress));
    const failed = rows.filter((row) => row.state !== "verified").length;
    if (rows.length === 0) {
      summary = `There is nothing under your prefix on ${from.name}, so nothing was copied. Add a note first.`;
    } else if (failed === 0) {
      attach(to.key);
      // A move ends by asking the old node to stop serving its copy, in
      // the words that node and this page agreed on. All this page can
      // then see is whether a read of each one misses.
      const retract = retractionFor(from);
      let retracted = 0;
      try {
        for (const group of retract ? chunks(rows, BATCH) : []) {
          // Only what the old node still holds exactly as it was copied.
          // An output that changed since was never copied, and stays.
          const now = await from.tapped.read(group.map((row) => row.uri));
          const same = group.filter((row, i) =>
            now[i]?.[1] instanceof Uint8Array && sameBytes(now[i][1], row.bytes)
          );
          if (same.length === 0) continue;
          const answers = await from.tapped.receive(same.map((row) => retract(row.uri)));
          const left = await from.tapped.read(same.map((row) => row.uri));
          same.forEach((_, i) => {
            if (answers[i]?.accepted && left[i]?.[1] === null) retracted++;
          });
        }
      } catch {
        // refused on the wire: the old node still serves its copy
      }
      const after = !retract
        ? `${cap(from.name)} names no way to take outputs back, so it still serves its copy.`
        : retracted === rows.length
        ? `${cap(from.name)} was then asked to stop serving its copy, and now answers a miss for each.`
        : retracted === 0
        ? `${cap(from.name)} was asked to stop serving its copy and still serves it.`
        : `${cap(from.name)} stopped serving ${retracted} of ${rows.length}; it still serves the rest.`;
      summary = `${plural(rows.length, "output")} copied to ${to.name}, read back from there, and equal byte for byte. ` +
        `The app now runs on ${to.name}. ${after}`;
    } else {
      summary = `${failed} of ${plural(rows.length, "output")} did not verify on ${to.name}, so the app stays on ${from.name}, which still serves every one.`;
      bad = true;
    }
  } catch (error) {
    summary = `The move stopped: ${error?.message ?? error}. The app stays on ${from.name}, which still serves its copy.`;
    bad = true;
    for (const row of rows) {
      if (row.state === "waiting") Object.assign(row, { state: "failed", detail: "not verified: the move stopped first" });
    }
  }
  moving = false;
  renderMoveResult(summary, rows, bad);
  renderMove();
  soon(from);
  soon(to);
}

// ── wiring the controls ──

$("space").textContent = SPACE;

$("add").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("add-text");
  const text = input.value.trim();
  if (!text || appState !== "live") return;
  $("add-btn").disabled = true;
  try {
    await app.save(null, text);
    input.value = "";
    setNotice("");
  } catch (error) {
    setNotice(`The note was not stored: ${error?.message ?? error}`);
  }
  renderNotesStatus();
  input.focus();
});

for (const radio of document.querySelectorAll('input[name="node"]')) {
  radio.addEventListener("change", () => {
    if (radio.checked && radio.value !== selected && !moving) return attach(radio.value);
    renderNode(nodes.local);
    renderNode(nodes.http);
  });
}

$("move-btn").addEventListener("click", runMove);

// ── asking with a template ──
//
// An experiment. The locator is your space followed by what you typed,
// with any {variable} left as it is. The node answers the URIs that
// match; the same template, run here, says what each variable held.
$("ask-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const locator = SPACE + $("ask-template").value.trim();
  const say = (text, tone = "plain") =>
    $("ask-result").replaceChildren(el("p", { class: "move-sum", "data-tone": tone, text }));
  let match;
  try {
    match = matcher(plan(locator));
  } catch (error) {
    return say(error?.message ?? String(error), "bad");
  }
  try {
    const [[, uris]] = await nodes.http.tapped.read([locator]);
    if (!Array.isArray(uris)) return say("The node did not answer a list.", "bad");
    const rows = uris.map((uri) =>
      el(
        "li",
        { "data-state": "verified" },
        el("span", { class: "moved-uri", text: uri.slice(SPACE.length) }),
        el("span", { class: "moved-what", text: JSON.stringify(match(uri) ?? {}) }),
      )
    );
    $("ask-result").replaceChildren(
      el("p", {
        class: "move-sum",
        text: uris.length === 0
          ? `Nothing on ${nodes.http.name} matches. Move your notes there first.`
          : `${plural(uris.length, "output")} on ${nodes.http.name} match.`,
      }),
      el("ul", { class: "moved", "aria-label": "Outputs that match" }, ...rows),
    );
  } catch (error) {
    say(`${cap(nodes.http.name)} did not take the template: ${error?.message ?? error}`, "bad");
  }
});
$("wire-clear").addEventListener("click", () => wire.clear());

function useAddress(text) {
  const address = cleanAddress(text);
  nodes.http.badAddress = address === null;
  if (address === null) return renderNode(nodes.http);
  if (address !== nodes.http.pin.url) {
    prefs.set("b3nd-demo.address", address);
    mount(nodes.http, httpPin(address, { fetch: patientFetch }));
    renderNode(nodes.http);
    renderMove();
    if (selected === "http") attach("http");
  }
  hurry(nodes.http);
}
$("address").addEventListener("submit", (event) => {
  event.preventDefault();
  useAddress($("http-url").value);
});
$("http-url").addEventListener("change", (event) => useAddress(event.target.value));

for (const button of document.querySelectorAll(".copy")) {
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(button.previousElementSibling.textContent);
      button.textContent = "copied";
    } catch {
      button.textContent = "select it";
      getSelection()?.selectAllChildren(button.previousElementSibling);
    }
    setTimeout(() => (button.textContent = "copy"), 1600);
    hurry(nodes.http); // someone copying a command is about to start a node
  });
}

const themeButton = $("theme");
const themeNow = () =>
  document.documentElement.dataset.theme ?? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
const labelTheme = () => {
  const next = themeNow() === "dark" ? "light" : "dark";
  themeButton.textContent = next;
  themeButton.setAttribute("aria-label", `Switch to the ${next} theme`);
};
themeButton.addEventListener("click", () => {
  const next = themeNow() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  prefs.set("b3nd-theme", next);
  labelTheme();
});
labelTheme();

document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  hurry(nodes.local);
  hurry(nodes.http);
});

// ── an assistant on the same node ──
//
// The same outputs, reached through MCP: `bnd node --mcp` over a rig that
// is a client of the HTTP node. The config below is filled with the
// address in the field and this page's own prefix.
function renderAssistant() {
  const config = {
    mcpServers: {
      "b3nd-notes": {
        command: "bnd",
        args: ["node", "--rig", "/path/to/assistant.rig.ts", "--mcp"],
        env: { B3ND_NODE: $("http-url").value.trim() },
      },
    },
  };
  $("mcp-config").textContent = JSON.stringify(config, null, 2);
  $("mcp-ask").textContent = `${SPACE}notes/?fn=ls&format=uris`;
  // The two rigs are fetched from wherever this page is served.
  $("rig-url").textContent = `${location.origin}/demo/node.rig.ts`;
  $("assistant-rig-url").textContent = `${location.origin}/demo/assistant.rig.ts`;
}
$("address").addEventListener("submit", () => setTimeout(renderAssistant));
$("http-url").addEventListener("change", () => setTimeout(renderAssistant));

// ── start ──

// A deployment of this site may carry its own node at /api/v1 (see
// functions/api/v1/). When it answers, a visitor needs no setup: the page
// starts on it. An address the visitor chose before always wins.
async function siteNode() {
  try {
    const res = await fetch("/api/v1/status", { signal: AbortSignal.timeout(2500) });
    const body = await res.json();
    return body?.status === "healthy" ? location.origin : null;
  } catch {
    return null;
  }
}

const address = cleanAddress(prefs.get("b3nd-demo.address") ?? "") ?? (await siteNode()) ?? DEFAULT_ADDRESS;
if (address === location.origin) $("site-node").hidden = false;
$("http-url").value = address;
mount(nodes.local, localPin());
mount(nodes.http, httpPin(address, { fetch: patientFetch }));
attach(selected);
hurry(nodes.local);
hurry(nodes.http);
renderAssistant();
