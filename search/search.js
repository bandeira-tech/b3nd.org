// search.js: the /search page. Everything it shows is computed by core.js,
// the same contract the node in /learn's pages answers by.
import {
  compareUris, declarationHash, fold, hits, indexAsked, isSearchRefusal, literalScope, matchesWords, parseSearch,
  readLocator, searchNode, withIndex, words,
} from "/search/core.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/* ---------------------------------------------------------------- theme */
$("theme").addEventListener("click", () => {
  const root = document.documentElement;
  const dark = root.dataset.theme
    ? root.dataset.theme === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("b3nd-theme", root.dataset.theme); } catch { /* blocked */ }
  drawCharts();
});

/* ---------------------------------------------------------------- the records */
// Forty records in two orgs. A payload is { text, at }; a sealed one is bytes
// the node cannot read, so it has no text here and is never found.
const A = "mutable://app/orgs/";
const SEALED = null;
const sealedBytes = () => new Uint8Array([0xff, 0x9c, 0x00, 0xd8, 0x41, 0xfe]);
const day = (n) => `2026-11-${String(n).padStart(2, "0")}`;
const corpus = [
  ["o/u1/notes/1", "Roof repair quote from Rafael, second visit", 3],
  ["o/u1/notes/2", "Presupuesto de la cocina: azulejos y fregadero"],
  ["o/u1/notes/3", "Call José about the roof gutter", 21],
  ["o/u1/notes/4", "Reunião às 14h com a equipe"],
  ["o/u1/notes/5", "Grocery list: café, pão, leite"],
  ["o/u1/notes/6", "Ideas for the garden in spring"],
  ["o/u1/notes/7", SEALED],
  ["o/u1/notes/8", "Rooftop dinner photos to sort", 12],
  ["o/u1/files/1", "roof-plan.pdf, a drawing of the roof"],
  ["o/u1/files/2", "kitchen-budget.xlsx, presupuesto revisado"],
  ["o/u1/files/3", "garden-photo.jpg"],
  ["o/u1/files/4", SEALED],
  ["o/u10/notes/1", "Roof tiles order for the warehouse"],
  ["o/u10/notes/2", "Presupuesto anual"],
  ["o/u10/notes/3", "Team offsite ideas"],
  ["o/u10/notes/4", "José's handover notes"],
  ["o/u2/notes/1", "Roof leak in the studio"],
  ["o/u2/notes/2", "Coffee supplier contacts"],
  ["o/u2/notes/3", "Birthday ideas for José"],
  ["o/u2/notes/4", "Rent and presupuesto for March"],
  ["o/u2/shared/u1/1", "Roof contractor numbers, for you"],
  ["o/u2/shared/u1/2", "Recipe: pão de queijo"],
  ["o/u2/shared/u3/1", "Roofing invoice for u3 only"],
  ["o/shared/1", "Office roof maintenance schedule"],
  ["o/shared/2", "Presupuesto general de la oficina"],
  ["o/shared/3", "Holiday calendar"],
  ["o/shared/4", "Wi-fi password rotation"],
  ["p/u1/notes/1", "Roof survey for the community hall"],
  ["p/u1/notes/2", "Presupuesto: repainting the hall"],
  ["p/u1/notes/3", "Volunteer rota"],
  ["p/u3/notes/1", "Roof garden plans"],
  ["p/u3/notes/2", "Minutes of the March meeting"],
  ["p/u3/notes/3", "Rooftop solar estimate"],
  ["p/shared/1", "Hall keys: who has them"],
  ["p/shared/2", "Roof insurance renewal"],
  ["p/shared/3", "Presupuesto de la fiesta"],
  ["p/u4/notes/1", "Garden tools to lend"],
  ["p/u4/notes/2", "José to bring the ladder for the roof"],
  ["p/u4/notes/3", SEALED],
  ["p/u4/files/1", "ladder-receipt.pdf"],
].map(([tail, text, at], i) => ({
  uri: A + tail,
  text,
  payload: text === null ? sealedBytes() : { text, at: day(at ?? 1 + (i * 11) % 28) },
})).sort((a, b) => compareUris(a.uri, b.uri));

