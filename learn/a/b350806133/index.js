// index.js: the ladder and the node profiles on /learn/.

import {
  $,
  addressesOf,
  baseOf,
  compat,
  el,
  HEALTH_WORDS,
  lessonHref,
  loadManifest,
  plural,
  probe,
  spaceId,
  stamp,
  toBytes,
  wireTheme,
} from "./core.js";
import { RUNGS } from "./rungs.js";

wireTheme($("theme"));

const manifest = await loadManifest();
const { nodes, rungs } = manifest;
const ladder = $("ladder");
ladder.style.setProperty("--nodes", nodes.length);

const inPage = (node) => node.transport === "in-process";
/** A node's name in its parts: one word when there is room, stacked when narrow. */
const typeName = (node) =>
  node.id.split("-").flatMap((part, i) => [i ? el("i", { text: "-" }) : null, el("span", { text: part })]);
const stateWords = ({ node, health, ms }) =>
  health === "healthy" && ms !== null && !inPage(node) ? `${HEALTH_WORDS[health]}, ${ms} ms` : HEALTH_WORDS[health];

// ── the ladder ──────────────────────────────────────────────────────
// Rungs down the side, the nodes across. Every rung is one lesson; a cell
// says whether that node can run it and opens it there.

const head = el(
  "div",
  { class: "row head", role: "row" },
  el("div", { class: "cell rung", role: "columnheader" }, el("span", { class: "sr", text: "Rung" }), el("span", { class: "runs-on", "aria-hidden": "true", text: "runs on" })),
  ...nodes.map((node) =>
    el(
      "div",
      { class: "cell", role: "columnheader", id: `head-${node.id}`, "data-health": "checking" },
      el("a", { class: "type", href: `#node-${node.id}`, "aria-label": `${node.id}, ${node.name}` }, ...typeName(node)),
      el("span", { class: "node-name", text: node.name }),
      el("span", { class: "state" }, el("i", { class: "dot" }), el("span", { text: "checking" })),
    )
  ),
);
ladder.append(head);

const cells = new Map(); // "rung/node" -> element
const nots = new Map(); // rung -> the line that says where it cannot run
rungs.forEach((rung, i) => {
  const steps = RUNGS[rung.id]?.steps.length ?? 0;
  const not = el("p", { class: "nots" });
  nots.set(rung.id, not);
  const row = el(
    "div",
    { class: `row${i === 0 ? " start" : ""}`, role: "row", style: `--i:${i + 1}` },
    el(
      "div",
      { class: "cell rung", role: "rowheader" },
      el("span", { class: "n", text: String(i + 1) }),
      el(
        "h3",
        {},
        el("a", { href: lessonHref(rung.id), text: rung.title }),
        i === 0 ? el("span", { class: "start-mark", text: "start here" }) : null,
        el("span", { class: "count", text: plural(steps, "step") }),
      ),
      el("p", { text: rung.line }),
      not,
    ),
    ...nodes.map((node) => {
      const cell = el("div", { class: "cell wait", role: "cell" }, el("span", { class: "sr", text: "checking" }));
      cells.set(`${rung.id}/${node.id}`, cell);
      return cell;
    }),
  );
  ladder.append(row);
});

function fillColumn(probed) {
  const { node, health } = probed;
  const header = $(`head-${node.id}`);
  header.dataset.health = health;
  header.querySelector(".state span").textContent = stateWords(probed);
  for (const rung of rungs) {
    const cell = cells.get(`${rung.id}/${node.id}`);
    // A node that is away says so once, in its heading, not in every cell.
    if (health !== "healthy") {
      cell.className = "cell off";
      cell.replaceChildren(el("span", { class: "sr", text: HEALTH_WORDS[health] }));
      continue;
    }
    const verdict = compat(rung, probed);
    if (verdict.ok) {
      cell.className = "cell runs";
      cell.replaceChildren(
        el("a", { href: lessonHref(rung.id, node.id), "aria-label": `Run ${rung.title} on ${node.id}` }, el("span", { class: "t", text: "Run" })),
      );
    } else {
      cell.className = "cell no";
      cell.replaceChildren(el("span", { class: "t", text: `Not here: ${verdict.why}.` }));
      // Narrow screens show the cell as a hollow mark only; each distinct
      // reason is said once, under the rung.
      const line = nots.get(rung.id);
      if (![...line.children].some((said) => said.dataset.why === verdict.why)) {
        line.append(el("span", { "data-why": verdict.why, text: `Not there: ${verdict.why}.` }));
      }
    }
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
  const node = probed.pin;
  const uri = `${baseOf(spaceId())}/bench/${stamp()}`;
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
      list: await time(() => node.read([`${baseOf(spaceId())}/bench/?fn=ls&format=uris`])),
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

function profile(probed) {
  const { node, status, health, address } = probed;
  const measured = el("div", { style: "display:contents" });
  const acts = [];
  if (node.deploy) acts.push(el("a", { class: "btn primary small", href: node.deploy, rel: "noopener", text: "Deploy your own" }));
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

const probes = nodes.map((node) => probe(node).then((p) => (fillColumn(p), p)));
const probed = await Promise.all(probes);
$("profiles").replaceChildren(...probed.map(profile));

const live = probed.filter((p) => p.health === "healthy");
const wide = matchMedia("(min-width:900px) and (min-height:860px)").matches;
$("climb-note").textContent = live.length === 0
  ? "No node is answering right now."
  : `${plural(live.length, "node")} answering. Start at the ${wide ? "bottom" : "first"} rung; every rung runs on any node marked for it.`;

// A node of your own, in place of one above.
const select = $("own-node");
for (const node of nodes.filter((n) => !inPage(n))) {
  select.append(el("option", { value: node.id, text: `in place of ${node.id}` }));
}
$("own").addEventListener("submit", (event) => {
  event.preventDefault();
  const address = $("own-address").value.trim();
  if (!/^https?:\/\//.test(address)) return $("own-address").focus();
  const url = new URL(location.href);
  url.searchParams.set(select.value, address);
  location.href = url;
});

// A first program, with a live address filled in.
const first = probed.find((p) => !inPage(p.node) && p.health === "healthy");
const where = first?.address ?? addressesOf(nodes.find((n) => !inPage(n)))[0] ?? "https://<a node>";
$("recipe").textContent = `import { httpPin, toBytes, fromBytes } from "${location.origin}/learn/lib/pin.js";

const node = httpPin("${where}");
const mine = "mutable://open/learn/" + crypto.randomUUID().slice(0, 8);

await node.receive([[mine + "/moments/1", toBytes({ text: "hello" })]]);
const [[, payload]] = await node.read([mine + "/moments/1"]);
console.log(fromBytes(payload).text);`;
