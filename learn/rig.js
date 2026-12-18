// rig.js: the rig console.
//
// Everything a /learn page reads or writes passes through one rig. This is
// its display: the calls as they happen (the wire) and, under them, the node
// they go to. It starts connected to the node in this page. It can be
// connected to a node b3nd.org runs, or to any address the visitor gives.
// A bar down the right side when there is room; a dock at the bottom when
// there is not. The dock is one line until the first call of a visit goes
// through it; then it rises once, to show itself and the call.
//
//   const rig = mountRig(element, manifest)
//   await rig.ready       the first connection is made
//   rig.here              { node, status, health, address, ms } as of now
//   rig.node              the connected node, with every call shown here
//   rig.space             the visitor's space on it
//   rig.ref               the node's id in the manifest, or null for an
//                         address the visitor gave
//   rig.connect(ref)      an id from the manifest, or an address
//   rig.subscribe(fn)     fn("connect") on each new connection,
//                         fn("probes") once every node in the manifest answered
//   rig.landed()          what the manifest's nodes said, those that answered
//   rig.settled           true once every one of them has answered or failed
//   rig.others()          the other nodes that are answering: [{ meta, node }]
//   rig.fresh()           a second client to the same node that shares nothing
//   rig.tapped(probed)    any probed node, with its calls shown here too

import { el, HEALTH_WORDS, kids, pinAt, plural, probe, spaceId, spaceIsShared, tap } from "./core.js";
import { localPin } from "./lib/local-pin.js";

const LAST = "b3nd-learn.rig"; // what the rig was last connected to
const OWN = "b3nd-learn.own"; // the address the visitor gave
const RAISED = "b3nd-learn.rig.raised"; // the dock has shown itself this visit

const recall = (key) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const retain = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch { /* storage blocked: the choice lasts for this page */ }
};

const inPage = (node) => node.transport === "in-process";

/** A node known only by the address the visitor typed. Throws on a bad address. */
function ownNode(address) {
  const url = new URL(address);
  if (!/^https?:$/.test(url.protocol)) throw new TypeError("A node address starts with http:// or https://");
  return {
    id: url.host,
    custom: true,
    transport: "http",
    name: "A node of yours",
    the: "your node",
    short: "At an address you gave. This page knows about it only what its status() says.",
    addresses: [`${url.origin}${url.pathname.replace(/\/+$/, "")}`],
  };
}

const stateWords = ({ node, health, ms }) =>
  inPage(node) ? "in this page" : health === "healthy" && ms !== null ? `${HEALTH_WORDS[health]}, ${ms} ms` : HEALTH_WORDS[health];