/* ---------------------------------------------------------------- the node */
// What each app expects indexed, as data. The node runs them without knowing
// what a note is.
const DECLARATIONS = [
  { name: "notes", version: 1, covers: ["mutable://app/orgs/{org}/{account}/notes/{id}"], text: ["/text"], time: ["/at"] },
  { name: "files", version: 1, covers: ["mutable://app/orgs/{org}/{account}/files/{id}"], text: ["/text"] },
  {
    name: "board",
    version: 1,
    covers: ["mutable://app/orgs/{org}/shared/{id}", "mutable://app/orgs/{org}/{from}/shared/{account}/{id}"],
    text: ["/text"],
  },
];

// The search side of this page's node: the declarations above, and behind
// them a scan under the page's own reading of a payload, for a search that
// names no index. A node that serves declarations is better mounted to
// refuse those ("refuse"); this one passes them so the bare contract shows.
const node = searchNode({
  records: (scope) => corpus.filter((r) => r.uri.startsWith(scope)).map((r) => [r.uri, r.payload]),
  declarations: DECLARATIONS,
  decoders: {},
  unnamed: "pass",
  behind: {
    textOf: (_uri, payload) => (typeof payload?.text === "string" ? payload.text : null),
    timeOf: (_uri, payload) => (typeof payload?.at === "string" ? Date.parse(`${payload.at}T00:00Z`) : null),
  },
});

/* ---------------------------------------------------------------- the door */
// The key "u1": the roots it may read. A door judges any read by its literal prefix.
const KEY_ROOTS = [A + "o/u1/", A + "o/shared/", A + "o/u2/shared/u1/", A + "p/u1/", A + "p/shared/"];
const door = (loc) => {
  const scope = literalScope(loc);
  return KEY_ROOTS.find((root) => scope.startsWith(root)) ?? null;
};

/* ---------------------------------------------------------------- the lab */
const PRESETS = [
  ["a page of records", A + "o/u1/notes/{id}?search=roof&limit=2&format=records"],
  ["everything under u1", A + "o/u1/**?fn=find&search=pres&format=uris"],
  ["by relevance", A + "o/u1/notes/{id}?search=roof&x-order=relevance"],
  ["newest first, paged", A + "o/u1/notes/{id}?search=roof&x-order=recent&limit=2"],
  ["names its index", A + "o/u1/notes/{id}?search=roof&limit=2&x-search.index=notes@1"],
  ["an index not served", A + "o/u1/notes/{id}?search=roof&x-search.index=notes@2"],
  ["a hole where the owner goes", A + "o/{account}/notes/{id}?search=roof"],
  ["u1* reaches u10", A + "o/u1*/**?fn=find&search=roof&format=uris"],
  ["an empty search", A + "o/u1/notes/{id}?search="],
  ["nine words", A + "o/u1/notes/{id}?search=a b c d e f g h i"],
  ["sorted", A + "o/u1/notes/{id}?search=roof&sortBy=uri"],
  ["an order nobody declared", A + "o/u1/notes/{id}?search=roof&x-order=newest"],
];
const loc = $("loc");
const presets = $("presets");
for (const [label, value] of PRESETS) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "chip";
  b.textContent = label;
  b.addEventListener("click", () => { loc.value = value; run(); });
  presets.append(b);
}
loc.value = PRESETS[0][1];
loc.addEventListener("input", run);

function parts(value) {
  const mark = value.indexOf("?");
  const path = mark < 0 ? value : value.slice(0, mark);
  const query = mark < 0 ? "" : value.slice(mark);
  const scope = literalScope(value);
  const rest = path.slice(scope.length);
  const q = query.replace(/(search=)([^&]*)/, (_, k, v) => `${k}\u0000${v}\u0001`);
  const qHtml = esc(q).replace("\u0000", '<span class="u-words">').replace("\u0001", "</span>");
  return `<span class="u-wall" title="the walls: the literal prefix">${esc(scope)}</span>` +
    `<span class="u-hole" title="holes and wildcards">${esc(rest)}</span>` +
    `<span class="u-q">${qHtml}</span>`;
}

