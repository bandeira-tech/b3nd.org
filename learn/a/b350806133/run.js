// run.js: one rung of the ladder, running on the node the visitor chose.

import {
  $,
  baseOf,
  compat,
  el,
  kids,
  lessonFromLocation,
  lessonHref,
  loadManifest,
  offers,
  pickNode,
  pinAt,
  plural,
  probe,
  rememberNode,
  spaceId,
  tap,
  wireTheme,
} from "./core.js";
import { localPin } from "./lib/local-pin.js";
import { RUNGS } from "./rungs.js";

wireTheme($("theme"));

const asked = lessonFromLocation();
const manifest = await loadManifest();
const rung = manifest.rungs.find((r) => r.id === asked.rung);
const doc = rung && RUNGS[rung.id];
const body = $("body");

if (!rung || !doc) {
  $("title").textContent = "No rung by that name.";
  $("crumb").textContent = asked.rung ?? "nowhere";
  body.append(el("p", { class: "lede" }, "A lesson is a rung of the ladder, such as ", el("a", { href: lessonHref("capture"), text: "capture" }), ", and runs on any node that offers what it needs. ", el("a", { href: "/learn/", text: "See the whole ladder." })));
  throw new Error("unknown rung");
}

const space = spaceId();
$("crumb").textContent = rung.id;
$("title").textContent = rung.title;

// The node: the one the address names, else one that can run this rung.
const probes = await Promise.all(manifest.nodes.map(probe));
const here = probes.find((p) => p.node.id === asked.node) ?? pickNode(rung, probes);
const meta = here.node;
const verdict = compat(rung, here);
if (asked.node !== meta.id) history.replaceState(null, "", lessonHref(rung.id, meta.id) + location.hash);
if (verdict.ok) rememberNode(meta.id);
document.title = `${rung.title} on ${meta.id}: learn b3nd`;

// Any rung runs on any node that offers what it needs; this is the choice.
$("nodes").replaceChildren(
  el("span", { class: "label", text: "runs on" }),
  el(
    "ul",
    {},
    ...probes.map((p) => {
      const v = compat(rung, p);
      const current = p.node.id === meta.id;
      const face = () => [el("i", { class: "dot" }), p.node.id];
      return el("li", { "data-health": p.health }, v.ok || current
        ? el("a", { href: lessonHref(rung.id, p.node.id), "aria-current": current ? "true" : null, title: p.node.name }, ...face())
        : el("span", { class: "off", title: `Not here: ${v.why}` }, ...face()));
    }),
  ),
);
$("where").replaceChildren(
  ...kids(
    `${meta.name}${here.address ? ` at ${here.address}` : ", in this page"} · your space `,
    el("b", { text: space }),
  ),
);

// ── the wire ────────────────────────────────────────────────────────

const calls = el("ol", { "aria-label": "Calls made, oldest first" });
const empty = el("p", { class: "empty", text: "Nothing yet. Every receive and read a step makes is listed here as it happens." });
const count = el("span", { text: "0 calls" });
const rows = new Map();
function hear(call, phase) {
  if (phase === "start") {
    empty.remove();
    const li = el("li", {});
    rows.set(call, li);
    calls.append(li);
    count.textContent = plural(rows.size, "call");
  }
  const li = rows.get(call);
  li.dataset.ok = String(call.ok);
  li.replaceChildren(...kids(
    el("span", { class: "verb" }, call.verb, " ", el("span", { text: `${call.node}${call.ms === null ? "" : ` · ${call.ms} ms`}` })),
    call.targets.slice(0, 4).map((t) => el("span", { class: "target", text: t })),
    call.targets.length > 4 ? el("span", { class: "target", text: `and ${call.targets.length - 4} more` }) : null,
    el("span", { class: "said", text: call.summary }),
  ));
  calls.scrollTop = calls.scrollHeight;
}
const wire = el("aside", { class: "wire", "aria-label": "The wire" }, el("header", {}, el("h3", { text: "The wire" }), count), calls, empty);

// ── the context a step runs in ──────────────────────────────────────

const memoKey = `b3nd-learn.memo.${meta.id}.${space}`;
const memo = (() => {
  try {
    return JSON.parse(sessionStorage.getItem(memoKey) ?? "{}");
  } catch {
    return {};
  }
})();
const keep = () => {
  try {
    sessionStorage.setItem(memoKey, JSON.stringify(memo));
  } catch { /* storage blocked: steps still run, they just forget on reload */ }
};

