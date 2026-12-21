// index.js: the ladder and the node profiles on /learn/.

import { $, baseOf, compat, el, HEALTH_WORDS, lessonHref, loadManifest, plural, spaceId, stamp, toBytes, wireTheme } from "./core.js";
import { mountRig } from "./rig.js";
import { RUNGS } from "./rungs.js";

wireTheme($("theme"));

const manifest = await loadManifest();
const { nodes, rungs } = manifest;
const rig = mountRig($("rig"), manifest);

const inPage = (node) => node.transport === "in-process";
const stateWords = ({ node, health, ms }) =>
  health === "healthy" && ms !== null && !inPage(node) ? `${HEALTH_WORDS[health]}, ${ms} ms` : HEALTH_WORDS[health];

// ── the ladder ──────────────────────────────────────────────────────
// One rung, one lesson. A rung says nothing about nodes unless the node the
// rig is connected to cannot run it; then it says what it needs.

const ladder = $("ladder");
const metas = new Map(); // rung id -> the line at the end of its row
rungs.forEach((rung, i) => {
  const meta = el("p", { class: "meta" });
  metas.set(rung.id, meta);
  ladder.append(el(
    "li",
    { class: `row${i === 0 ? " start" : ""}`, style: `--i:${i + 1}` },
    el("span", { class: "n", text: String(i + 1) }),
    el(
      "div",
      { class: "what" },
      el("h3", {}, el("a", { href: lessonHref(rung.id), text: rung.title }), i === 0 ? el("span", { class: "start-mark", text: "start here" }) : null),
      el("p", { text: rung.line }),
    ),
    meta,
  ));
});

function paintLadder() {
  for (const rung of rungs) {
    const meta = metas.get(rung.id);
    const verdict = compat(rung, rig.here);
    meta.parentElement.dataset.ok = String(verdict.ok);
    meta.textContent = verdict.ok ? plural(RUNGS[rung.id]?.steps.length ?? 0, "step") : `needs ${verdict.need}`;
  }
}

// ── node profiles ───────────────────────────────────────────────────

const row = (term, value, mono = false) => value === null || value === undefined || value === ""
  ? []
  : [el("dt", { text: term }), value instanceof Node ? value : el("dd", { class: mono ? "mono" : null, text: value })];

function behaviours(probed) {
  const declared = probed.status?.details?.profile?.behaviours;
  if (Array.isArray(declared) && declared.length) {
    return el("dd", {}, ...declared.map((b) => el("p", { class: "behaviour" }, el("code", { text: `${b.scheme}://` }), ` ${b.does}`)));
  }
  const patterns = probed.status?.resources?.receive ?? [];
  if (patterns.length === 0) return null;
  return el("dd", { class: "mono", text: `stores what it is given under ${patterns.join(", ")}` });
}

async function measure(probed, into) {
  into.replaceChildren(el("dd", { text: "Measuring…" }));
  // Through the rig's display, so the calls can be watched as they go.
  const node = rig.tapped(probed);
  const base = `${baseOf(spaceId())}/bench`;
  const uri = `${base}/${stamp()}`;
  const time = async (work) => {
    const samples = [];
    for (let i = 0; i < 3; i++) {
      const started = performance.now();
      await work();
      samples.push(performance.now() - started);
    }
    return Math.round(samples.sort((a, b) => a - b)[1]);
  };
  try {
    const results = {
      status: await time(() => node.status()),
      receive: await time(() => node.receive([[uri, toBytes({ bench: true })]])),
      read: await time(() => node.read([uri])),
      list: await time(() => node.read([`${base}/?fn=ls&format=uris`])),
    };
    into.replaceChildren(
      el("dd", {
        class: "mono",
        text: Object.entries(results).map(([k, v]) => `${k} ${v} ms`).join(" · "),
      }),
      el("dd", { class: "fine", text: `Median of three calls each, from your browser to this node, at ${new Date().toLocaleTimeString()}. It includes your network.` }),
    );
  } catch (error) {
    into.replaceChildren(el("dd", { text: `Could not measure: ${error?.message ?? error}` }));
  }
}