function sheetRow(dt, dd, cls = "") {
  return `<dt>${dt}</dt><dd class="${cls}">${dd}</dd>`;
}

const ORDERS = {
  relevance: "<code>x-order=relevance</code>: whole words first, then the shorter record",
  recent: "<code>x-order=recent</code>: latest first, by the time the record's own payload says",
};

/** What the lab shows for a locator the node took: the sheet under the URL. */
function sheet(value, s, index) {
  const admitted = door(value);
  return sheetRow("walls", `<code>${esc(s.scope)}</code>`, "mono") +
    sheetRow("holes", s.kind === "template"
      ? (s.holes.length ? s.holes.map((h) => `<code>{${esc(h)}}</code>`).join(" ") : "none")
      : `<code>${esc(s.path.slice(s.scope.length) || "(direct children)")}</code> listing`) +
    sheetRow("words", s.search.terms.map((t) => `<code class="term">${esc(t)}</code>`).join(" ")) +
    sheetRow("order", s.order === null ? "URI order, the floor every node gives" : ORDERS[s.order]) +
    sheetRow("index", index === null
      ? "none named: this node passes it to a scan, which reads each payload's <code>text</code>"
      : `<code>${esc(index)}</code>, served: answered under that declaration and no other`) +
    sheetRow("answers", s.rows === "uris" ? "URIs" : "rows, <code>[uri, payload]</code>") +
    sheetRow("page", s.limit === undefined ? "all of it" : `${s.limit}${s.cursor ? `, after <code>${esc(s.cursor)}</code>` : ""}, then a cursor slot`) +
    sheetRow("door, key u1", admitted
      ? `admits: under <code>${esc(admitted)}</code>`
      : `<span class="no">answers nothing: <code>${esc(s.scope)}</code> is under no root this key reads</span>`);
}

function run() {
  const value = loc.value.trim();
  $("parts").innerHTML = parts(value);
  const verdict = $("verdict");
  let result;
  try {
    result = node.explain(value);
  } catch (e) {
    $("sheet").innerHTML = sheetRow("walls", `<code>${esc(literalScope(value))}</code>`, "mono");
    verdict.dataset.ok = "false";
    verdict.innerHTML = `<b>refused, the whole read · 400 INVALID_URI</b><span>${esc(e.message)}</span>`;
    drawField(null);
    $("answer").textContent = "400 INVALID_URI";
    $("counts").innerHTML = `<span>nothing read: a locator outside the contract never reaches a record</span>`;
    return;
  }
  if (isSearchRefusal(result.payload)) {
    // A well-formed search this node cannot answer now: refused in its own slot.
    let asked = null;
    try { asked = readLocator(withIndex(value, null)); } catch { /* the sheet shows the walls only */ }
    const { code, message } = result.payload.refused;
    $("sheet").innerHTML = (asked ? sheetRow("walls", `<code>${esc(asked.scope)}</code>`, "mono") +
      sheetRow("words", asked.search.terms.map((t) => `<code class="term">${esc(t)}</code>`).join(" ")) : "") +
      sheetRow("index", `<span class="no"><code>${esc(indexAsked(value) ?? "")}</code>, not served here</span>`);
    verdict.dataset.ok = "false";
    verdict.innerHTML = `<b>refused in its own slot · ${esc(code)}</b><span>${esc(message)}. The other locators of the same read still answer.</span>`;
    drawField(null);
    $("answer").textContent = JSON.stringify(result.payload, null, 2);
    $("counts").innerHTML = `<span>nothing read: the refusal is the slot's whole payload, one <code>200</code> over HTTP</span>`;
    return;
  }
  const { asked: s, inside, matched, payload, index } = result;
  $("sheet").innerHTML = sheet(value, s, index);
  verdict.dataset.ok = "true";
  verdict.innerHTML = `<b>accepted</b><span>${matched.length} of ${inside.length} records inside the walls match.</span>`;
  drawField(result);
  $("answer").textContent = formatAnswer(payload);
  $("counts").innerHTML =
    `<span><b>${inside.length}</b> inside the walls</span>` +
    `<span><b>${inside.length}</b> a scan reads</span>` +
    `<span><b>${matched.length}</b> match</span>` +
    (s.order === null
      ? `<span><b>${Math.min(matched.length, (s.limit ?? Infinity) + 1)}</b> an index reads, about</span>`
      : `<span><b>${matched.length}</b> an index reads: a ranked search reads every match before its first row</span>`);
}

