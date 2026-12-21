// run.js: one rung of the ladder, as a document whose steps you run. What
// the steps read and write goes through the rig beside it (rig.js), so the
// same document runs on whichever node the rig is connected to.

import { $, compat, el, kids, lessonFromLocation, lessonHref, loadManifest, offers, wireTheme } from "./core.js";
import { mountRig } from "./rig.js";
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
  $("rig").remove();
  body.append(el("p", { class: "lede" }, "A lesson is a rung of the ladder, such as ", el("a", { href: lessonHref("capture"), text: "capture" }), ". ", el("a", { href: "/learn/", text: "See the whole ladder." })));
  throw new Error("unknown rung");
}

$("crumb").textContent = rung.id;
$("title").textContent = rung.title;
document.title = `${rung.title}: learn b3nd`;

const rig = mountRig($("rig"), manifest);
await rig.ready;
// `?node=` only says where to start. From here the rig holds the choice.
history.replaceState(null, "", lessonHref(rung.id) + location.hash);

// ── the context a step runs in ──────────────────────────────────────

function contextNow() {
  const here = rig.here;
  const space = rig.space;
  const memoKey = `b3nd-learn.memo.${here.node.id}.${space}`;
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
  const ctx = {
    node: rig.node,
    status: here.status,
    meta: here.node,
    ref: rig.ref,
    space,
    memo,
    address: here.address,
    value: "",
    serves: (scheme) => offers(here.status, scheme),
    get others() {
      return rig.others();
    },
    fresh: () => rig.fresh(),
  };
  return { ctx, keep };
}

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
  ...(doc.more ? [el("dt", { text: "more" }), el("dd", {}, el("a", { href: doc.more.href, text: doc.more.text }))] : []),
);

// What a step shows before it runs depends on the node (its code, whether
// the node offers it). Each step keeps a function that brings that up to date.
let syncs = [];

function stepView(step, ctx, keep) {
  const li = el("li", { class: "step" });
  const field = step.field &&
    (step.field.area
      ? el("textarea", { id: `f-${step.id}`, rows: 4, spellcheck: "false" })
      : el("input", { id: `f-${step.id}`, type: "text", autocomplete: "off" }));
  if (field) field.value = step.field.value;
  const call = el("pre", { class: "call" });
  const result = el("div", { class: "result", role: "status" });
  const button = el("button", { class: "btn primary small", type: "button", text: "Run" });
  const go = el("div", { class: "go" }, button);
  const cant = el("p", { class: "cant" });
  syncs.push(() => {
    const reason = step.needs?.(ctx) ?? null;
    cant.textContent = reason ?? "";
    cant.hidden = !reason;
    go.hidden = Boolean(reason);
    call.textContent = step.code(ctx);
  });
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
    for (const sync of syncs) sync();
    button.disabled = false;
    button.textContent = "Run again";
    // A disabled button drops the focus it had; hand it back.
    if (document.activeElement === document.body) button.focus({ preventScroll: true });
  });
  li.append(...kids(
    el("h3", { text: step.title }),
    field ? el("div", { class: "field" }, el("label", { for: `f-${step.id}`, text: step.field.label }), field) : null,
    call,
    cant,
    go,
    result,
  ));
  return li;
}

/** The rung needs something the connected node does not offer. */
function blocked(verdict) {
  const here = rig.here;
  const able = rig.landed().filter((p) => !(p.node.id === here.node.id && !here.node.custom) && compat(rung, p).ok);
  return el(
    "div",
    { class: "blocked" },
    el("p", {}, el("strong", { text: `This rung needs ${verdict.need}.` })),
    el("p", { text: `The rig is connected to ${here.node.id}, and ${verdict.why}. That is read from the node's own status, not decided by this page.` }),
    able.length
      ? el(
        "div",
        { class: "acts" },
        ...able.map((p) => el("button", { class: "btn quiet small", type: "button", text: `Connect the rig to ${p.node.id}`, onclick: () => rig.connect(p.node.id) })),
      )
      : el("p", { text: rig.settled ? "No node that offers it is answering right now." : "Asking the other nodes." }),
  );
}

function ladderNav() {
  const here = rig.here;
  return el(
    "nav",
    { class: "elsewhere", "aria-label": "The ladder" },
    el("h3", { text: "the ladder" }),
    el(
      "ul",
      {},
      ...manifest.rungs.map((r, i) => {
        const v = compat(r, here);
        return el("li", {}, el("a", {
          href: lessonHref(r.id),
          class: v.ok ? null : "off",
          title: v.ok ? null : `Needs ${v.need}`,
          "aria-current": r.id === rung.id ? "page" : null,
          text: `${i + 1} ${r.title.toLowerCase()}`,
        }));
      }),
    ),
  );
}

function render() {
  const verdict = compat(rung, rig.here);
  syncs = [];
  if (!verdict.ok) return body.replaceChildren(why, blocked(verdict), ladderNav());
  const { ctx, keep } = contextNow();
  const steps = el("ol", { class: "steps" }, ...doc.steps.map((step) => stepView(step, ctx, keep)));
  for (const sync of syncs) sync();
  body.replaceChildren(why, steps, ladderNav());
}

// A new connection is a new node: the document starts over on it. When the
// other nodes finish answering, only what depends on them is brought up to date.
rig.subscribe((what) => {
  if (what === "connect" || !compat(rung, rig.here).ok) render();
  else for (const sync of syncs) sync();
});
render();
