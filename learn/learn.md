# Learn b3nd: the ladder of digital capabilities
This file is the text form of https://b3nd.org/learn/ and is written for agents. It is generated from `manifest.json` and `rungs.js`; the pages run the same steps.

## The model
A node is anything that answers four functions:
```
receive(outputs)          -> one { accepted, error? } per output
read(locators)            -> one [locator, payload] per locator
observe(locators, signal) -> a stream of batches of URIs that changed
status()                  -> what the node is and what it serves
```
An output is `[uri, payload]`. Payloads are bytes; an application that speaks JSON encodes once at its own edge. A miss on `read` is a payload of `null`, not an error. There is no delete: removal is an agreement between a caller and a node, sent through `receive`.
Listing is a locator: `<prefix>/?fn=ls&format=uris` (direct children) or `?fn=find&format=uris` (everything under the prefix).
A search is a locator too, on a node that says in its status that it answers one: `<template or listing>?search=<words>&limit=N`. A node that does not refuses the parameter. The architecture is at https://b3nd.org/search/ (text form: https://b3nd.org/search/search.md); it is on branches of the b3nd packages and not released.

## Where things live
A name belongs to a type of node, never to a lesson. Every lesson is one page and runs on whichever node the page's rig is connected to. A node is named `<interface>-<backend>-<env>` and, when it is on the network, answers at `https://<interface>-<backend>-<env>.b3nd.org`.
- interface: What a payload is to the node: bytes (kept as given, never read) or json.
- backend: Who runs it: cf is Cloudflare, browser is the page you are on.
- env: What it keeps outputs in there: d1, do (a Durable Object), local (localStorage).
A lesson is a rung: `https://b3nd.org/learn/run/?rung=<rung id>`. A page talks to one node at a time, through a rig shown beside the content: the calls as they happen, and the node they go to. The visitor can connect it to any node below or to an address of their own. It starts connected to `bytes-browser-local`. /learn/run/?rung=<rung id>&node=<node id> opens a lesson already connected to that node.
Everything a visitor writes sits under one space: a random id only they hold. Whoever has the id can read and change what is in it; there are no accounts. Every address a visitor writes has the form `<scheme>://open/learn/<space>/<path>`.

## The nodes
Addresses change; read them from `/learn/manifest.json`, and ask each node's `GET /api/v1/status` what it serves.

### `bytes-browser-local` (This browser)
A node that lives in the page you are reading. Nothing leaves your device. It exists to show that an application cannot tell a node in the tab from one across the network.
- address: none; it runs in the page
- payloads: bytes
- runs on: your browser tab
- stores in: localStorage
- built from: two files, no b3nd package: the node, and the search contract it answers by
- source: /learn/lib/local-pin.js
- limits: What your browser allows a site to store, usually about 5 MB.
- search: The page hands this node an index declaration when it mounts it: which of the lesson pages' records are found, which fields are their text and which is their time. The node answers ?search= by reading every record under the locator's prefix; it keeps no index. A search that names no index is answered under the one below.

```json
{
  "name": "learn.kept",
  "version": 1,
  "covers": [
    "mutable://open/learn/{space}/moments/{id}",
    "mutable://open/learn/{space}/notes/{id}",
    "mutable://open/learn/{space}/cards/{id}",
    "mutable://open/learn/{space}/log/{day}/{id}"
  ],
  "text": [
    "/text",
    "/title",
    "/body",
    "/what"
  ],
  "time": [
    "/at"
  ]
}
```

### `bytes-cf-d1` (D1 node)
A node written from the protocol text alone. Besides storing, it enforces behaviours by scheme: write-once, an agreed way to take an output back, and play-money payment.
- address: https://bytes-cf-d1.b3nd.org
- payloads: bytes
- runs on: Cloudflare Workers
- stores in: Cloudflare D1 (SQLite)
- built from: written from the protocol document; one file; no b3nd package
- source: https://github.com/bandeira-tech/b3nd-free/tree/chore/bump-to-current-releases/src/cloudflare-d1
- deploy your own: https://deploy.workers.cloudflare.com/?url=https://github.com/bandeira-tech/b3nd-free/tree/chore/bump-to-current-releases/src/cloudflare-d1
- limits: 16 KiB per output, 64 outputs per request, 5,000 outputs in all, 240 requests a minute from one address, forgotten after a day.

