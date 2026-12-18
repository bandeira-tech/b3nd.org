/**
 * Regenerates /protocol/index.html from the two markdown sources.
 *
 *   deno run -A protocol/build.ts \
 *     ../b3nd-core/docs/protocol.md ../b3nd-move/docs/http-binding.md \
 *     ../b3nd-move/docs/build-an-app.md ../b3nd-move/docs/mcp-notes.md
 *
 * The site has no build step. This is an authoring script: run it when
 * the markdown changes and commit the HTML it writes. The markdown in
 * b3nd-core and b3nd-move stays the source of truth.
 */
import { marked } from "npm:marked@12";

const [protocolPath, bindingPath, ...more] = Deno.args;
if (!protocolPath || !bindingPath) {
  console.error("usage: build.ts <protocol.md> <http-binding.md>");
  Deno.exit(2);
}

const slug = (s: string) =>
  s.toLowerCase().replace(/<[^>]+>/g, "").replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

interface Part {
  id: string;
  title: string;
  html: string;
  toc: { id: string; text: string }[];
}

function render(path: string, id: string): Part {
  let md = Deno.readTextFileSync(path);
  const title = (md.match(/^# (.+)$/m)?.[1] ?? id).trim();
  md = md.replace(/^# .+\n/, "");
  // Cross-document links point at files that do not exist on the site.
  md = md.replace(/\[([^\]]+)\]\(\.\.?\/[^)]+\)/g, "$1");
  const toc: Part["toc"] = [];
  let html = marked.parse(md, { gfm: true }) as string;
  html = html.replace(/<h2>(.*?)<\/h2>/g, (_m, inner) => {
    const hid = `${id}-${slug(inner)}`;
    toc.push({ id: hid, text: inner.replace(/<[^>]+>/g, "") });
    return `<h2 id="${hid}"><a href="#${hid}">${inner}</a></h2>`;
  });
  html = html.replace(/<h3>(.*?)<\/h3>/g, (_m, inner) => {
    const hid = `${id}-${slug(inner)}`;
    return `<h3 id="${hid}">${inner}</h3>`;
  });
  html = html.replace(/<table>/g, '<div class="table"><table>')
    .replace(/<\/table>/g, "</table></div>");
  return { id, title, html, toc };
}

const parts = [render(protocolPath, "protocol"), render(bindingPath, "http")];
for (const path of more) {
  // An id from the file name: build-an-app.md → build-an-app
  parts.push(render(path, path.split("/").pop()!.replace(/\.md$/, "")));
}
const nav = parts.map((p) =>
  `<p class="toc-part"><a href="#${p.id}">${p.title}</a></p><ol>` +
  p.toc.map((t) => `<li><a href="#${t.id}">${t.text}</a></li>`).join("") +
  `</ol>`
).join("");
const body = parts.map((p) =>
  `<article id="${p.id}"><h1>${p.title}</h1>${p.html}</article>`
).join("\n");

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#050807" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#FFFCF8" media="(prefers-color-scheme: light)">
<title>b3nd · the protocol, draft 0</title>
<meta name="description" content="The b3nd protocol and its HTTP binding, written down precisely enough to reimplement: two shapes, four operations, and what goes on the wire.">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='12' fill='%23050807'/%3E%3Ctext x='32' y='48' font-family='American Typewriter,serif' font-size='52' text-anchor='middle' fill='%2339FF88'%3E3%3C/text%3E%3C/svg%3E">
<link rel="canonical" href="https://b3nd.org/protocol/">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/brand/b3nd.css">
<script defer src="/brand/b3nd.js"></script>
<script>try{var m=localStorage.getItem("b3nd.mode");if(m)document.documentElement.dataset.mode=m}catch(e){}</script>
<style>
:root{
  --black:#050807;--white:#FFFCF8;--green:#39FF88;--pink:#FF3FB7;--pink-deep:#B30880;
  --mono:"JetBrains Mono",ui-monospace,"SFMono-Regular",monospace;
  --sans:"Inter",system-ui,-apple-system,sans-serif;--b3nd-prose:var(--sans);
  --bg:var(--black);--ink:var(--white);--accent:var(--green);
}
@media (prefers-color-scheme: light){:root:not([data-mode="dark"]){
  --bg:var(--white);--ink:var(--black);--accent:color-mix(in srgb,var(--pink-deep),var(--black) 12%);
}}
html[data-mode="light"]{--bg:var(--white);--ink:var(--black);--accent:color-mix(in srgb,var(--pink-deep),var(--black) 12%)}
html[data-mode="dark"]{--bg:var(--black);--ink:var(--white);--accent:var(--green)}
:root{
  --ink-dim:color-mix(in srgb,var(--ink) 66%,var(--bg) 34%);
  --ink-mute:color-mix(in srgb,var(--ink) 52%,var(--bg) 48%);
  --panel:color-mix(in srgb,var(--bg) 93%,var(--ink) 7%);
  --rule:color-mix(in srgb,var(--bg) 85%,var(--ink) 15%);
}
*{box-sizing:border-box}
html{scroll-behavior:smooth;scroll-padding-top:72px}
body{margin:0;background:var(--bg);color:var(--ink);font:400 16px/1.65 var(--sans);-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration-color:var(--rule);text-underline-offset:3px}
a:hover{text-decoration-color:var(--accent)}
.top{position:sticky;top:0;z-index:5;display:flex;gap:16px;align-items:center;padding:12px clamp(16px,4vw,40px);
  background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:blur(10px);border-bottom:1px solid var(--rule);
  font:500 12px/1 var(--mono);letter-spacing:.04em}
.top .brand{font:400 20px/1 var(--sans);text-decoration:none;padding-bottom:.35em}
.top .crumb{color:var(--ink-mute)}
.top .spacer{flex:1}
.top a.link{color:var(--ink-dim);text-decoration:none;padding:8px 2px}
.top a.link:hover{color:var(--accent)}
.top button{font:inherit;color:var(--ink-dim);background:none;border:1px solid var(--rule);border-radius:8px;padding:7px 10px;cursor:pointer}
.top button:hover{color:var(--ink);border-color:var(--ink-mute)}
.wrap{display:grid;grid-template-columns:minmax(0,1fr);gap:48px;max-width:1120px;margin:0 auto;padding:40px clamp(16px,4vw,40px) 96px}
@media (min-width:960px){.wrap{grid-template-columns:240px minmax(0,1fr)}}
nav.toc{font:400 13px/1.5 var(--sans);color:var(--ink-dim)}
@media (min-width:960px){nav.toc{position:sticky;top:76px;align-self:start;max-height:calc(100vh - 100px);overflow:auto}}
nav.toc .toc-part{margin:0 0 6px;font:500 11px/1.4 var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--ink-mute)}
nav.toc ol{list-style:none;margin:0 0 24px;padding:0}
nav.toc li{margin:4px 0}
nav.toc a{text-decoration:none}
nav.toc a:hover{color:var(--accent)}
.lede{max-width:68ch;margin:0 0 40px;padding:20px 22px;border:1px solid var(--rule);border-radius:14px;background:var(--panel);color:var(--ink-dim)}
.lede strong{color:var(--ink);font-weight:500}
.lede code{white-space:nowrap}
article{max-width:74ch}
article + article{margin-top:96px;padding-top:56px;border-top:1px solid var(--rule)}
h1{font:300 clamp(30px,5vw,44px)/1.12 var(--sans);letter-spacing:-.02em;margin:0 0 28px}
h2{font:500 21px/1.3 var(--sans);letter-spacing:-.01em;margin:56px 0 14px}
h2 a{text-decoration:none}
h3{font:600 15px/1.4 var(--sans);margin:32px 0 10px}
p,li{color:var(--ink-dim)}
p strong,li strong{color:var(--ink);font-weight:600}
ul,ol{padding-left:22px}
li{margin:6px 0}
code{font:400 .88em/1.5 var(--mono);background:var(--panel);border:1px solid var(--rule);border-radius:5px;padding:1px 5px;color:var(--ink)}
pre{background:var(--panel);border:1px solid var(--rule);border-radius:12px;padding:16px 18px;overflow:auto;margin:18px 0}
pre code{background:none;border:0;padding:0;font-size:13px;line-height:1.6}
.table{overflow-x:auto;margin:18px 0;border:1px solid var(--rule);border-radius:12px}
table{border-collapse:collapse;width:100%;font-size:14px}
th,td{text-align:left;vertical-align:top;padding:10px 14px;border-bottom:1px solid var(--rule)}
tr:last-child td{border-bottom:0}
th{font:500 11px/1.4 var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--ink-mute);background:var(--panel)}
td{color:var(--ink-dim)}
td:first-child code{white-space:nowrap}
th:last-child,td:last-child{min-width:260px}
blockquote{margin:18px 0;padding:2px 18px;border-left:2px solid var(--accent);color:var(--ink-dim)}
footer{max-width:1120px;margin:0 auto;padding:28px clamp(16px,4vw,40px) 64px;border-top:1px solid var(--rule);color:var(--ink-mute);font:400 13px/1.6 var(--sans)}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
</style>
</head>
<body>
<header class="top">
  <a class="brand" href="/" aria-label="b3nd home"><b-3>b3nd</b-3></a>
  <span class="crumb">protocol · draft 0</span>
  <span class="spacer"></span>
  <a class="link" href="/demo/">demo</a>
  <a class="link" href="https://github.com/bandeira-tech">source</a>
  <button type="button" id="mode" aria-label="Switch between light and dark">light / dark</button>