export function mountRig(root, manifest) {
  const house = manifest.nodes;
  const home = house.find(inPage) ?? house[0];
  const probes = new Map(house.map((node) => [node.id, probe(node)]));
  const landed = new Map(); // id -> what that node said
  const listeners = new Set();
  const emit = (what) => {
    for (const fn of listeners) fn(what);
  };
  let here = null;
  let tappedHere = null;

  // ── the wire ──────────────────────────────────────────────────────

  // A call enters at the top, next to the page it came from, and moves down
  // towards the node as newer ones arrive.
  const list = el("ol", { class: "rig-wire", role: "log", "aria-label": "Calls made, newest first" });
  const empty = el("p", { class: "rig-empty", text: "Nothing yet. Every receive and read this page makes passes through here." });
  const count = el("span", { class: "rig-count", text: "0 calls" });
  const scroller = el("div", { class: "rig-scroll" }, list, empty);
  const barNode = el("span", { class: "rig-bar-node", text: "connecting" });
  const barLast = el("span", { class: "rig-bar-last", text: "no calls yet" });
  const rows = new Map();
  let calls = 0;
  let inFlight = 0;
  const settle = () => (scroller.scrollTop = 0);

  function hear(call, phase) {
    if (phase === "start") {
      empty.remove();
      const li = el("li", {});
      rows.set(call, li);
      list.prepend(li);
      count.textContent = plural(++calls, "call");
      inFlight++;
      raiseOnce();
    } else inFlight--;
    const li = rows.get(call);
    li.dataset.ok = String(call.ok);
    li.replaceChildren(...kids(
      el("span", { class: "verb" }, call.verb, " ", el("span", { text: `${call.node}${call.ms === null ? "" : ` · ${call.ms} ms`}` })),
      call.targets.slice(0, 4).map((t) => el("span", { class: "target", text: t })),
      call.targets.length > 4 ? el("span", { class: "target", text: `and ${call.targets.length - 4} more` }) : null,
      el("span", { class: "said", text: call.summary }),
    ));
    barLast.textContent = `${call.verb}: ${call.summary}`;
    root.dataset.busy = String(inFlight > 0);
    settle();
  }
  function note(text) {
    empty.remove();
    list.prepend(el("li", { class: "note", text }));
    barLast.textContent = text;
    settle();
  }

  // ── the node ──────────────────────────────────────────────────────

  const nodeName = el("span", { class: "rig-node-name", text: "connecting" });
  const nodeState = el("span", { class: "rig-node-state" });
  const nodeAbout = el("p", { class: "rig-node-about" });
  const nodeFacts = el("p", { class: "rig-node-facts" });
  const options = el("div", { class: "rig-options", role: "radiogroup", "aria-label": "Connect the rig to" });
  const message = el("p", { class: "rig-msg", role: "status" });
  const ownInput = el("input", {
    type: "text",
    inputmode: "url",
    spellcheck: "false",
    autocomplete: "off",
    autocapitalize: "off",
    placeholder: "https://your-node.example",
    "aria-label": "Address of a node you run",
  });
  const ownForm = el(
    "form",
    { class: "rig-own" },
    el("span", { class: "rig-own-label", text: "or a node at an address of yours" }),
    ownInput,
    el("button", { class: "btn quiet small", type: "submit", text: "Connect" }),
  );
  const switcher = el("details", { class: "rig-switch" }, el("summary", { text: "Connect to another node" }), options, ownForm, message);

  const isHere = (ref, own) =>
    Boolean(here) && (own ? Boolean(here.node.custom) && here.address === ref : !here.node.custom && here.node.id === ref);

  function paintOptions() {
    const choices = house.map((node) => ({ ref: node.id, node, probed: landed.get(node.id), own: false }));
    const saved = recall(OWN);
    if (saved) {
      try {
        choices.push({ ref: saved, node: ownNode(saved), probed: isHere(saved, true) ? here : null, own: true });
      } catch { /* a saved address that no longer parses is not offered */ }
    }
    options.replaceChildren(...choices.map(({ ref, node, probed, own }) => {
      const input = el("input", { type: "radio", name: "rig-node", value: ref, checked: isHere(ref, own) });
      input.addEventListener("change", () => choose(ref));
      return el(
        "label",
        { "data-health": probed?.health ?? "checking" },
        input,
        el("span", { class: "rig-opt-name", text: node.id }),
        el("span", { class: "rig-opt-state", text: probed ? stateWords(probed) : own ? "yours" : "checking" }),
      );
    }));
  }

  function paintNode() {
    const { node, address } = here;
    root.dataset.health = here.health;
    nodeName.textContent = node.id;
    barNode.textContent = node.id;
    nodeState.textContent = stateWords(here);
    nodeAbout.textContent = node.short ?? "";
    nodeFacts.replaceChildren(...kids(
      address ? el("span", { text: address }) : null,
      el("span", {}, spaceIsShared() ? "a space shared with you: " : "your space: ", el("b", { text: rig.space })),
      node.custom ? null : el("a", { href: `/learn/#node-${node.id}`, text: "what this node is" }),
    ));
  }

  /**
   * Connect the rig. `ref` is an id from the manifest or an address.
   * Answers false, changing nothing, when no node answers there.
   */
  async function connect(ref) {
    let probed;
    if (probes.has(ref)) {
      probed = await probes.get(ref);
      // A node that was away may be back: ask again before giving up on it.
      if (probed.health !== "healthy") {
        probes.set(ref, probe(probed.node));
        probed = await probes.get(ref);
        landed.set(ref, probed);
      }
    } else {
      let node;
      try {
        node = ownNode(ref);
      } catch {
        return false;
      }
      const known = house.find((n) => (n.addresses ?? []).includes(node.addresses[0]));
      if (known) return connect(known.id);
      probed = await probe(node);
    }
    if (probed.health !== "healthy") return false;
    const before = here;
    here = probed;
    tappedHere = tap(probed.pin, probed.node.id, hear);
    retain(LAST, probed.node.custom ? "own" : probed.node.id);
    if (probed.node.custom) retain(OWN, probed.address);
    if (before) note(`connected to ${probed.node.id}`);
    paintNode();
    paintOptions();
    emit("connect");
    return true;
  }

  async function choose(ref) {
    message.textContent = "";
    options.setAttribute("aria-busy", "true");
    const ok = await connect(ref);
    options.removeAttribute("aria-busy");
    if (ok) {
      switcher.open = false;
      ownInput.value = "";
    } else {
      message.textContent = `Nothing answered as a node at ${probes.has(ref) ? ref : "that address"}. The rig is still connected to ${here.node.id}.`;
      paintOptions();
    }
  }
  ownForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const address = ownInput.value.trim();
    if (!/^https?:\/\/\S+$/.test(address)) {
      message.textContent = "A node address starts with http:// or https://.";
      return ownInput.focus();
    }
    choose(address);
  });

  // ── the dock, when the screen is narrow ───────────────────────────

  const bar = el(
    "button",
    { class: "rig-bar", type: "button", "aria-expanded": "false", "aria-controls": "rig-body" },
    el("i", { class: "dot" }),
    barNode,
    barLast,
    el("span", { class: "rig-bar-open", text: "open" }),
  );
  const close = el("button", { class: "chip rig-close", type: "button", text: "close" });
  const open = (yes, { focus = true } = {}) => {
    root.dataset.open = String(yes);
    bar.setAttribute("aria-expanded", String(yes));
    if (focus) (yes ? close : bar).focus();
    if (yes) settle();
  };
  // The first call of a visit raises the dock, so the visitor sees where it
  // went. After that it stays as they leave it. Focus stays where it was.
  const docked = matchMedia("(max-width:899px)");
  let raised = (() => {
    try {
      return sessionStorage.getItem(RAISED) === "1";
    } catch {
      return false;
    }
  })();
  function raiseOnce() {
    if (raised || !docked.matches) return;
    raised = true;
    try {
      sessionStorage.setItem(RAISED, "1");
    } catch { /* storage blocked: it rises once per page instead */ }
    if (root.dataset.open !== "true") open(true, { focus: false });
  }
  // The page keeps as much room under itself as the dock covers.
  if (globalThis.ResizeObserver) {
    new ResizeObserver(() => document.documentElement.style.setProperty("--rig-height", `${root.offsetHeight}px`)).observe(root);
  }
  bar.addEventListener("click", () => open(true));
  close.addEventListener("click", () => open(false));
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && root.dataset.open === "true") open(false);
  });

  root.dataset.open = "false";
  root.replaceChildren(
    bar,
    el(
      "div",
      { class: "rig-body", id: "rig-body" },
      el("header", { class: "rig-head" }, el("h2", { text: "The rig" }), el("span", { text: "where this page's data goes" }), close),
      el("div", { class: "rig-flow" }, el("p", { class: "rig-from" }, el("span", { text: "this page" }), count), scroller),
      el(
        "section",
        { class: "rig-node", "aria-label": "The node the rig is connected to" },
        el("p", { class: "rig-to" }, el("i", { class: "dot" }), nodeName, nodeState),
        nodeAbout,
        nodeFacts,
        switcher,
      ),
    ),
  );

  // In the manifest's order, whichever answered first.
  const inOrder = () => house.map((node) => landed.get(node.id)).filter(Boolean);

  const rig = {
    get here() {
      return here;
    },
    get node() {
      return tappedHere;
    },
    get space() {
      return spaceId(here?.node.custom ? here.node.id : "");
    },
    get ref() {
      return here.node.custom ? null : here.node.id;
    },
    connect,
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    landed: inOrder,
    // Nodes across the network first: a second copy is worth more on a
    // different machine.
    others: () =>
      inOrder()
        .filter((p) => p.health === "healthy" && !isHere(p.node.id, false))
        .sort((a, b) => Number(inPage(a.node)) - Number(inPage(b.node)))
        .map((p) => ({ meta: p.node, node: tap(p.pin, p.node.id, hear) })),
    fresh: () => tap(here.address ? pinAt(here.address) : localPin({ namespace: "b3nd-learn" }), "newcomer", hear),
    tapped: (probed) => tap(probed.pin, probed.node.id, hear),
  };

  for (const [id, pending] of probes) {
    pending.then((probed) => {
      landed.set(id, probed);
      paintOptions();
    });
  }
  rig.settled = false;
  rig.all = Promise.all(probes.values()).then((all) => {
    rig.settled = true;
    emit("probes");
    return all;
  });

  // It starts connected to the node in this page, unless the address asks
  // for one of the manifest's nodes or the visitor chose another before.
  const asked = new URLSearchParams(location.search).get("node");
  const last = recall(LAST);
  const start = probes.has(asked) ? asked : last === "own" && recall(OWN) ? recall(OWN) : probes.has(last) ? last : home.id;
  paintOptions();
  rig.ready = (async () => {
    if (await connect(start)) return;
    await connect(home.id);
    note(`${probes.has(start) ? start : "your node"} did not answer; connected to ${home.id} instead`);
  })();

  return rig;
}