### `bytes-cf-do` (Durable Object node)
The reference packages as released, in one Durable Object, running in its open mode. A plain store: it keeps what it is given and serves observe. It enforces no behaviour beyond that.
- address: https://bytes-cf-do.b3nd.org
- payloads: bytes
- runs on: Cloudflare Workers
- stores in: Durable Object SQLite
- built from: the b3nd reference stack: b3nd-core, b3nd-move, b3nd-save
- source: https://github.com/bandeira-tech/b3nd-free/tree/chore/bump-to-current-releases/src/cloudflare
- deploy your own: https://deploy.workers.cloudflare.com/?url=https://github.com/bandeira-tech/b3nd-free/tree/chore/bump-to-current-releases/src/cloudflare
- limits: 16 KiB per output, 64 outputs per request, 5,000 outputs in all, 240 requests a minute from one address, forgotten a day after the last write. A listing fails when its prefix is 50 bytes or longer; that is fixed in b3nd-save and not yet released.

## A first program
```js
import { httpPin, toBytes, fromBytes } from "https://b3nd.org/learn/lib/pin.js";

const node = httpPin("<node address>");
const mine = "mutable://open/learn/" + crypto.randomUUID().slice(0, 8);

await node.receive([[mine + "/moments/1", toBytes({ text: "hello" })]]);
const [[, payload]] = await node.read([mine + "/moments/1"]);
console.log(fromBytes(payload).text);
```

## The ladder
People take up digital capabilities in roughly this order. Each rung lists what a node must offer for it and the calls its steps make.

### 1. Capture
Write down something that happened.
- people: It starts with writing something down: a moment, a thought, a number read off a scale. The first digital capability is having somewhere to put it.
- sold today as: Notes apps, voice memos, the camera roll.
- on b3nd: A moment is one output. Its address says where it belongs, and its payload is whatever you wrote. Storing it is one call.
- a node must offer: `mutable://`, `fn=ls`

1. Write a moment
```
receive([["mutable://open/learn/<space>/moments/<time>", bytes({ text, at })]])
```

2. Read it back
```
read(["mutable://open/learn/<space>/moments/<time>"])
```

3. List what you have
```
read(["mutable://open/learn/<space>/moments/?fn=ls&format=uris"])
```

### 2. Create
Make a piece of content and keep it as it is.
- people: Next comes making things: a page of text, a drawing, a recording. Content is bytes someone shaped on purpose.
- sold today as: Document editors, drawing tools, photo and video apps.
- on b3nd: The node does not need to understand content to hold it. Text and an image are both bytes at an address, and they come back exactly as sent.
- a node must offer: `mutable://`

1. Write a page
```
receive([["mutable://open/learn/<space>/pages/saturday.md", utf8(markdown)]])
```

2. Make a drawing
```
receive([["mutable://open/learn/<space>/drawings/circles.svg", utf8(svg)]])
```

3. Read both back, byte for byte
```
read(["…/pages/saturday.md", "…/drawings/circles.svg"])
```

### 3. Track
Record events over time; read them back by day.
- people: Then people start keeping track: steps walked, money spent, how they slept. One entry means little; the series is the point.
- sold today as: Fitness trackers, budgeting apps, habit and mood journals.
- on b3nd: Put the time in the address. Entries then sort by when they happened, and one day or one month is a listing under a prefix.
- a node must offer: `mutable://`, `fn=ls`, `fn=find`

1. Log something, with its time in the address
```
receive([["mutable://open/learn/<space>/log/2026-12-21/<time>", bytes({ what, at })]])
```

2. Add three sample entries from earlier days
```
receive([["…/log/2026-12-20/…", …], ["…/log/2026-12-19/…", …], ["…/log/2026-12-19/…", …]])
```

3. Read one day
```
read(["mutable://open/learn/<space>/log/2026-12-21/?fn=ls&format=uris"])
```

4. Read everything, in order
```
read(["mutable://open/learn/<space>/log/{day}/{entry}"])
```

