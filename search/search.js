// search.js: the /search page. Everything it shows is computed by core.js,
// the same rule the library runs.
import { compareUris, fold, hits, literalScope, matchesWords, parseSearch, readLocator, words } from "/search/core.js";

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

/* ---------------------------------------------------------------- corpus */
const A = "mutable://app/orgs/";
const SEALED = null;
const corpus = [
  ["o/u1/notes/1", "Roof repair quote from Rafael"],
  ["o/u1/notes/2", "Presupuesto de la cocina: azulejos y fregadero"],
  ["o/u1/notes/3", "Call José about the roof gutter"],
  ["o/u1/notes/4", "Reunião às 14h com a equipe"],
  ["o/u1/notes/5", "Grocery list: café, pão, leite"],
  ["o/u1/notes/6", "Ideas for the garden in spring"],
  ["o/u1/notes/7", SEALED],
  ["o/u1/notes/8", "Rooftop dinner photos to sort"],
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
].map(([tail, text]) => ({ uri: A + tail, text, words: text === null ? [] : words(text) }))
  .sort((a, b) => compareUris(a.uri, b.uri));

/** The rows a search locator answers, as the contract says, plus what it read. */
function answer(loc) {
  const s = readLocator(loc);
  const inside = corpus.filter((r) => r.uri.startsWith(s.scope) && s.inScope(r.uri));
  const matched = inside.filter((r) => r.text !== null && matchesWords(r.words, s.search));
  const after = s.cursor === undefined ? matched : matched.filter((r) => compareUris(r.uri, s.cursor) > 0);
  const page = s.limit === undefined ? after : after.slice(0, s.limit);
  const rows = page.map((r) => (s.rows === "uris" ? r.uri : [r.uri, { text: r.text }]));
  if (s.limit !== undefined) {
    const last = page.length ? page[page.length - 1].uri : null;
    const mark = loc.indexOf("?");
    const params = new URLSearchParams(loc.slice(mark + 1));
    if (last !== null) params.set("cursor", last); else params.delete("cursor");
    const next = last !== null && after.length > s.limit ? last : null;
    rows.push([`${loc.slice(0, mark)}?${params}`, { next }]);
  }
  return { s, inside, matched, page, rows };
}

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
  ["a hole where the owner goes", A + "o/{account}/notes/{id}?search=roof"],
  ["u1* reaches u10", A + "o/u1*/notes/*?fn=ls&search=roof"],
  ["an empty search", A + "o/u1/notes/{id}?search="],
  ["nine words", A + "o/u1/notes/{id}?search=a b c d e f g h i"],
  ["sorted", A + "o/u1/notes/{id}?search=roof&sortBy=uri"],
  ["a single record", A + "o/u1/notes/1?search=roof"],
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

function run() {
  const value = loc.value.trim();
  $("parts").innerHTML = parts(value);
  const verdict = $("verdict");
  let result;
  try {
    result = answer(value);
  } catch (e) {
    $("sheet").innerHTML = sheetRow("walls", `<code>${esc(literalScope(value))}</code>`, "mono");
    verdict.dataset.ok = "false";
    verdict.innerHTML = `<b>refused · 400 INVALID_URI</b><span>${esc(e.message)}</span>`;
    drawField(null);
    $("answer").textContent = "400 INVALID_URI";
    $("counts").innerHTML = `<span>nothing read: a refused locator never reaches a record</span>`;
    return;
  }
  const { s, inside, matched, rows } = result;
  const admitted = door(value);
  $("sheet").innerHTML =
    sheetRow("walls", `<code>${esc(s.scope)}</code>`, "mono") +
    sheetRow("holes", s.kind === "template"
      ? (s.holes.length ? s.holes.map((h) => `<code>{${esc(h)}}</code>`).join(" ") : "none")
      : `<code>${esc(s.path.slice(s.scope.length) || "(direct children)")}</code> listing`) +
    sheetRow("words", s.search.terms.map((t) => `<code class="term">${esc(t)}</code>`).join(" ")) +
    sheetRow("answers", s.rows === "uris" ? "URIs" : "rows, <code>[uri, payload]</code>") +
    sheetRow("page", s.limit === undefined ? "all of it" : `${s.limit}${s.cursor ? `, after <code>${esc(s.cursor)}</code>` : ""}, then a cursor slot`) +
    sheetRow("door, key u1", admitted
      ? `admits: under <code>${esc(admitted)}</code>`
      : `<span class="no">refuses: <code>${esc(s.scope)}</code> is not under a root this key reads</span>`);
  verdict.dataset.ok = "true";
  verdict.innerHTML = `<b>accepted</b><span>${matched.length} of ${inside.length} records inside the walls match.</span>`;
  drawField(result);
  $("answer").textContent = formatAnswer(rows);
  $("counts").innerHTML =
    `<span><b>${inside.length}</b> inside the walls</span>` +
    `<span><b>${inside.length}</b> a scan reads</span>` +
    `<span><b>${matched.length}</b> match</span>` +
    `<span><b>${Math.min(matched.length, (s.limit ?? Infinity) + 1)}</b> an index reads, about</span>`;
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
  const inside = new Set(result ? result.inside.map((r) => r.uri) : []);
  const hit = new Set(result ? result.matched.map((r) => r.uri) : []);
  for (const li of field.querySelectorAll(".cell")) {
    const u = li.dataset.uri;
    const state = hit.has(u) ? "hit" : inside.has(u) ? "in" : "out";
    li.dataset.state = state;
    li.setAttribute("aria-label", `${u}: ${state === "hit" ? "matches" : state === "in" ? "inside the walls, no match" : "outside the walls"}`);
  }
}