const connectors = new Map(); // node id -> its "connect the rig" button
function paintConnectors() {
  for (const [id, button] of connectors) {
    const connected = rig.ref === id;
    button.disabled = connected;
    button.textContent = connected ? "The rig is connected to it" : "Connect the rig to it";
  }
}

function profile(probed) {
  const { node, status, health, address } = probed;
  const measured = el("div", { style: "display:contents" });
  const acts = [];
  if (health === "healthy") {
    const connect = el("button", { class: "btn quiet small", type: "button", onclick: () => rig.connect(node.id) });
    connectors.set(node.id, connect);
    acts.push(connect);
  }
  if (node.deploy) acts.push(el("a", { class: "btn quiet small", href: node.deploy, rel: "noopener", text: "Deploy your own" }));
  if (!inPage(node) && health === "healthy") {
    acts.push(el("button", { class: "btn quiet small", type: "button", text: "Measure it now", onclick: () => measure(probed, measured) }));
  }
  const limits = status?.details?.limits;
  return el(
    "section",
    { class: "profile", id: `node-${node.id}`, "data-health": health },
    el(
      "div",
      { class: "what" },
      el("h3", {}, el("span", { class: "type", text: node.id }), el("span", { class: "node-name", text: node.name })),
      el("p", { text: node.about }),
      el("p", { class: "state" }, el("i", { class: "dot" }), el("span", { text: stateWords(probed) })),
      acts.length ? el("div", { class: "acts" }, ...acts) : null,
    ),
    el(
      "dl",
      { class: "sheet" },
      ...row("payloads", node.payloads === "bytes" ? "bytes, kept as given and never read" : node.payloads),
      ...row("runs on", node.runtime),
      ...row("stores in", node.store),
      ...row("built from", node.implementation),
      ...row("source", node.source ? el("dd", { class: "mono" }, el("a", { href: node.source, text: node.source.replace(/^https:\/\/github\.com\//, "") })) : null),
      ...row("address", address ?? (inPage(node) ? "none: it is in this page" : "not deployed yet"), true),
      ...row("behaviours", behaviours(probed)),
      ...row("observe", status ? ((status.resources?.observe ?? []).length ? "serves it" : "does not serve it") : null),
      // In the node's own words when it answers searches; a plain store says nothing.
      ...row("search", status ? (typeof status.details?.search === "string" ? status.details.search : "does not answer ?search=") : null),
      ...row("limits", limits ? Object.entries(limits).map(([k, v]) => `${k} ${v}`).join(" · ") : node.limits, Boolean(limits)),
      ...row("checked", node.conformance ?? "The conformance runner has not been run against this address yet."),
      el("dt", { text: "measured" }),
      measured.childNodes.length ? measured : (measured.append(el("dd", { class: "fine", text: "No statistics are collected yet. Ask for a measurement and it is taken from your browser." })), measured),
      status
        ? el("details", { class: "raw" }, el("summary", { text: "what status() answered" }), el("pre", { text: JSON.stringify(status, null, 2) }))
        : null,
    ),
  );
}

// ── go ──────────────────────────────────────────────────────────────

await rig.ready;
paintLadder();
rig.subscribe((what) => {
  if (what !== "connect") return;
  paintLadder();
  paintConnectors();
});

const probed = await rig.all;
$("profiles").replaceChildren(...probed.map(profile));
paintConnectors();
// A link to a profile made before the profiles existed lands on it now.
if (location.hash.startsWith("#node-")) document.getElementById(location.hash.slice(1))?.scrollIntoView();

// A first program, with a live address filled in.
const first = probed.find((p) => !inPage(p.node) && p.health === "healthy");
const where = first?.address ?? nodes.find((n) => !inPage(n))?.addresses[0] ?? "https://<a node>";
$("recipe").textContent = `import { httpPin, toBytes, fromBytes } from "${location.origin}/learn/lib/pin.js";

const node = httpPin("${where}");
const mine = "mutable://open/learn/" + crypto.randomUUID().slice(0, 8);

await node.receive([[mine + "/moments/1", toBytes({ text: "hello" })]]);
const [[, payload]] = await node.read([mine + "/moments/1"]);
console.log(fromBytes(payload).text);`;
