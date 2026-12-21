/**
 * Regenerates /learn/learn.md, the ladder as text for agents, from the two
 * sources the pages themselves use: manifest.json and rungs.js.
 *
 *   deno run -A learn/build.ts
 *
 * The site has no build step. This is an authoring script: run it when a
 * rung or the manifest changes and commit what it writes.
 */

// rungs.js builds a few strings from the page's address.
(globalThis as { location?: unknown }).location ??= { origin: "https://b3nd.org", search: "", hash: "", hostname: "b3nd.org" };

const here = new URL(".", import.meta.url);
const manifest = JSON.parse(await Deno.readTextFile(new URL("manifest.json", here)));
const { RUNGS } = await import(new URL("rungs.js", here).href);

// A stand-in for the context a step gets in the browser, so each step can
// print the call it makes. Angle brackets mark what the reader fills in.
const ctx = {
  space: "<space>",
  memo: {},
  address: "<node address>",
  meta: { id: "<node>", transport: "http", name: "node" },
  ref: "<node>",
  status: {
    details: {
      templates: {},
      retract: { scheme: "retract" },
      // The indexes a node in the manifest serves, so a step can name one.
      indexes: manifest.nodes.flatMap((n: { search?: { declarations: { name: string; version: number }[] } }) =>
        (n.search?.declarations ?? []).map((d) => `${d.name}@${d.version}`)
      ),
    },
    resources: { receive: ["**"] },
  },
  others: [{ meta: { id: "<another node>", name: "another node" } }],
  serves: () => true,
};

const lines: string[] = [];
const say = (...text: string[]) => lines.push(...text, "");

say(
  "# Learn b3nd: the ladder of digital capabilities",
  "This file is the text form of https://b3nd.org/learn/ and is written for agents. It is generated from `manifest.json` and `rungs.js`; the pages run the same steps.",
);
say(
  "## The model",
  "A node is anything that answers four functions:",
  "```\nreceive(outputs)          -> one { accepted, error? } per output\nread(locators)            -> one [locator, payload] per locator\nobserve(locators, signal) -> a stream of batches of URIs that changed\nstatus()                  -> what the node is and what it serves\n```",
  "An output is `[uri, payload]`. Payloads are bytes; an application that speaks JSON encodes once at its own edge. A miss on `read` is a payload of `null`, not an error. There is no delete: removal is an agreement between a caller and a node, sent through `receive`.",
  "Listing is a locator: `<prefix>/?fn=ls&format=uris` (direct children) or `?fn=find&format=uris` (everything under the prefix).",
  "A search is a locator too, on a node that says in its status that it answers one: `<template or listing>?search=<words>&limit=N`. A node that does not refuses the parameter. The architecture is at https://b3nd.org/search/ (text form: https://b3nd.org/search/search.md); it is on branches of the b3nd packages and not released.",
);
say(
  "## Where things live",
  `${manifest.naming.about} A node is named \`${manifest.naming.pattern}\` and, when it is on the network, answers at \`https://${manifest.naming.host}\`.`,
  `- interface: ${manifest.naming.interface}\n- backend: ${manifest.naming.backend}\n- env: ${manifest.naming.env}`,
  `A lesson is a rung: \`https://b3nd.org${manifest.naming.lesson}\`. ${manifest.rig.about} It starts connected to \`${manifest.rig.starts}\`. ${manifest.rig.open}`,
  `${manifest.space.about} Every address a visitor writes has the form \`${manifest.space.uri}\`.`,
);
say("## The nodes", "Addresses change; read them from `/learn/manifest.json`, and ask each node's `GET /api/v1/status` what it serves.");
for (const node of manifest.nodes) {
  say(
    `### \`${node.id}\` (${node.name})`,
    node.about,
    `- address: ${node.addresses[0] ?? "none; it runs in the page"}\n- payloads: ${node.payloads}\n- runs on: ${node.runtime}\n- stores in: ${node.store}\n- built from: ${node.implementation}\n- source: ${node.source}` +
      (node.deploy ? `\n- deploy your own: ${node.deploy}` : "") +
      `\n- limits: ${node.limits}` +
      (node.search ? `\n- search: ${node.search.about}` : ""),
  );
  for (const declaration of node.search?.declarations ?? []) {
    say("```json\n" + JSON.stringify(declaration, null, 2) + "\n```");
  }
}
say(
  "## A first program",
  "```js\nimport { httpPin, toBytes, fromBytes } from \"https://b3nd.org/learn/lib/pin.js\";\n\nconst node = httpPin(\"<node address>\");\nconst mine = \"mutable://open/learn/\" + crypto.randomUUID().slice(0, 8);\n\nawait node.receive([[mine + \"/moments/1\", toBytes({ text: \"hello\" })]]);\nconst [[, payload]] = await node.read([mine + \"/moments/1\"]);\nconsole.log(fromBytes(payload).text);\n```",
);
say("## The ladder", "People take up digital capabilities in roughly this order. Each rung lists what a node must offer for it and the calls its steps make.");
manifest.rungs.forEach((rung: { id: string; title: string; line: string; needs: Record<string, unknown> }, i: number) => {
  const doc = RUNGS[rung.id];
  const needs = [
    ...((rung.needs.schemes as string[] | undefined) ?? []).map((s) => `\`${s}://\``),
    ...((rung.needs.fns as string[] | undefined) ?? []).map((f) => `\`fn=${f}\``),
    ...(rung.needs.search ? ["`?search=`"] : []),
    ...(rung.needs.network ? ["a node reached over the network"] : []),
  ];
  say(
    `### ${i + 1}. ${rung.title}`,
    rung.line,
    `- people: ${doc.people}\n- sold today as: ${doc.sold}\n- on b3nd: ${doc.how}\n- a node must offer: ${needs.join(", ")}` +
      (doc.more ? `\n- more: https://b3nd.org${doc.more.href} (${doc.more.text})` : ""),
  );
  doc.steps.forEach((step: { title: string; code: (c: unknown) => string }, j: number) => {
    say(`${j + 1}. ${step.title}`, "```\n" + step.code(ctx) + "\n```");
  });
});

await Deno.writeTextFile(new URL("learn.md", here), lines.join("\n").trimEnd() + "\n");
console.log(`wrote learn.md (${lines.join("\n").length} characters)`);