const ctx = verdict.ok && {
  node: tap(here.pin, meta.id, hear),
  status: here.status,
  meta,
  space,
  memo,
  address: here.address,
  value: "",
  serves: (scheme) => offers(here.status, scheme),
  // The other nodes that are answering, those across the network first:
  // a second copy is worth more on a different machine.
  others: probes
    .filter((p) => p.node.id !== meta.id && p.health === "healthy")
    .sort((a, b) => Number(a.node.transport === "in-process") - Number(b.node.transport === "in-process"))
    .map((p) => ({ meta: p.node, node: tap(p.pin, p.node.id, hear) })),
  fresh: () => tap(here.address ? pinAt(here.address) : localPin({ namespace: "b3nd-learn" }), "newcomer", hear),
};

// ── the document ────────────────────────────────────────────────────

const why = el(
  "dl",
  { class: "why" },
  el("dt", { text: "people" }),
  el("dd", { text: doc.people }),
  el("dt", { text: "sold today as" }),
  el("dd", { text: doc.sold }),
  el("dt", { text: "on b3nd" }),
  el("dd", { text: doc.how }),
);

const codeBlocks = [];
function stepView(step) {
  const cant = step.needs?.(ctx) ?? null;
  const li = el("li", { class: "step" });
  const field = step.field &&
    (step.field.area
      ? el("textarea", { id: `f-${step.id}`, rows: 4, spellcheck: "false" })
      : el("input", { id: `f-${step.id}`, type: "text", autocomplete: "off" }));
  if (field) field.value = step.field.value;
  const call = el("pre", { class: "call" });
  codeBlocks.push(() => (call.textContent = step.code(ctx)));
  const result = el("div", { class: "result", role: "status" });
  const button = el("button", { class: "btn primary small", type: "button", text: "Run" });
  button.addEventListener("click", async () => {
    button.disabled = true;
    button.textContent = "Running";
    ctx.value = field ? field.value.trim() || step.field.value : "";
    let out;
    try {
      out = await step.run(ctx);
    } catch (error) {
      out = { ok: false, summary: `The call did not complete: ${error?.message ?? error}` };
    }
    keep();
    li.dataset.state = out.ok ? "ok" : "bad";
    result.dataset.tone = out.ok ? "plain" : "bad";
    result.replaceChildren(...kids(
      el("p", { class: "sum", text: out.summary }),
      out.rows?.length ? el("dl", {}, ...out.rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })])) : null,
      out.show ? el("div", { class: "shown" }, out.show) : null,
    ));
    for (const refresh of codeBlocks) refresh();
    button.disabled = false;
    button.textContent = "Run again";
  });
  li.append(...kids(
    el("h3", { text: step.title }),
    field ? el("div", { class: "field" }, el("label", { for: `f-${step.id}`, text: step.field.label }), field) : null,
    call,
    cant ? el("p", { class: "cant", text: cant }) : el("div", { class: "go" }, button),
    result,
  ));
  return li;
}

function elsewhere() {
  const otherRungs = manifest.rungs.map((r) => {
    const v = compat(r, here);
    const label = `${manifest.rungs.indexOf(r) + 1} ${r.title.toLowerCase()}`;
    return el("li", {}, v.ok
      ? el("a", { href: lessonHref(r.id, meta.id), "aria-current": r.id === rung.id ? "page" : null, text: label })
      : el("span", { class: "off", title: `Not here: ${v.why}`, text: label }));
  });
  return el(
    "nav",
    { class: "elsewhere", "aria-label": "The other rungs" },
    el("div", {}, el("h3", { text: `the ladder on ${meta.id}` }), el("ul", {}, ...otherRungs)),
  );
}

if (!verdict.ok) {
  body.append(
    why,
    el(
      "div",
      { class: "blocked" },
      el("p", {}, el("strong", { text: `This rung does not run on ${meta.id}: ${verdict.why}.` })),
      el("p", { text: "That is read from the node's own status, not decided by this page. Pick another node above." }),
    ),
    elsewhere(),
  );
} else {
  const steps = el("ol", { class: "steps" }, ...doc.steps.map(stepView));
  for (const refresh of codeBlocks) refresh();
  body.append(
    el(
      "div",
      { class: "run-grid" },
      el("div", {}, why, steps, elsewhere()),
      wire,
    ),
  );
}

// Kept for the address line: where this space lives on this node.
$("where").title = `${baseOf(space)}/`;