function formatAnswer(rows) {
  if (rows.length === 0) return "[]";
  return "[\n" + rows.map((r) => "  " + JSON.stringify(r)).join(",\n") + "\n]";
}

/* ---------------------------------------------------------------- the field */
const field = $("field");
const groups = new Map();
for (const r of corpus) {
  const tail = r.uri.slice(A.length);
  const space = tail.split("/").slice(0, 2).join("/");
  if (!groups.has(space)) groups.set(space, []);
  groups.get(space).push(r);
}
for (const [space, records] of groups) {
  const g = document.createElement("div");
  g.className = "space";
  g.setAttribute("role", "listitem");
  g.innerHTML = `<span class="space-name">${esc(space)}/</span><ul class="cells"></ul>`;
  const ul = g.querySelector("ul");
  for (const r of records) {
    const li = document.createElement("li");
    li.className = "cell";
    li.dataset.uri = r.uri;
    li.tabIndex = 0;
    const tail = r.uri.slice(A.length + space.length + 1);
    li.innerHTML = `<span class="c-id">${esc(tail)}</span><span class="c-text">${r.text === null ? "sealed" : esc(r.text)}</span>`;
    if (r.text === null) li.classList.add("sealed");
    ul.append(li);
  }
  field.append(g);
}
function drawField(result) {
  const inside = new Set(result ? result.inside : []);
  const hit = new Set(result ? result.matched : []);
  for (const li of field.querySelectorAll(".cell")) {
    const u = li.dataset.uri;
    const state = hit.has(u) ? "hit" : inside.has(u) ? "in" : "out";
    li.dataset.state = state;
    li.setAttribute("aria-label", `${u}: ${state === "hit" ? "matches" : state === "in" ? "inside the walls, no match" : "outside the walls"}`);
  }
}