/* ---------------------------------------------------------------- omnibar */
const GRANTS = [
  { app: "notes", declared: "mutable://app/orgs/{org}/{account}/notes/{id}", bound: A + "o/u1/notes/{id}", on: true },
  { app: "files", declared: "mutable://app/orgs/{org}/{account}/files/{id}", bound: A + "o/u1/files/{id}", on: true },
  { app: "org board", declared: "mutable://app/orgs/{org}/shared/{id}", bound: A + "o/shared/{id}", on: true },
  { app: "shared with her", declared: "mutable://app/orgs/{org}/{from}/shared/{account}/{id}", bound: A + "o/u2/shared/u1/{id}", on: true },
  { app: "notes, second org", declared: "mutable://app/orgs/{org}/{account}/notes/{id}", bound: A + "p/u1/notes/{id}", on: true },
  { app: "u2's notes", declared: "not granted to this key", bound: A + "o/u2/notes/{id}", on: false, forged: true },
];
const grantsEl = $("grants");
GRANTS.forEach((g, i) => {
  const label = document.createElement("label");
  label.className = g.forged ? "grant forged" : "grant";
  label.innerHTML = `<input type="checkbox" ${g.on ? "checked" : ""} data-i="${i}">` +
    `<span><b>${esc(g.app)}</b><code>${esc(g.bound.slice(A.length))}</code>` +
    `<small>${g.forged ? "a locator this key was never granted; try it" : `declared <code>${esc(g.declared.replace("mutable://app/", ""))}</code>`}</small></span>`;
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
  const locs = on.map((g) => `${g.bound}?search=${encodeURIComponent(q).replace(/%20/g, "+")}&limit=3&format=records`);
  $("omni-call").textContent = on.length
    ? "node.read([\n" + locs.map((l) => `  "${l.slice(A.length - "mutable://app/orgs/".length)}"`).join(",\n") + "\n])"
    : "node.read([])";
  let search;
  try { search = parseSearch(q); } catch (e) {
    $("omni-out").innerHTML = `<p class="omni-empty">${esc(e.message)}. Every locator would answer 400.</p>`;
    return;
  }
  const out = on.map((g, i) => {
    const l = locs[i];
    if (!door(l)) {
      return `<div class="group refused"><h4>${esc(g.app)}<span>403 at the door</span></h4>` +
        `<p>Its walls, <code>${esc(literalScope(l).slice(A.length))}</code>, are under no root of this key. The search node never sees it.</p></div>`;
    }
    const { rows, matched } = answer(l);
    const slot = rows[rows.length - 1];
    const found = rows.slice(0, -1);
    const items = found.map(([uri, p]) => {
      const html = esc(snippet(p.text, search)).replace(/\u0000/g, "<mark>").replace(/\u0001/g, "</mark>");
      return `<li><span class="o-text">${html}</span><code>${esc(uri.slice(A.length))}</code></li>`;
    }).join("");
    const more = slot[1].next ? `<p class="more">${matched.length - found.length} more · next page from the cursor slot</p>` : "";
    return `<div class="group"><h4>${esc(g.app)}<span>${matched.length ? `${matched.length} found` : "nothing found"}</span></h4>` +
      (items ? `<ul>${items}</ul>` : "") + more + `</div>`;
  });
  $("omni-out").innerHTML = out.join("") || `<p class="omni-empty">This key grants nothing, so the omnibar asks nothing.</p>`;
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