5. Write an entry that cannot be rewritten
```
receive([["immutable://open/learn/<space>/log/2026-12-21/<time>", …]])  // twice
```

### 4. Keep
Keep knowledge, and what points at what.
- people: After a while there is knowledge to keep: things learned, and how they relate. A recipe points at a shop; a contact points at where you met.
- sold today as: Wikis, bookmark managers, reference managers, second-brain tools.
- on b3nd: A reference is an address inside a payload. To ask what points at something, write a second small output whose address is the question. The listing is then the answer.
- a node must offer: `mutable://`, `fn=ls`

1. Write a card that points at a moment
```
receive([["mutable://open/learn/<space>/cards/<id>", bytes({ title, refs: [moment] })],
         ["mutable://open/learn/<space>/refs/<hash of moment>/<id>", bytes({ from: card })]])
```

2. Follow the card's references
```
read([card])  →  read(card.refs)
```

3. Ask what points at the moment
```
read(["mutable://open/learn/<space>/refs/<hash of moment>/?fn=ls&format=uris"])
```

### 5. Find
Find what you kept by asking for it.
- people: Once enough is kept, nobody remembers where they put it. People stop browsing and start asking: a word from the note, half a name.
- sold today as: Search boxes, command bars, desktop search, and the search engines companies run beside their databases.
- on b3nd: A search is a read with words in the address; there is no search endpoint and no query language. A record is found when every word asked starts one of its words, case and accents aside. The application says which fields are a record's text, in a declaration the node is given. A node that does not answer searches refuses the words; it never hands back everything.
- a node must offer: `mutable://`, `?search=`
- more: https://b3nd.org/search/ (Search in b3nd: the contract, who owns what, and what was measured)

1. Write four notes to look through
```
receive([["mutable://open/learn/<space>/notes/1", bytes({ text, at })], … three more])
```

2. Find a note by the start of two words
```
read(["mutable://open/learn/<space>/notes/{id}?search=<words>"])  →  read(uris)
```

3. Take the answer a page at a time
```
read(["mutable://open/learn/<space>/**?fn=find&search=roof&limit=2&format=uris"])  →  read([the locator in its last slot])
```

4. Ask for the same notes in another order
```
read(["mutable://open/learn/<space>/notes/{id}?search=roof",
      "mutable://open/learn/<space>/notes/{id}?search=roof&x-order=relevance",
      "mutable://open/learn/<space>/notes/{id}?search=roof&x-order=recent"])
```

5. Ask for what it cannot answer
```
read(["mutable://open/learn/<space>/notes/{id}?search=roof",
      "mutable://open/learn/<space>/notes/{id}?search=roof&x-search.index=learn.kept@2"])
read(["mutable://open/learn/<space>/notes/{id}?search="])
```

### 6. Curate
Choose, order and name what matters.
- people: With enough kept, choosing starts to matter: the ten photos out of a thousand, the reading list, the order of a playlist.
- sold today as: Playlists, boards, collections, albums, reading lists.
- on b3nd: A collection is an output that lists addresses in an order. Reordering it is writing it again; the things it lists do not move.
- a node must offer: `mutable://`, `fn=find`

1. Put what you have on a shelf
```
read(["mutable://open/learn/<space>/?fn=find&format=uris"])
receive([["mutable://open/learn/<space>/shelves/favourites", bytes({ title, items })]])
```

2. Move the last item to the front
```
receive([["mutable://open/learn/<space>/shelves/favourites", bytes({ title, items: reordered })]])
```

3. Open the shelf
```
read([shelf])  →  read(shelf.items)
```

### 7. Maintain
Change it, take it back, know when it expires.
- people: Kept things need looking after: correcting, pruning, letting go. People also want to know what a service does with what they stop wanting.
- sold today as: Edit history, trash and restore, retention settings, account deletion.
- on b3nd: Changing is writing again. Removing is different: nobody can make a node forget, or check that it has. So removal is an agreement between you and the node, and each node says what it takes.
- a node must offer: `mutable://`

1. Change something you wrote
```
receive([["mutable://open/learn/<space>/moments/<time>", bytes({ text: corrected })]])
```

2. Ask the node to stop serving it
```
receive([["retract://open/learn/<space>/moments/<time>", bytes("taken back")]])
```