</header>
<div class="wrap">
  <nav class="toc" aria-label="Contents">${nav}</nav>
  <main>
    <div class="lede">
      <p><strong>Two shapes and four operations.</strong> An output is <code>[uri, payload]</code>. A node is anything that answers <code>receive</code>, <code>read</code>, <code>observe</code> and <code>status</code>. This page is everything two independent implementations have to agree on.</p>
      <p>It is a draft, written from the running code. The <a href="/demo/">demo</a> on this site talks to a node that was written from this page alone, and both that node and the reference node pass the same black-box checks.</p>
    </div>
    ${body}
  </main>
</div>
<footer>
  Sources: <code>b3nd-core/docs/protocol.md</code> and <code>b3nd-move/docs/http-binding.md</code>. This page is generated from them; if they differ, the markdown is right.
</footer>
<script>
document.getElementById("mode").addEventListener("click",function(){
  var r=document.documentElement,dark=r.dataset.mode?r.dataset.mode==="dark":!matchMedia("(prefers-color-scheme: light)").matches;
  r.dataset.mode=dark?"light":"dark";try{localStorage.setItem("b3nd.mode",r.dataset.mode)}catch(e){}
});
</script>
</body>
</html>
`;

const out = new URL("./index.html", import.meta.url);
Deno.writeTextFileSync(out, page);
console.log(`wrote ${out.pathname} (${page.length} bytes)`);