/* ---------------------------------------------------------------- the declaration */
const shown = DECLARATIONS[0];
$("decl").textContent = JSON.stringify(shown, null, 2).replace(/\[\n\s+("[^"\n]*")\n\s+\]/g, "[$1]");
declarationHash(shown).then((hash) => { $("decl-hash").textContent = hash; });
$("node-says").textContent = node.details().search;

/* ---------------------------------------------------------------- omnibar */
// What the key holds: a search locator with its holes bound, and the index it names.
const GRANTS = [
  { app: "notes", declared: "mutable://app/orgs/{org}/{account}/notes/{id}", bound: A + "o/u1/notes/{id}", index: "notes@1", on: true },
  { app: "files", declared: "mutable://app/orgs/{org}/{account}/files/{id}", bound: A + "o/u1/files/{id}", index: "files@1", on: true },
  { app: "org board", declared: "mutable://app/orgs/{org}/shared/{id}", bound: A + "o/shared/{id}", index: "board@1", on: true },
  { app: "shared with her", declared: "mutable://app/orgs/{org}/{from}/shared/{account}/{id}", bound: A + "o/u2/shared/u1/{id}", index: "board@1", on: true },
  { app: "notes, second org", declared: "mutable://app/orgs/{org}/{account}/notes/{id}", bound: A + "p/u1/notes/{id}", index: "notes@1", on: true },
  { app: "tasks", declared: "mutable://app/orgs/{org}/{account}/tasks/{id}", bound: A + "o/u1/tasks/{id}", index: "tasks@1", on: true, note: "an app whose index this node does not serve" },
  { app: "u2's notes", declared: "", bound: A + "o/u2/notes/{id}", index: "notes@1", on: false, forged: true, note: "a locator this key was never granted; try it" },
];
const grantsEl = $("grants");
GRANTS.forEach((g, i) => {
  const label = document.createElement("label");
  label.className = g.forged ? "grant forged" : "grant";
  label.innerHTML = `<input type="checkbox" ${g.on ? "checked" : ""} data-i="${i}">` +
    `<span><b>${esc(g.app)}</b><code>${esc(g.bound.slice(A.length))} · ${esc(g.index)}</code>` +
    `<small>${g.note ? esc(g.note) : `declared <code>${esc(g.declared.replace("mutable://app/", ""))}</code>`}</small></span>`;
  label.querySelector("input").addEventListener("change", (e) => { g.on = e.target.checked; omni(); });
  grantsEl.append(label);
});
$("omni-q").addEventListener("input", omni);

function snippet(text, search) {
  // Client-side highlight with the library's folding: the node sends rows, never highlights.
  return text.replace(/[\p{L}\p{N}]+/gu, (w) => {
    const f = fold(w);
    return search.terms.some((t) => f.startsWith(t)) ? `\u0000${w}\u0001` : w;
  });
}

function omni() {
  const q = $("omni-q").value;
  const on = GRANTS.filter((g) => g.on);
  const locs = on.map((g) => `${g.bound}?search=${encodeURIComponent(q).replace(/%20/g, "+")}&limit=3&format=records&x-search.index=${g.index}`);
  $("omni-call").textContent = on.length
    ? "node.read([\n" + locs.map((l) => `  "${l}"`).join(",\n") + "\n])"
    : "node.read([])";
  let search;
  try { search = parseSearch(q); } catch (e) {
    $("omni-out").innerHTML = `<p class="omni-empty">${esc(e.message)}. That is the caller's grammar: the whole read is refused, 400.</p>`;
    return;
  }
  let refusals = 0;
  const out = on.map((g, i) => {
    const l = locs[i];
    if (!door(l)) {
      return `<div class="group walled"><h4>${esc(g.app)}<span>nothing</span></h4>` +
        `<p>The door answered this one itself, with nothing: its walls, <code>${esc(literalScope(l).slice(A.length))}</code>, are under no root of this key. To the reader a wall and a miss are the same. The search node never saw it.</p></div>`;
    }
    const { payload: slot, matched } = node.explain(l);
    if (isSearchRefusal(slot)) {
      refusals++;
      return `<div class="group refused"><h4>${esc(g.app)}<span>refused · ${esc(slot.refused.code)}</span></h4>` +
        `<p>${esc(slot.refused.message)}.</p></div>`;
    }
    const cursor = slot[slot.length - 1];
    const found = slot.slice(0, -1);
    const items = found.map(([uri, p]) => {
      const html = esc(snippet(p.text, search)).replace(/\u0000/g, "<mark>").replace(/\u0001/g, "</mark>");
      return `<li><span class="o-text">${html}</span><code>${esc(uri.slice(A.length))}</code></li>`;
    }).join("");
    const more = cursor[1].next ? `<p class="more">${matched.length - found.length} more · the next page is the locator in the cursor slot</p>` : "";
    return `<div class="group"><h4>${esc(g.app)}<span>${matched.length ? `${matched.length} found` : "nothing found"}</span></h4>` +
      (items ? `<ul>${items}</ul>` : "") + more + `</div>`;
  });
  const answered = on.length - refusals;
  $("omni-out").innerHTML = (on.length
    ? `<p class="omni-sum">One read, ${on.length} ${on.length === 1 ? "slot" : "slots"}: ${answered} answered${refusals ? `, ${refusals} refused in ${refusals === 1 ? "its" : "their"} own ${refusals === 1 ? "slot" : "slots"}` : ""}.</p>`
    : "") + (out.join("") || `<p class="omni-empty">This key grants nothing, so the omnibar asks nothing.</p>`);
}

/* ---------------------------------------------------------------- fold */
function foldDemo() {
  const text = $("text-in").value;
  const out = $("words");
  let search;
  try { search = parseSearch($("q-in").value); } catch (e) {
    out.innerHTML = `<span class="no">${esc(e.message)}</span>`;
    return;
  }
  const w = words(text);
  const got = new Set(hits(w, search));
  const terms = search.terms.map((t) => {
    const ok = w.some((x) => x.startsWith(t));
    return `<code class="term" data-ok="${ok}">${esc(t)} ${ok ? "✓" : "✗"}</code>`;
  }).join(" ");
  out.innerHTML =
    `<span class="w-label">record words</span><span class="w-list">${w.map((x) => `<code${got.has(x) ? ' class="got"' : ""}>${esc(x)}</code>`).join(" ") || "none"}</span>` +
    `<span class="w-label">search words</span><span class="w-list">${terms}</span>` +
    `<span class="w-label">answer</span><span class="w-list">${matchesWords(w, search) ? "<b>matches</b>" : "<b class=\"no\">no match</b>: every search word must start some record word"}</span>`;
}
$("text-in").addEventListener("input", foldDemo);
$("q-in").addEventListener("input", foldDemo);

/* ---------------------------------------------------------------- charts */
const QUERIES = ["absent", "rare · 4 matches", "dense · page of 20", "medium · page of 20"];
const READ = [
  { key: "s1", name: "scan", v: [5301, 5301, 3363, 2148] },
  { key: "s2", name: "engine", v: [0, 12, 124, 354] },
  { key: "s3", name: "postings", v: [2, 21, 75, 83] },
];
const SCOPE = [
  { key: "s0", name: "one scope for the org", v: [0, 752, 6961, 5205] },
  { key: "s2", name: "scope tokens", v: [0, 12, 124, 354] },
];
const TODAY = 8305;
const fmt = (n) => n.toLocaleString("en-US");
const tip = $("tip");

function barChart(host, series, ref) {
  const W = host.clientWidth || 640;
  const narrow = W < 560;
  const labelW = narrow ? 0 : 150;
  const padR = 52;
  const bh = 14, gap = 2, groupGap = narrow ? 30 : 18, top = 20;
  const groupH = series.length * bh + (series.length - 1) * gap;
  const plotW = W - labelW - padR;
  const max = Math.log10(1 + 10000);
  const x = (v) => labelW + (Math.log10(1 + v) / max) * plotW;
  const H = top + QUERIES.length * (groupH + groupGap) + 6;
  const ticks = [0, 10, 100, 1000, 10000];
  let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Rows read per search, log scale">`;
  for (const t of ticks) {
    svg += `<line class="grid" x1="${x(t)}" x2="${x(t)}" y1="${top - 6}" y2="${H - 4}"/>`;
    svg += `<text class="tick" x="${x(t)}" y="${top - 10}" text-anchor="middle">${t >= 1000 ? t / 1000 + "k" : t}</text>`;
  }
  if (ref) {
    svg += `<line class="ref" x1="${x(ref)}" x2="${x(ref)}" y1="${top - 6}" y2="${H - 4}"/>`;
  }
  QUERIES.forEach((q, qi) => {
    const gy = top + qi * (groupH + groupGap) + (narrow ? 14 : 0);
    if (narrow) svg += `<text class="qlabel" x="0" y="${gy - 5}">${q}</text>`;
    else svg += `<text class="qlabel" x="0" y="${gy + groupH / 2 + 4}">${q}</text>`;
    series.forEach((s, si) => {
      const v = s.v[qi];
      const y = gy + si * (bh + gap);
      const x0 = labelW, x1 = Math.max(x(v), x0 + 2);
      const r = Math.min(4, (x1 - x0) / 2);
      const d = `M${x0},${y}H${x1 - r}Q${x1},${y} ${x1},${y + r}V${y + bh - r}Q${x1},${y + bh} ${x1 - r},${y + bh}H${x0}Z`;
      svg += `<path class="bar ${s.key}" d="${d}" data-tip="${esc(`${s.name} · ${q}: ${fmt(v)} rows`)}"/>`;
      // Long bars carry their value inside, clear of the reference line.
      svg += x1 - x0 > plotW * 0.6
        ? `<text class="val in" x="${x1 - 6}" y="${y + bh - 3}" text-anchor="end">${fmt(v)}</text>`
        : `<text class="val" x="${x1 + 5}" y="${y + bh - 3}">${fmt(v)}</text>`;
      svg += `<rect class="hit" x="${x0}" y="${y - 1}" width="${plotW + padR}" height="${bh + 2}" data-tip="${esc(`${s.name} · ${q}: ${fmt(v)} rows`)}"/>`;
    });
  });
  svg += `</svg>`;
  host.innerHTML = svg;
}

function smallBars(el, rows, unit) {
  const max = Math.max(...rows.map((r) => r.v));
  el.innerHTML = rows.map((r) =>
    `<dt>${r.name}</dt><dd><span class="b ${r.key}" style="width:${Math.max(1.5, (r.v / max) * 100)}%"></span><span class="n">${r.label ?? fmt(r.v) + unit}</span></dd>`
  ).join("");
}

function drawCharts() {
  barChart($("read-plot"), READ, TODAY);
  barChart($("scope-plot"), SCOPE, null);
  smallBars($("writes"), [
    { key: "s1", name: "scan", v: 3, label: "3 · nothing added" },
    { key: "s2", name: "engine", v: 6, label: "6 · +3" },
    { key: "s3", name: "postings", v: 69, label: "69" },
  ], "");
  smallBars($("size"), [
    { key: "s1", name: "scan", v: 11.2, label: "11.2 MB · ×1" },
    { key: "s2", name: "engine", v: 16.4, label: "16.4 MB · ×1.47" },
    { key: "s3", name: "postings", v: 349.5, label: "349.5 MB · ×31" },
  ], "");
}

for (const host of [$("read-plot"), $("scope-plot")]) {
  host.addEventListener("pointermove", (e) => {
    const t = e.target.closest("[data-tip]");
    if (!t) { tip.hidden = true; return; }
    const box = host.closest("figure").getBoundingClientRect();
    tip.textContent = t.dataset.tip;
    tip.hidden = false;
    host.closest("figure").append(tip);
    tip.style.left = `${Math.min(e.clientX - box.left + 12, box.width - tip.offsetWidth - 4)}px`;
    tip.style.top = `${e.clientY - box.top + 14}px`;
  });
  host.addEventListener("pointerleave", () => { tip.hidden = true; });
}

function table() {
  const head = `<thead><tr><th scope="col">search</th><th scope="col">scan</th><th scope="col">engine, one scope</th><th scope="col">engine, scope tokens</th><th scope="col">postings</th></tr></thead>`;
  const body = QUERIES.map((q, i) =>
    `<tr><th scope="row">${q}</th><td>${fmt(READ[0].v[i])}</td><td>${fmt(SCOPE[0].v[i])}</td><td>${fmt(READ[1].v[i])}</td><td>${fmt(READ[2].v[i])}</td></tr>`
  ).join("") +
    `<tr><th scope="row">rows written per new record</th><td>3</td><td>6</td><td>6</td><td>69</td></tr>` +
    `<tr><th scope="row">database size</th><td>11.2 MB</td><td>16.4 MB</td><td>16.4 MB</td><td>349.5 MB</td></tr>`;
  $("table").innerHTML = head + `<tbody>${body}</tbody>`;
}

let resizeRaf = 0;
new ResizeObserver(() => {
  cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(drawCharts);
}).observe($("read-viz"));

table();
drawCharts();
run();
omni();
foldDemo();
