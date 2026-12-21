// rungs.js: the ladder, as documents you can run.
//
// Each rung is a short text and a few steps. A step shows the call it is
// about to make and then makes it through the rig, against whichever node
// the rig is connected to. A step
// gets a context:
//
//   ctx.node      the node (receive, read), with every call shown in the log
//   ctx.status    what the node said about itself
//   ctx.meta      the node's entry in manifest.json
//   ctx.ref       its id there, or null for a node at an address the visitor gave
//   ctx.space     the visitor's space id
//   ctx.memo      small notes kept between steps (addresses just written)
//   ctx.value     what the visitor typed into the step's field, if it has one
//   ctx.others    the other nodes that are answering: [{ meta, node }]
//   ctx.fresh()   a second client to the same node that shares nothing
//
// and answers { ok, summary, rows?: [[label, value]], show?: Node }.
//
// A rung may also carry `more: { href, text }`: where its subject is written
// up at length.

import { baseOf, el, freshId, fromBytes, hex, lessonUrl, plural, sameBytes, shortHash, stamp, toBytes, today } from "./core.js";
import { copyPrefix } from "./lib/move.js";
import { matcher, plan } from "./lib/template.js";
import { isSearchRefusal } from "../search/core.js";

const utf8 = new TextEncoder();
const text = (bytes) => new TextDecoder().decode(bytes);
const B = (ctx, scheme) => baseOf(ctx.space, scheme);
const short = (uri) => uri.replace(/^mutable:\/\/open\/learn\/[a-z0-9]+\//, "").replace(/^([a-z]+):\/\/open\/learn\/[a-z0-9]+\//, "$1: ");
const allAccepted = (results) => results.every((r) => r?.accepted);
const firstRefusal = (results) => results.find((r) => !r?.accepted)?.error ?? "the node refused it";
const answer = (results, good) =>
  allAccepted(results) ? { ok: true, summary: good } : { ok: false, summary: `Refused: ${firstRefusal(results)}` };

async function list(ctx, prefix, fn = "ls", node = ctx.node) {
  const [[, uris]] = await node.read([`${prefix}?fn=${fn}&format=uris`]);
  return Array.isArray(uris) ? uris : [];
}

/** Something to point at, change or copy: the last moment, or a new one. */
async function aMoment(ctx) {
  if (ctx.memo.moment) {
    const [[, held]] = await ctx.node.read([ctx.memo.moment]);
    if (held instanceof Uint8Array) return ctx.memo.moment;
  }
  const uri = `${B(ctx)}/moments/${stamp()}`;
  await ctx.node.receive([[uri, toBytes({ text: "Coffee with Ana at the corner place", at: new Date().toISOString() })]]);
  ctx.memo.moment = uri;
  return uri;
}

// Four sample notes to look through. Each carries its own time, days back
// from today, so "recent" has something to go by.
const FIND_NOTES = [
  ["1", "Dentist on Tuesday at nine", 3],
  ["2", "Call José about the roof gutter", 2],
  ["3", "Roof repair quote: three options", 1],
  ["4", "Rooftop dinner on Friday, bring bread", 0],
];
const findNotes = (ctx) =>
  FIND_NOTES.map(([id, said, days]) => [
    `${B(ctx)}/notes/${id}`,
    toBytes({ text: said, at: `${today(days)}T09:00:00.000Z`, sample: true }),
  ]);

/** The sample notes, written if the first of them is not there. */
async function someNotes(ctx) {
  const [[, held]] = await ctx.node.read([`${B(ctx)}/notes/1`]);
  if (!(held instanceof Uint8Array)) await ctx.node.receive(findNotes(ctx));
}

/** A read whose refusal comes back in the node's own words instead of thrown. */
async function asking(node, locators) {
  try {
    return { slots: await node.read(locators) };
  } catch (error) {
    return { refused: String(error?.message ?? error) };
  }
}

/** A search slot, said briefly: how many it found, or why it was refused. */
const slotSays = (payload) =>
  Array.isArray(payload)
    ? `answered: ${plural(payload.length, "uri")}`
    : isSearchRefusal(payload)
    ? `refused: ${payload.refused.code}`
    : "something this step did not expect";

/** An index the node does not serve: the version after one it does. */
function unservedIndex(ctx) {
  const served = ctx.status.details?.indexes ?? [];
  const [name, version] = (served[0] ?? "").split("@");
  if (!name || !/^\d+$/.test(version ?? "")) return null;
  let next = Number(version) + 1;
  while (served.includes(`${name}@${next}`)) next++;
  return `${name}@${next}`;
}

/**
 * A link that opens a space on the node the rig is connected to. Only the
 * manifest's nodes can be named in a link: a page never connects to an
 * address because a link said so.
 */
const sameSpaceLink = (ctx, space) => ctx.ref ? `${lessonUrl("access", ctx.ref)}#space=${space}` : null;

/** How this node and its callers agreed to take an output back, if at all. */
function retraction(ctx) {
  if (ctx.meta.transport === "in-process") return (uri) => [uri, null];
  const scheme = ctx.status.details?.retract?.scheme;
  return scheme ? (uri) => [uri.replace(/^[^:]+:/, `${scheme}:`), toBytes("taken back")] : null;
}

const drawing = (seed) => {
  const n = [...seed].map((c) => c.charCodeAt(0));
  const dots = n.slice(0, 6).map((v, i) =>
    `<circle cx="${20 + ((v * 7 + i * 31) % 160)}" cy="${20 + ((v * 13 + i * 17) % 80)}" r="${6 + (v % 14)}" fill="none" stroke="currentColor" stroke-width="2"/>`
  ).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120" width="200" height="120" color="#B30880">${dots}</svg>`;
};

export const RUNGS = {
  capture: {
    people: "It starts with writing something down: a moment, a thought, a number read off a scale. The first digital capability is having somewhere to put it.",
    sold: "Notes apps, voice memos, the camera roll.",
    how: "A moment is one output. Its address says where it belongs, and its payload is whatever you wrote. Storing it is one call.",
    steps: [
      {
        id: "write",
        title: "Write a moment",
        field: { label: "What happened", value: "Coffee with Ana at the corner place" },
        code: (ctx) => `receive([["${B(ctx)}/moments/<time>", bytes({ text, at })]])`,
        async run(ctx) {
          const uri = `${B(ctx)}/moments/${stamp()}`;
          const results = await ctx.node.receive([[uri, toBytes({ text: ctx.value, at: new Date().toISOString() })]]);
          if (allAccepted(results)) ctx.memo.moment = uri;
          return { ...answer(results, "The node accepted it."), rows: [["address", uri]] };
        },
      },
      {
        id: "read",
        title: "Read it back",
        code: (ctx) => `read(["${ctx.memo.moment ?? `${B(ctx)}/moments/<time>`}"])`,
        async run(ctx) {
          const uri = await aMoment(ctx);
          const [[, payload]] = await ctx.node.read([uri]);
          const note = fromBytes(payload);
          return note
            ? { ok: true, summary: "The same bytes came back.", rows: [["text", note.text], ["at", note.at]] }
            : { ok: false, summary: "The node answered a miss." };
        },
      },
      {
        id: "list",
        title: "List what you have",
        code: (ctx) => `read(["${B(ctx)}/moments/?fn=ls&format=uris"])`,
        async run(ctx) {
          const uris = await list(ctx, `${B(ctx)}/moments/`);
          return { ok: true, summary: `${plural(uris.length, "moment")} in your space.`, rows: uris.slice(-5).map((u) => ["", short(u)]) };
        },
      },
    ],
  },

  create: {
    people: "Next comes making things: a page of text, a drawing, a recording. Content is bytes someone shaped on purpose.",
    sold: "Document editors, drawing tools, photo and video apps.",
    how: "The node does not need to understand content to hold it. Text and an image are both bytes at an address, and they come back exactly as sent.",
    steps: [
      {
        id: "page",
        title: "Write a page",
        field: { label: "Markdown", value: "# Saturday\n\nThings I want to remember from the market.", area: true },
        code: (ctx) => `receive([["${B(ctx)}/pages/saturday.md", utf8(markdown)]])`,
        async run(ctx) {
          const uri = `${B(ctx)}/pages/saturday.md`;
          const results = await ctx.node.receive([[uri, utf8.encode(ctx.value)]]);
          ctx.memo.page = uri;
          ctx.memo.pageText = ctx.value;
          return { ...answer(results, `Stored ${plural(utf8.encode(ctx.value).length, "byte")} of text.`), rows: [["address", uri]] };
        },
      },
      {
        id: "drawing",
        title: "Make a drawing",
        code: (ctx) => `receive([["${B(ctx)}/drawings/circles.svg", utf8(svg)]])`,
        async run(ctx) {
          const uri = `${B(ctx)}/drawings/circles.svg`;
          const bytes = utf8.encode(drawing(ctx.space));
          const results = await ctx.node.receive([[uri, bytes]]);
          ctx.memo.drawing = uri;
          return { ...answer(results, `Stored a drawing, ${plural(bytes.length, "byte")}.`), rows: [["address", uri]] };
        },
      },
      {
        id: "back",
        title: "Read both back, byte for byte",
        code: (ctx) => `read(["…/pages/saturday.md", "…/drawings/circles.svg"])`,
        async run(ctx) {
          const page = ctx.memo.page ?? `${B(ctx)}/pages/saturday.md`;
          const art = ctx.memo.drawing ?? `${B(ctx)}/drawings/circles.svg`;
          const [[, a], [, b]] = await ctx.node.read([page, art]);
          if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) {
            return { ok: false, summary: "One of them is not there yet. Run the two steps above first." };
          }
          const same = sameBytes(b, utf8.encode(drawing(ctx.space))) &&
            (ctx.memo.pageText === undefined || text(a) === ctx.memo.pageText);
          const img = el("img", { alt: "The drawing, rendered from the bytes the node returned", width: 200, height: 120 });
          img.src = URL.createObjectURL(new Blob([b], { type: "image/svg+xml" }));
          return {
            ok: same,
            summary: same ? "Both came back identical to what was sent." : "The bytes differ from what was sent.",
            rows: [["page", `${a.length} bytes`], ["drawing", `${b.length} bytes`]],
            show: el("div", { class: "made" }, el("pre", { text: text(a) }), img),
          };
        },
      },
    ],
  },

  track: {
    people: "Then people start keeping track: steps walked, money spent, how they slept. One entry means little; the series is the point.",
    sold: "Fitness trackers, budgeting apps, habit and mood journals.",
    how: "Put the time in the address. Entries then sort by when they happened, and one day or one month is a listing under a prefix.",
    steps: [
      {
        id: "log",
        title: "Log something, with its time in the address",
        field: { label: "Entry", value: "walked 4.2 km" },
        code: (ctx) => `receive([["${B(ctx)}/log/${today()}/<time>", bytes({ what, at })]])`,
        async run(ctx) {
          const uri = `${B(ctx)}/log/${today()}/${stamp()}`;
          const results = await ctx.node.receive([[uri, toBytes({ what: ctx.value, at: new Date().toISOString() })]]);
          return { ...answer(results, "Logged."), rows: [["address", uri]] };
        },
      },
      {
        id: "past",
        title: "Add three sample entries from earlier days",
        code: (ctx) => `receive([["…/log/${today(1)}/…", …], ["…/log/${today(2)}/…", …], ["…/log/${today(2)}/…", …]])`,
        async run(ctx) {
          const sample = [[1, "walked 2.9 km"], [2, "walked 6.1 km"], [2, "slept 7 h 20"]];
          const outputs = sample.map(([days, what], i) => [
            `${B(ctx)}/log/${today(days)}/${stamp()}${i}`,
            toBytes({ what, at: `${today(days)}T18:0${i}:00.000Z`, sample: true }),
          ]);
          const results = await ctx.node.receive(outputs);
          return answer(results, "Three sample entries added, marked as samples in their payload.");
        },
      },
      {
        id: "day",
        title: "Read one day",
        code: (ctx) => `read(["${B(ctx)}/log/${today()}/?fn=ls&format=uris"])`,
        async run(ctx) {
          const uris = await list(ctx, `${B(ctx)}/log/${today()}/`);
          return { ok: true, summary: `${plural(uris.length, "entry", "entries")} today.`, rows: uris.slice(-5).map((u) => ["", short(u)]) };
        },
      },
      {
        id: "all",
        title: "Read everything, in order",
        code: (ctx) =>
          ctx.status.details?.templates
            ? `read(["${B(ctx)}/log/{day}/{entry}"])`
            : `read(["${B(ctx)}/log/?fn=find&format=uris"])`,
        async run(ctx) {
          const template = `${B(ctx)}/log/{day}/{entry}`;
          let uris;
          if (ctx.status.details?.templates) [[, uris]] = await ctx.node.read([template]);
          else uris = await list(ctx, `${B(ctx)}/log/`, "find");
          const match = matcher(plan(template));
          const days = new Map();
          for (const uri of [...uris].sort()) {
            const day = match(uri)?.day ?? "?";
            days.set(day, (days.get(day) ?? 0) + 1);
          }
          return {
            ok: true,
            summary: `${plural(uris.length, "entry", "entries")} over ${plural(days.size, "day")}.` +
              (ctx.status.details?.templates ? " Asked with an address that has two variables left open." : ""),
            rows: [...days].map(([day, n]) => [day, plural(n, "entry", "entries")]),
          };
        },
      },
      {
        id: "once",
        title: "Write an entry that cannot be rewritten",
        needs: (ctx) => ctx.serves("immutable") ? null : "This node does not offer write-once outputs.",
        code: (ctx) => `receive([["${B(ctx, "immutable")}/log/${today()}/<time>", …]])  // twice`,
        async run(ctx) {
          const uri = `${B(ctx, "immutable")}/log/${today()}/${stamp()}`;
          const [first] = await ctx.node.receive([[uri, toBytes({ what: "weighed 71.4 kg" })]]);
          const [second] = await ctx.node.receive([[uri, toBytes({ what: "weighed 68.0 kg" })]]);
          const [[, held]] = await ctx.node.read([uri]);
          return {
            ok: first.accepted && !second.accepted,
            summary: "The first write was accepted and the second refused. The record stands.",
            rows: [["first", "accepted"], ["second", second.error ?? "accepted"], ["held", fromBytes(held)?.what ?? ""]],
          };
        },
      },
    ],
  },

  keep: {
    people: "After a while there is knowledge to keep: things learned, and how they relate. A recipe points at a shop; a contact points at where you met.",
    sold: "Wikis, bookmark managers, reference managers, second-brain tools.",
    how: "A reference is an address inside a payload. To ask what points at something, write a second small output whose address is the question. The listing is then the answer.",
    steps: [
      {
        id: "card",
        title: "Write a card that points at a moment",
        field: { label: "Card title", value: "Places Ana likes" },
        code: (ctx) => `receive([["${B(ctx)}/cards/<id>", bytes({ title, refs: [moment] })],\n         ["${B(ctx)}/refs/<hash of moment>/<id>", bytes({ from: card })]])`,
        async run(ctx) {
          const moment = await aMoment(ctx);
          const id = stamp();
          const card = `${B(ctx)}/cards/${id}`;
          const index = `${B(ctx)}/refs/${await shortHash(moment)}/${id}`;
          const results = await ctx.node.receive([
            [card, toBytes({ title: ctx.value, body: "The corner place does a good flat white.", refs: [moment] })],
            [index, toBytes({ from: card })],
          ]);
          ctx.memo.card = card;
          return { ...answer(results, "The card and its index entry were written together."), rows: [["card", short(card)], ["index", short(index)]] };
        },
      },
      {
        id: "follow",
        title: "Follow the card's references",
        code: () => `read([card])  →  read(card.refs)`,
        async run(ctx) {
          if (!ctx.memo.card) return { ok: false, summary: "Write a card first." };
          const [[, payload]] = await ctx.node.read([ctx.memo.card]);
          const card = fromBytes(payload);
          if (!card) return { ok: false, summary: "The card is not there any more." };
          const found = await ctx.node.read(card.refs);
          return {
            ok: true,
            summary: `"${card.title}" points at ${plural(card.refs.length, "output")}.`,
            rows: found.map(([uri, p]) => [short(uri), fromBytes(p)?.text ?? "a miss"]),
          };
        },
      },
      {
        id: "backlinks",
        title: "Ask what points at the moment",
        code: (ctx) => `read(["${B(ctx)}/refs/<hash of moment>/?fn=ls&format=uris"])`,
        async run(ctx) {
          const moment = await aMoment(ctx);
          const entries = await list(ctx, `${B(ctx)}/refs/${await shortHash(moment)}/`);
          const from = (await ctx.node.read(entries)).map(([, p]) => fromBytes(p)?.from).filter(Boolean);
          return {
            ok: true,
            summary: `${from.length === 1 ? "1 card points" : `${from.length} cards point`} at it. The node did no searching: the address was the index.`,
            rows: from.map((u) => ["", short(u)]),
          };
        },
      },
    ],
  },

  find: {
    people: "Once enough is kept, nobody remembers where they put it. People stop browsing and start asking: a word from the note, half a name.",
    sold: "Search boxes, command bars, desktop search, and the search engines companies run beside their databases.",
    how: "A search is a read with words in the address; there is no search endpoint and no query language. A record is found when every word asked starts one of its words, case and accents aside. The application says which fields are a record's text, in a declaration the node is given. A node that does not answer searches refuses the words; it never hands back everything.",
    more: { href: "/search/", text: "Search in b3nd: the contract, who owns what, and what was measured" },
    steps: [
      {
        id: "notes",
        title: "Write four notes to look through",
        code: (ctx) => `receive([["${B(ctx)}/notes/1", bytes({ text, at })], … three more])`,
        async run(ctx) {
          const outputs = findNotes(ctx);
          const results = await ctx.node.receive(outputs);
          return {
            ...answer(results, "Four sample notes, each with its text and its own time. Nothing else was written: no index, no copy."),
            rows: outputs.map(([uri, bytes]) => [short(uri), fromBytes(bytes).text]),
          };
        },
      },
      {
        id: "words",
        title: "Find a note by the start of two words",
        field: { label: "Search", value: "jose roo" },
        code: (ctx) => `read(["${B(ctx)}/notes/{id}?search=<words>"])  →  read(uris)`,
        async run(ctx) {
          await someNotes(ctx);
          const asked = await asking(ctx.node, [`${B(ctx)}/notes/{id}?search=${encodeURIComponent(ctx.value)}`]);
          if (asked.refused) return { ok: false, summary: "Refused, in the node's words:", rows: [["the node said", asked.refused]] };
          const [[, uris]] = asked.slots;
          if (!Array.isArray(uris)) return { ok: false, summary: `The search was ${slotSays(uris)}.`, rows: [["the node said", uris?.refused?.message ?? ""]] };
          const found = uris.length ? await ctx.node.read(uris) : [];
          return {
            ok: true,
            summary: uris.length
              ? `${plural(uris.length, "note")} found. Every word you typed starts a word of it; case and accents do not count. The answer was addresses, and a second read fetched them.`
              : "Nothing found. That is an answer, an empty list, not an error.",
            rows: found.map(([uri, payload]) => [short(uri), fromBytes(payload)?.text ?? ""]),
          };
        },
      },
      {
        id: "pages",
        title: "Take the answer a page at a time",
        code: (ctx) => `read(["${B(ctx)}/**?fn=find&search=roof&limit=2&format=uris"])  →  read([the locator in its last slot])`,
        async run(ctx) {
          await someNotes(ctx);
          const pages = [];
          let ask = `${B(ctx)}/**?fn=find&search=roof&limit=2&format=uris`;
          while (ask !== null && pages.length < 12) {
            const asked = await asking(ctx.node, [ask]);
            if (asked.refused) return { ok: false, summary: "Refused, in the node's words:", rows: [["the node said", asked.refused]] };
            const [[, page]] = asked.slots;
            const slot = Array.isArray(page) ? page[page.length - 1] : null;
            if (!Array.isArray(slot) || typeof slot[0] !== "string") {
              return { ok: false, summary: `The search was ${slotSays(page)}, with no slot to go on from.` };
            }
            pages.push(page.slice(0, -1));
            ask = slot[1]?.next ? slot[0] : null;
          }
          const total = pages.reduce((n, page) => n + page.length, 0);
          return {
            ok: total > 0,
            summary: `${total} found in everything you kept, over ${plural(pages.length, "page")} of at most 2, in address order. Each page ended in a slot holding the locator of the next; the last slot said there is none.`,
            rows: pages.map((page, i) => [`page ${i + 1}`, page.map(short).join(", ") || "empty"]),
          };
        },
      },
      {
        id: "order",
        title: "Ask for the same notes in another order",
        code: (ctx) =>
          `read(["${B(ctx)}/notes/{id}?search=roof",\n      "${B(ctx)}/notes/{id}?search=roof&x-order=relevance",\n      "${B(ctx)}/notes/{id}?search=roof&x-order=recent"])`,
        async run(ctx) {
          await someNotes(ctx);
          const base = `${B(ctx)}/notes/{id}?search=roof`;
          const asked = await asking(ctx.node, [base, `${base}&x-order=relevance`, `${base}&x-order=recent`]);
          if (asked.refused) {
            return { ok: false, summary: "This node does not answer those orders. Address order is the floor every node gives; the others are for a node to offer.", rows: [["the node said", asked.refused]] };
          }
          const [floor, relevance, recent] = asked.slots.map(([, payload]) => payload);
          const said = (payload) => Array.isArray(payload) ? payload.map(short).join(", ") || "none" : slotSays(payload);
          const set = (payload) => Array.isArray(payload) ? [...payload].sort().join(" ") : null;
          const same = set(floor) !== null && set(floor) === set(relevance) && set(floor) === set(recent);
          return {
            ok: same,
            summary: same
              ? "One read, three answers, the same notes in each. An order changes which comes first, never which come back. Relevance puts a note that says the word whole before one that only starts with it, and a shorter note first; recent goes by each note's own time."
              : "The three answers do not hold the same notes, which should not happen.",
            rows: [["address order", said(floor)], ["x-order=relevance", said(relevance)], ["x-order=recent", said(recent)]],
          };
        },
      },
      {
        id: "refusal",
        title: "Ask for what it cannot answer",
        code: (ctx) => {
          const index = unservedIndex(ctx);
          const base = `${B(ctx)}/notes/{id}?search=`;
          return (index ? `read(["${base}roof",\n      "${base}roof&x-search.index=${index}"])\n` : "") + `read(["${base}"])`;
        },
        async run(ctx) {
          await someNotes(ctx);
          const base = `${B(ctx)}/notes/{id}?search=`;
          const index = unservedIndex(ctx);
          const rows = [];
          let partly = null;
          if (index) {
            const first = await asking(ctx.node, [`${base}roof`, `${base}roof&x-search.index=${index}`]);
            if (first.refused) rows.push(["the first read", first.refused]);
            else {
              const [[, served], [, unserved]] = first.slots;
              rows.push(["slot 1", slotSays(served)], ["slot 2", slotSays(unserved)]);
              if (isSearchRefusal(unserved)) rows.push(["the node said", unserved.refused.message]);
            }
            partly = !first.refused && Array.isArray(first.slots[0][1]) && isSearchRefusal(first.slots[1][1]);
          }
          const second = await asking(ctx.node, [base]);
          rows.push(["no words", second.refused ?? "answered, which this step did not expect"]);
          const whole = Boolean(second.refused);
          return {
            ok: whole && partly !== false,
            summary: !whole
              ? "A search with no words was answered. The contract says it is refused."
              : partly
              ? "The first read came back partly answered: the search naming an index this node does not serve holds a refusal in its own slot, and the other slot holds its answer. The second was refused whole: a search with no words is outside the contract, and that is the caller's to fix."
              : partly === null
              ? "Refused whole: a search with no words is outside the contract. No words is not a request to list everything."
              : "The search with no words was refused whole, as the contract says. The read naming an unserved index did not come back partly answered.",
            rows,
            show: el("p", {}, "How a refusal travels, who owns what, and what was measured: ", el("a", { href: "/search/", text: "search in b3nd" }), "."),
          };
        },
      },
    ],
  },

  curate: {
    people: "With enough kept, choosing starts to matter: the ten photos out of a thousand, the reading list, the order of a playlist.",
    sold: "Playlists, boards, collections, albums, reading lists.",
    how: "A collection is an output that lists addresses in an order. Reordering it is writing it again; the things it lists do not move.",
    steps: [
      {
        id: "shelf",
        title: "Put what you have on a shelf",
        code: (ctx) => `read(["${B(ctx)}/?fn=find&format=uris"])\nreceive([["${B(ctx)}/shelves/favourites", bytes({ title, items })]])`,
        async run(ctx) {
          await aMoment(ctx);
          const everything = await list(ctx, `${B(ctx)}/`, "find");
          const items = everything.filter((u) => /\/(moments|pages|cards|drawings)\//.test(u)).slice(0, 4);
          const uri = `${B(ctx)}/shelves/favourites`;
          const results = await ctx.node.receive([[uri, toBytes({ title: "Favourites", items })]]);
          return { ...answer(results, `A shelf of ${plural(items.length, "item")}.`), rows: items.map((u, i) => [String(i + 1), short(u)]) };
        },
      },
      {
        id: "order",
        title: "Move the last item to the front",
        code: (ctx) => `receive([["${B(ctx)}/shelves/favourites", bytes({ title, items: reordered })]])`,
        async run(ctx) {
          const uri = `${B(ctx)}/shelves/favourites`;
          const [[, payload]] = await ctx.node.read([uri]);
          const shelf = fromBytes(payload);
          if (!shelf) return { ok: false, summary: "Make the shelf first." };
          shelf.items.unshift(shelf.items.pop());
          const results = await ctx.node.receive([[uri, toBytes(shelf)]]);
          return { ...answer(results, "Rewritten in the new order. Nothing it lists was touched."), rows: shelf.items.map((u, i) => [String(i + 1), short(u)]) };
        },
      },
      {
        id: "open",
        title: "Open the shelf",
        code: () => `read([shelf])  →  read(shelf.items)`,
        async run(ctx) {
          const [[, payload]] = await ctx.node.read([`${B(ctx)}/shelves/favourites`]);
          const shelf = fromBytes(payload);
          if (!shelf) return { ok: false, summary: "Make the shelf first." };
          const items = shelf.items.length ? await ctx.node.read(shelf.items) : [];
          return {
            ok: true,
            summary: `"${shelf.title}", ${plural(items.length, "item")}, in the order it was given.`,
            rows: items.map(([uri, p]) => [short(uri), p instanceof Uint8Array ? `${p.length} bytes` : "a miss"]),
          };
        },
      },
    ],
  },

  maintain: {
    people: "Kept things need looking after: correcting, pruning, letting go. People also want to know what a service does with what they stop wanting.",
    sold: "Edit history, trash and restore, retention settings, account deletion.",
    how: "Changing is writing again. Removing is different: nobody can make a node forget, or check that it has. So removal is an agreement between you and the node, and each node says what it takes.",
    steps: [
      {
        id: "change",
        title: "Change something you wrote",
        code: (ctx) => `receive([["${ctx.memo.moment ?? `${B(ctx)}/moments/<time>`}", bytes({ text: corrected })]])`,
        async run(ctx) {
          const uri = await aMoment(ctx);
          const [[, before]] = await ctx.node.read([uri]);
          const note = fromBytes(before) ?? {};
          const results = await ctx.node.receive([[uri, toBytes({ ...note, text: `${note.text ?? ""} (the flat white, not the latte)`, edited: new Date().toISOString() })]]);
          const [[, after]] = await ctx.node.read([uri]);
          return { ...answer(results, "A second write to the same address replaced the first."), rows: [["before", note.text ?? ""], ["after", fromBytes(after)?.text ?? ""]] };
        },
      },
      {
        id: "takeback",
        title: "Ask the node to stop serving it",
        needs: (ctx) => retraction(ctx) ? null : "This node names no way to take an output back, so it would go on serving it.",
        code: (ctx) =>
          ctx.meta.transport === "in-process"
            ? `receive([[moment, null]])   // in process, a payload can be nothing`
            : `receive([["${ctx.status.details?.retract?.scheme ?? "retract"}://open/learn/${ctx.space}/moments/<time>", bytes("taken back")]])`,
        async run(ctx) {
          const uri = await aMoment(ctx);
          const results = await ctx.node.receive([retraction(ctx)(uri)]);
          const [[, left]] = await ctx.node.read([uri]);
          delete ctx.memo.moment;
          const gone = allAccepted(results) && !(left instanceof Uint8Array);
          return {
            ok: gone,
            summary: gone
              ? "The node now answers a miss for it. That is all anyone outside the node can check."
              : `The node still serves it${allAccepted(results) ? "." : `: ${firstRefusal(results)}`}`,
          };
        },
      },
      {
        id: "expiry",
        title: "Ask how long it keeps things",
        code: () => `status()`,
        async run(ctx) {
          const status = await ctx.node.status();
          const seconds = status.details?.limits?.expiresAfterSeconds;
          return {
            ok: true,
            summary: seconds
              ? `It says it forgets an output ${seconds % 3600 === 0 ? plural(seconds / 3600, "hour") : `${seconds} seconds`} after it was written.`
              : ctx.meta.transport === "in-process"
              ? "It keeps things until you clear this site's data in your browser."
              : "It does not say. A node is free to say nothing; ask its operator.",
            rows: Object.entries(status.details?.limits ?? {}).map(([k, v]) => [k, String(v)]),
          };
        },
      },
    ],
  },

  secure: {
    people: "Once it matters, people want to know that what they read is what was written, and by whom.",
    sold: "Verified accounts, signed documents, end-to-end encrypted messengers.",
    how: "Sign before you send. The signature travels inside the payload, so any reader can check it and no node has to be trusted. A node that cannot read a payload can still carry it.",
    steps: [
      {
        id: "key",
        title: "Make a signing key in this browser",
        code: () => `crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])`,
        async run(ctx) {
          let pair;
          try {
            pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
          } catch {
            return { ok: false, summary: "This browser cannot make Ed25519 keys yet." };
          }
          ctx.memo.key = await crypto.subtle.exportKey("jwk", pair.privateKey);
          ctx.memo.signer = hex(await crypto.subtle.exportKey("raw", pair.publicKey));
          return { ok: true, summary: "A key pair, kept in this tab only. It is a practice key.", rows: [["public key", ctx.memo.signer]] };
        },
      },
      {
        id: "sign",
        title: "Sign a note and store it",
        field: { label: "Note", value: "I owe Ana a coffee." },
        code: (ctx) => `receive([["${B(ctx)}/signed/<key>/<id>", bytes({ body, signer, signature })]])`,
        async run(ctx) {
          if (!ctx.memo.key) return { ok: false, summary: "Make a key first." };
          const key = await crypto.subtle.importKey("jwk", ctx.memo.key, { name: "Ed25519" }, false, ["sign"]);
          const signature = hex(await crypto.subtle.sign({ name: "Ed25519" }, key, utf8.encode(ctx.value)));
          const uri = `${B(ctx)}/signed/${ctx.memo.signer.slice(0, 8)}/${stamp()}`;
          const results = await ctx.node.receive([[uri, toBytes({ body: ctx.value, signer: ctx.memo.signer, signature })]]);
          ctx.memo.signed = uri;
          return { ...answer(results, "Stored with its signature inside."), rows: [["address", short(uri)], ["signature", `${signature.slice(0, 24)}…`]] };
        },
      },
      {
        id: "verify",
        title: "Read it and check the signature",
        code: () => `read([note])  →  crypto.subtle.verify("Ed25519", signer, signature, body)`,
        run: (ctx) => verifySigned(ctx),
      },
      {
        id: "tamper",
        title: "Change it without the key, then check again",
        code: () => `receive([[note, bytes({ body: changed, signer, signature })]])  →  verify`,
        async run(ctx) {
          if (!ctx.memo.signed) return { ok: false, summary: "Sign a note first." };
          const [[, payload]] = await ctx.node.read([ctx.memo.signed]);
          const note = fromBytes(payload);
          if (!note) return { ok: false, summary: "The note is not there any more." };
          await ctx.node.receive([[ctx.memo.signed, toBytes({ ...note, body: "Ana owes me a coffee." })]]);
          const checked = await verifySigned(ctx);
          return {
            ok: !checked.valid,
            summary: checked.valid
              ? "The changed note still verified, which should not happen."
              : "The node accepted the change, as an open node does. The reader caught it: the signature no longer matches.",
            rows: checked.rows,
          };
        },
      },
    ],
  },

  backup: {
    people: "Then comes the fear of losing it. A second copy somewhere else, and some reason to believe the copy is good.",
    sold: "Cloud backup, sync, export and import.",
    how: "Every node has the same four operations, so a backup is a loop: list, read, receive on the other node, read back, compare. Neither node needs to know the other exists.",
    steps: [
      {
        id: "copy",
        title: "Copy your space to another node",
        needs: (ctx) => ctx.others.length ? null : "No other node is answering right now, so there is nowhere to copy to.",
        code: (ctx) => `copyPrefix(here, node("${ctx.others[0]?.meta.id ?? "another node"}"), "${B(ctx)}")   // list, read, receive, read back, compare`,
        async run(ctx) {
          await aMoment(ctx);
          const other = ctx.others[0];
          const report = await copyPrefix(ctx.node, other.node, B(ctx));
          ctx.memo.backup = other.meta.id;
          return {
            ok: report.failed === 0 && report.total > 0,
            summary: `${report.moved} of ${plural(report.total, "output")} copied to ${other.meta.the} and read back identical.`,
            rows: report.rows.filter((r) => !r.ok).slice(0, 4).map((r) => [short(r.uri), r.error]),
          };
        },
      },
      {
        id: "prove",
        title: "Prove the two copies match",
        needs: (ctx) => ctx.others.length ? null : "No other node is answering right now.",
        code: (ctx) => `read(here, everything)  vs  read(node("${ctx.others[0]?.meta.id ?? "another node"}"), everything)`,
        async run(ctx) {
          const other = ctx.others.find((o) => o.meta.id === ctx.memo.backup) ?? ctx.others[0];
          const uris = (await list(ctx, `${B(ctx)}/`, "find")).sort();
          let same = 0;
          for (let i = 0; i < uris.length; i += 32) {
            const slice = uris.slice(i, i + 32);
            const [a, b] = await Promise.all([ctx.node.read(slice), other.node.read(slice)]);
            same += a.filter(([, p], j) => sameBytes(p, b[j][1])).length;
          }
          return {
            ok: same === uris.length && uris.length > 0,
            summary: same === uris.length
              ? `All ${plural(uris.length, "output")} are byte-identical on ${ctx.meta.the} and ${other.meta.the}.`
              : `${same} of ${uris.length} match on ${other.meta.the}. Copy again to bring it up to date.`,
          };
        },
      },
    ],
  },

  access: {
    people: "A thing kept is only useful if you can get at it: from the phone, from work, and now from the assistant you ask to look something up.",
    sold: "Sync across devices, web access, integrations, and assistants with memory.",
    how: "On an open node the address of your space is the whole key. Any client that knows the node and the address reads the same outputs: another tab, a script, an assistant.",
    steps: [
      {
        id: "address",
        title: "See the address of your space",
        code: (ctx) => `${ctx.address}  +  ${B(ctx)}/`,
        async run(ctx) {
          await aMoment(ctx);
          const link = sameSpaceLink(ctx, ctx.space);
          return {
            ok: true,
            summary: "Whoever has these two strings can read and change the space. Treat the id like a password; on this open node it is all there is.",
            rows: [["node", ctx.address], ["space", `${B(ctx)}/`]],
            show: link
              ? el("p", {}, "Open the same space elsewhere: ", el("a", { href: link, text: link }))
              : el("p", { text: "To open it elsewhere, connect a rig to the node address above and add #space= and the id to the page address." }),
          };
        },
      },
      {
        id: "newcomer",
        title: "Read it the way a newcomer would",
        code: (ctx) => `const node = httpPin("${ctx.address}")\nnode.read(["${B(ctx)}/?fn=find&format=uris"])`,
        async run(ctx) {
          const fresh = ctx.fresh();
          const uris = await list(ctx, `${B(ctx)}/`, "find", fresh);
          const first = uris.find((u) => u.includes("/moments/"));
          const [[, payload]] = first ? await fresh.read([first]) : [[null, null]];
          return {
            ok: uris.length > 0,
            summary: `A client that shares nothing with this page found ${plural(uris.length, "output")}.`,
            rows: first ? [[short(first), fromBytes(payload)?.text ?? ""]] : [],
          };
        },
      },
      {
        id: "agent",
        title: "Hand it to an assistant",
        code: (ctx) =>
          `import { httpPin, fromBytes } from "${location.origin}/learn/lib/pin.js";\nconst node = httpPin("${ctx.address}");\nconst [[, uris]] = await node.read(["${B(ctx)}/moments/?fn=ls&format=uris"]);\nconst notes = (await node.read(uris)).map(([, p]) => fromBytes(p).text);`,
        async run(ctx) {
          const { httpPin, fromBytes: decode } = await import("./lib/pin.js");
          const node = httpPin(ctx.address);
          const [[, uris]] = await node.read([`${B(ctx)}/moments/?fn=ls&format=uris`]);
          const notes = (await node.read(uris)).map(([, p]) => decode(p)?.text);
          return {
            ok: true,
            summary: "Those four lines are all an assistant needs. They ran just now, as written.",
            rows: notes.slice(-3).map((t) => ["", t ?? ""]),
          };
        },
      },
    ],
  },

  share: {
    people: "Sharing is access for someone else, and usually to a part: this album, not the camera roll.",
    sold: "Share links, shared albums, collaborators, publishing.",
    how: "Copy what you want to share into a second space with its own id, and give out that id. Your own space stays unknown to the reader.",
    steps: [
      {
        id: "publish",
        title: "Publish two things to a space made for sharing",
        code: (ctx) => `receive([["mutable://open/learn/<share id>/…", sameBytes], …])`,
        async run(ctx) {
          await aMoment(ctx);
          const mine = (await list(ctx, `${B(ctx)}/`, "find")).filter((u) => /\/(moments|pages|drawings)\//.test(u)).slice(0, 2);
          const share = ctx.memo.share ?? freshId();
          const held = await ctx.node.read(mine);
          const outputs = held.filter(([, p]) => p instanceof Uint8Array).map(([uri, p]) => [uri.replace(`/${ctx.space}/`, `/${share}/`), p]);
          const results = await ctx.node.receive(outputs);
          ctx.memo.share = share;
          const link = sameSpaceLink(ctx, share);
          return {
            ...answer(results, `${plural(outputs.length, "output")} copied to a share space.`),
            rows: outputs.map(([u]) => ["", u.replace(/^mutable:\/\/open\/learn\//, "")]),
            show: link
              ? el("p", {}, "The link to give out: ", el("a", { href: link, text: link }))
              : el("p", { text: `Give out the node address and the id ${share}. A reader connects a rig to that address and adds #space=${share} to the page address.` }),
          };
        },
      },
      {
        id: "reader",
        title: "Read as the person you shared with",
        code: (ctx) => `httpPin("${ctx.address}").read(["mutable://open/learn/${ctx.memo.share ?? "<share id>"}/?fn=find&format=uris"])`,
        async run(ctx) {
          if (!ctx.memo.share) return { ok: false, summary: "Publish something first." };
          const fresh = ctx.fresh();
          const uris = await list(ctx, `${baseOf(ctx.memo.share)}/`, "find", fresh);
          return {
            ok: uris.length > 0,
            summary: `The reader sees ${plural(uris.length, "output")}, and nothing that tells them where the rest of yours is.`,
            rows: uris.map((u) => ["", u.replace(/^mutable:\/\/open\/learn\//, "")]),
          };
        },
      },
      {
        id: "stop",
        title: "Stop sharing",
        needs: (ctx) => retraction(ctx) ? null : "This node names no way to take an output back. The share ends when the node forgets it.",
        code: () => `receive(shared.map(takeBack))`,
        async run(ctx) {
          if (!ctx.memo.share) return { ok: false, summary: "Publish something first." };
          const uris = await list(ctx, `${baseOf(ctx.memo.share)}/`, "find");
          const results = uris.length ? await ctx.node.receive(uris.map(retraction(ctx))) : [];
          const left = await list(ctx, `${baseOf(ctx.memo.share)}/`, "find", ctx.fresh());
          return {
            ok: allAccepted(results) && left.length === 0,
            summary: left.length === 0 ? "The reader's link now lists nothing." : `${left.length} are still served.`,
          };
        },
      },
    ],
  },

  monetize: {
    people: "At the top of the ladder, what someone made is worth paying for, and running a service is worth being paid for.",
    sold: "Subscriptions, paywalls, storage plans, marketplaces.",
    how: "Payment is a condition a node puts on accepting an output. The node decides what counts as proof. This one takes play money, so you can see the whole exchange: refused, paid, accepted.",
    steps: [
      {
        id: "try",
        title: "Write to a priced address without paying",
        code: () => `receive([["priced://open/learn/<a new space>/premium/1", bytes({ text })]])`,
        async run(ctx) {
          const fresh = freshId();
          ctx.memo.priced = `${baseOf(fresh, "priced")}/premium/1`;
          ctx.memo.pricedSpace = fresh;
          const [result] = await ctx.node.receive([[ctx.memo.priced, toBytes({ text: "A recipe worth paying for" })]]);
          return {
            ok: !result.accepted,
            summary: result.accepted ? "It was accepted, which this step did not expect." : "Refused. The reason is the node's own words:",
            rows: [["the node said", result.error ?? ""]],
          };
        },
      },
      {
        id: "pay",
        title: "Pay with play money",
        code: (ctx) => `receive([["receipt://open/learn/${ctx.memo.pricedSpace ?? "<space>"}/r1", bytes({ amount: 1, unit: "play" })]])`,
        async run(ctx) {
          if (!ctx.memo.pricedSpace) return { ok: false, summary: "Try the priced write first." };
          const uri = `${baseOf(ctx.memo.pricedSpace, "receipt")}/r1`;
          const results = await ctx.node.receive([[uri, toBytes({ amount: 1, unit: "play" })]]);
          return { ...answer(results, "The node holds a receipt for this space. Nothing real changed hands."), rows: [["receipt", uri]] };
        },
      },
      {
        id: "again",
        title: "Write again",
        code: (ctx) => `receive([["${ctx.memo.priced ?? `${B(ctx, "priced")}/premium/1`}", bytes({ text })]])`,
        async run(ctx) {
          if (!ctx.memo.priced) return { ok: false, summary: "Try the priced write first." };
          const results = await ctx.node.receive([[ctx.memo.priced, toBytes({ text: "A recipe worth paying for" })]]);
          const [[, held]] = await ctx.node.read([ctx.memo.priced]);
          return { ...answer(results, "Accepted this time, and it reads back."), rows: [["held", fromBytes(held)?.text ?? "a miss"]] };
        },
      },
    ],
  },
};

async function verifySigned(ctx) {
  if (!ctx.memo.signed) return { ok: false, summary: "Sign a note first.", rows: [] };
  const [[, payload]] = await ctx.node.read([ctx.memo.signed]);
  const note = fromBytes(payload);
  if (!note) return { ok: false, summary: "The note is not there any more.", rows: [] };
  const fromHex = (s) => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));
  const key = await crypto.subtle.importKey("raw", fromHex(note.signer), { name: "Ed25519" }, false, ["verify"]);
  const valid = await crypto.subtle.verify({ name: "Ed25519" }, key, fromHex(note.signature), utf8.encode(note.body));
  return {
    ok: valid,
    valid,
    summary: valid ? "Valid: the body is exactly what the holder of that key signed." : "Not valid: the body is not what that key signed.",
    rows: [["body", note.body], ["signer", `${note.signer.slice(0, 16)}…`], ["signature", valid ? "matches" : "does not match"]],
  };
}