3. Ask how long it keeps things
```
status()
```

### 8. Secure
Sign what you write so readers know it is yours.
- people: Once it matters, people want to know that what they read is what was written, and by whom.
- sold today as: Verified accounts, signed documents, end-to-end encrypted messengers.
- on b3nd: Sign before you send. The signature travels inside the payload, so any reader can check it and no node has to be trusted. A node that cannot read a payload can still carry it.
- a node must offer: `mutable://`

1. Make a signing key in this browser
```
crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])
```

2. Sign a note and store it
```
receive([["mutable://open/learn/<space>/signed/<key>/<id>", bytes({ body, signer, signature })]])
```

3. Read it and check the signature
```
read([note])  →  crypto.subtle.verify("Ed25519", signer, signature, body)
```

4. Change it without the key, then check again
```
receive([[note, bytes({ body: changed, signer, signature })]])  →  verify
```

### 9. Back up
Keep a second copy elsewhere and prove it matches.
- people: Then comes the fear of losing it. A second copy somewhere else, and some reason to believe the copy is good.
- sold today as: Cloud backup, sync, export and import.
- on b3nd: Every node has the same four operations, so a backup is a loop: list, read, receive on the other node, read back, compare. Neither node needs to know the other exists.
- a node must offer: `mutable://`, `fn=find`

1. Copy your space to another node
```
copyPrefix(here, node("<another node>"), "mutable://open/learn/<space>")   // list, read, receive, read back, compare
```

2. Prove the two copies match
```
read(here, everything)  vs  read(node("<another node>"), everything)
```

### 10. Access
Reach it from another device or an assistant.
- people: A thing kept is only useful if you can get at it: from the phone, from work, and now from the assistant you ask to look something up.
- sold today as: Sync across devices, web access, integrations, and assistants with memory.
- on b3nd: On an open node the address of your space is the whole key. Any client that knows the node and the address reads the same outputs: another tab, a script, an assistant.
- a node must offer: `mutable://`, `fn=find`, a node reached over the network

1. See the address of your space
```
<node address>  +  mutable://open/learn/<space>/
```

2. Read it the way a newcomer would
```
const node = httpPin("<node address>")
node.read(["mutable://open/learn/<space>/?fn=find&format=uris"])
```

3. Hand it to an assistant
```
import { httpPin, fromBytes } from "https://b3nd.org/learn/lib/pin.js";
const node = httpPin("<node address>");
const [[, uris]] = await node.read(["mutable://open/learn/<space>/moments/?fn=ls&format=uris"]);
const notes = (await node.read(uris)).map(([, p]) => fromBytes(p).text);
```

### 11. Share
Give someone a part without giving them all.
- people: Sharing is access for someone else, and usually to a part: this album, not the camera roll.
- sold today as: Share links, shared albums, collaborators, publishing.
- on b3nd: Copy what you want to share into a second space with its own id, and give out that id. Your own space stays unknown to the reader.
- a node must offer: `mutable://`, `fn=find`, a node reached over the network

1. Publish two things to a space made for sharing
```
receive([["mutable://open/learn/<share id>/…", sameBytes], …])
```

2. Read as the person you shared with
```
httpPin("<node address>").read(["mutable://open/learn/<share id>/?fn=find&format=uris"])
```

3. Stop sharing
```
receive(shared.map(takeBack))
```

### 12. Monetize
Let a node ask to be paid before it accepts.
- people: At the top of the ladder, what someone made is worth paying for, and running a service is worth being paid for.
- sold today as: Subscriptions, paywalls, storage plans, marketplaces.
- on b3nd: Payment is a condition a node puts on accepting an output. The node decides what counts as proof. This one takes play money, so you can see the whole exchange: refused, paid, accepted.
- a node must offer: `priced://`, `receipt://`

1. Write to a priced address without paying
```
receive([["priced://open/learn/<a new space>/premium/1", bytes({ text })]])
```

2. Pay with play money
```
receive([["receipt://open/learn/<space>/r1", bytes({ amount: 1, unit: "play" })]])
```

3. Write again
```
receive([["priced://open/learn/<space>/premium/1", bytes({ text })]])
```
