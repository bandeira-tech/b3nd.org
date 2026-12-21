# Search in b3nd: a search is a read with words in it

This file is the text form of https://b3nd.org/search/ and is written for
agents.

Status: not released. The code is on branches of b3nd-save (`feat/search`,
`feat/observe-strategies`, `feat/search-durable-object`, `bench/search-arena`),
b3nd-move and b3nd-core. Every number below was measured on one laptop, with
every process and container sharing it. They compare designs with each other;
they are not deployment numbers.

To run it: https://b3nd.org/learn/run/?rung=find (the Find rung, on a node in
the browser). The contract as code: https://b3nd.org/search/core.js, a port of
the library's, checked against it.

## 1. A search is a read

The words ride in the locator of an ordinary read:

```
mutable://app/orgs/o/u1/notes/{id}?search=roof jose&limit=20
mutable://app/orgs/o/u1/notes/{id}?search=roof&format=records
mutable://app/orgs/o/u1/**?fn=find&search=roof&format=uris
```

There is no search endpoint and no query language. Any node that reads can sit
behind a node that answers. A plain store refuses `?search=` (unknown read
param) instead of answering the whole listing.

## 2. The contract

- A record matches when every search word is the start of some word of the
  record's text.
- Text is folded: NFKD, combining marks removed, lowercase, NFC. Words are runs
  of letters and digits, cut at 64 code points.
- At most 8 words. A search with no words is refused, not answered with
  everything.
- Answers come in code-point order of URI. `limit` cuts a page; a page ends in
  a cursor slot, `[<locator with cursor=lastUri>, { next }]`; the next page is
  that locator. A miss is `[]`.
- `x-order=relevance` or `x-order=recent` asks for the same rows in another
  order. A node answers only the orders it declares and refuses the others. A
  ranked cursor carries `cursor=<last uri>&x-after=<its key>`.
- A template (`{hole}`) answers URIs, or rows with `format=records`. A listing
  (`*?fn=ls`, `**?fn=find`) answers rows, or URIs with `format=uris`.
- Refused, the whole read, as `INVALID_URI` (400 over HTTP): an empty search,
  more than 8 words, `page`, `sortBy`, `sortOrder`, `fields`, a second
  `search`, `fn=read`, an unknown `x-order`, a malformed index name.

Relevance is one number from the record alone:
`4096 × (search words the record says whole) + 4095 − min(its distinct words, 4095)`.
`recent` is the time the application declared, latest first; a record with no
time comes after all that have one. No engine's own scoring is used: one that
weighs a word by how many records hold it moves every row on any write, and a
cursor by score would skip or repeat rows nobody touched.

## 3. Three owners

| layer    | what it is                                    | what it owns                                                                                                      |
| -------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| domain   | an application: notes, tasks, payments        | which records are found, which fields are text, which is time: an index declaration. Never names an engine.      |
| workflow | doors: who may ask, sharing, collaboration    | judges a search by its literal prefix (`literalScope`), passes the locator through untouched.                    |
| data     | stores, indexes, followers                    | runs the declaration without knowing the domain, answers `?search=`, says so in a slot when it cannot. No auth.  |

A declaration is data, written by the application as an ordinary output at a
URI it owns, one record per version:

```json
{
  "name": "notes",
  "version": 1,
  "covers": ["mutable://app/orgs/{org}/{account}/notes/{id}"],
  "text": ["/text"],
  "time": ["/at"]
}
```

Keys: `name`, `version`, `covers`, `except?`, `decode?`, `text`, `time?`.
Unknown keys are refused. `covers` and `except` are URI templates; `text` and
`time` are JSON pointers; `decode` names a decoder the operator registers, for
payloads in the application's own byte schema.

- The node records `sha256:` of the declaration's canonical JSON the first time
  it serves `name@version` and refuses that key under any other hash. A version
  is never rewritten.
- A reader names the index it expects: `x-search.index=notes@1`. It is answered
  under that contract or refused, never answered under another.
- Two applications can each declare an index over the same records.
- A new index is refused while it fills and served once its fill completes.
- A sealed record has no text on the node and is never found there. Matching it
  is the client's work after it opens it, with the same rule.

A door answers a locator outside a caller's walls as nothing, so a miss and a
wall read the same. The index lives outside every root a client lists.

## 4. Any engine behind the same contract

One conformance suite holds each to the same rows, order, pages and refusals.

| way of answering          | where                                   | what it keeps                                     |
| ------------------------- | --------------------------------------- | ------------------------------------------------- |
| scan                      | any node                                | nothing; reads every record in scope              |
| postings                  | any store that lists in order           | an index as plain outputs                         |
| SQLite FTS5               | the store's own database                | 3 rows per new record                             |
| Elasticsearch             | a node beside the store                 | one document per URI, words folded by the contract |
| Neo4j                     | a node beside the store                 | the URI tree as a graph                           |
| FTS5 in a Durable Object  | one object: records, journal and index  | passes the suite in local workerd                 |

Rows come from the store, so a row is never a stale copy. A search node holds
every record's words and has no auth: only the rig reaches it.

Rows read per search, 16,302 records in one SQLite Durable Object, run locally,
over one tenant's two regions. Without search every question read 8,305 rows
(3.8 MB, 31.4 MB on the wire before nested frames).

| search                      | scan  | FTS5, one broad scope | FTS5, scope tokens | postings |
| --------------------------- | ----- | --------------------- | ------------------ | -------- |
| absent                      | 5,301 | 0                     | 0                  | 2        |
| rare (4 matches)            | 5,301 | 752                   | 12                 | 21       |
| dense, `limit=20`           | 3,363 | 6,961                 | 124                | 75       |
| medium, `limit=20`          | 2,148 | 5,205                 | 354                | 83       |
| rows written per new record | 3     | 6                     | 6                  | 69       |
| storage against no index    | ×1    | ×1.47                 | ×1.47              | ×31      |

Search nodes, 10,000 records, page of 20, p50 over 100 runs, local containers:

| search                     | Elasticsearch    | Neo4j                |
| -------------------------- | ---------------- | -------------------- |
| absent word                | 0.8 ms, 5 docs   | 5.6 ms, 1 hit        |
| rare word                  | 0.8 ms, 23 docs  | 4.5 ms, 18 hits      |
| dense word                 | 0.9 ms, 138 docs | 5.3 ms, 69 hits      |
| rare here, dense elsewhere | 0.8 ms, 21 docs  | 11.8 ms, 8,771 hits  |
| index size                 | 4.1 MB           | 17 MiB               |

## 5. The index follows the store

Writers write to the store only. A follower observes the store, reads what
changed and hands it to the index. A write is findable moments later; the lag
is accepted and reported (changes pending, age of the oldest).

```
<prefix>**                  live, from whenever the supplier listens
<prefix>**?cursor=<token>   every change after the token, then live
<prefix>**?cursor=          live from now, and say where now is
```

A supplier that cannot resume refuses a cursor; the observer then sweeps.

| what supplies observe                   | sees                          | rows read to restart      | write to index, p50 |
| --------------------------------------- | ----------------------------- | ------------------------- | ------------------- |
| the store's own client                  | writes through that client    | 16,580 (the whole prefix) | 0.1 ms              |
| a change journal, woken on commit       | every writer on the database  | 180 (what changed)        | 2.1 ms              |
| a change journal, polled each 100 ms    | every writer on the database  | 180                       | 52 ms               |
| a sweep: list and compare, each 1,000 ms | every writer, anywhere       | about 66,000              | 691 ms              |
| a Postgres replication slot             | every commit, plain SQL too   | 188                       | 54 ms               |

SQLite on a laptop, Postgres 16 in a local container, 16,000 records, 100
changes made while the follower was stopped. Changes missed: 0 in every run.
Times moved by up to 2 times between runs under load; row counts did not.

## 6. A refusal is data, never a wall

A search slot holds its answer, always an array, or a refusal, never one:

```json
{ "refused": { "code": "deadline", "message": "…", "waitingOn": "Elasticsearch (index notes)" } }
```

| code       | what happened                                              |
| ---------- | ---------------------------------------------------------- |
| `deadline` | the node's deadline passed before this search was answered |
| `engine`   | the search engine failed                                   |
| `store`    | the node that holds the rows failed                        |
| `unserved` | the index the search names is not served here              |
| `filling`  | the index the search names is still filling                |

One read can come back partly answered. Every code is the node's state, never
the asker's rights: there is no forbidden code. Switch on `code`, never on
`message`. What the caller got wrong still refuses the whole read (400).
Deadlines and page sizes are required knobs, never defaults. Over HTTP a
refusal is one more slot of a `200`: checked locally against b3nd-move 0.21.0,
a read of four locators (one on a stalled Elasticsearch, one on an index not
served, one answered, one plain) came back as one `200` in 216 ms under a 200
ms deadline.

## 7. Topology is routing

A rig routes each locator by its URL to the node that holds the data, and each
write to every node whose pattern accepts it. Nodes can be shared or split (per
application, per engine, by a hash of the place); the rule is URI patterns.

Moving a prefix between live nodes:

1. Write to both: reads still go to the old node, writes and removals to both.
2. Copy: read the prefix from the old node in pages; send each page to the new
   node and read it back from there before the next.
3. Compare until equal: wherever the two differ, set the old node's version.
4. Switch the route.
5. Retire the old copy inside the old node's own process, never as a delete
   over HTTP.

`receive` promises nothing about settlement. A sender confirms by `read` or
`observe`.

## 8. Measured in the bench (local)

Two architectures side by side under the same typists and writers: a b3nd node
(declarations, a door, a follower per index) and a control (a custom backend
per application, each with its own FTS5 table).

Per settled keystroke, 133,500 records, round 5, one run:

| architecture                                   | end to end p50 / p95 | write to findable p50 / p95 | received | requests |
| ---------------------------------------------- | -------------------- | --------------------------- | -------- | -------- |
| control: a backend per application             | 7.0 / 78 ms          | 0.7 / 14 ms                 | 12.5 KB  | 32       |
| b3nd, SQLite FTS5                              | 13 / 96 ms           | 1.4 / 14 ms                 | 18.0 KB  | 1        |
| b3nd, Elasticsearch (`refresh: false`)         | 22 / 211 ms          | 645 / 1,064 ms              | 16.9 KB  | 1        |
| b3nd, Neo4j                                    | 28 / 242 ms          | 37 / 274 ms                 | 18.0 KB  | 1        |
| no search: list everything, match in the client | 52 / 341 ms         | 1.8 / 76 ms                 | 1.6 MB   | 1        |

Every b3nd engine and the control answered exactly (6,790 of 6,790 targets).
The b3nd node is slower per keystroke than the control. Requests are the mean
counted in round 1 (16 for a typical reach, 80 for the widest).

Keystrokes in a 15 s failure window, complete / partial / blank, 133,500
records:

| what failed                                                          | complete | partial | blank |
| -------------------------------------------------------------------- | -------- | ------- | ----- |
| control: one application's backend killed                            | 3        | 18      | 0     |
| b3nd: the engine behind one application paused, others routed elsewhere (round 3) | 6 | 15 | 0     |
| b3nd: the only engine of a node paused                               | 7        | 0       | 15    |
| b3nd: the node itself killed                                         | 6        | 0       | 17    |

Moving a prefix under load, 3 runs each:

| move                                   | outputs moved   | whole move, median (range)        | records lost |
| -------------------------------------- | --------------- | --------------------------------- | ------------ |
| one application off a shared node      | 9,513           | 22 s (14 to 38)                   | 0            |
| two shards grow to four                | 28,332          | 32 s (22 to 60)                   | 0            |
| the same two, five times the data      | 47,257 · 95,886 | 39 s (39 to 71) · 92 s (55 to 147) | 0 · 0       |
| control: copy, switch, then catch up   | 9,514 · 28,431  | 21 s · 31 s                       | 13 · 25      |

Readers on the moving nodes saw p95 rise 3 to 6 times while a move ran.

FTS5 inside a Durable Object, local workerd, per keystroke over 20 places,
median of 3 runs:

| what answers                             | rows read | bytes answered | p50 / p95      |
| ---------------------------------------- | --------- | -------------- | -------------- |
| 8,000 records: list and match            | 8,020     | 2.5 MB         | 275 / 1,646 ms |
| 8,000 records: FTS5 with prefix lists    | 1,320     | 19.7 KB        | 10 / 29 ms     |
| 40,000 records: list and match           | 40,020    | 12.7 MB        | 363 / 505 ms   |
| 40,000 records: FTS5 with prefix lists   | 3,984     | 20.3 KB        | 8 / 32 ms      |

Records, journal, follower and index together write 10 rows per new record,
against 3 for the record alone.

## Not proven yet

- Nothing is released: the search module, declarations, the observe suppliers,
  the Durable Object node and nested frames are on branches.
- Nothing was measured on a deployed service.
- FTS5 in a deployed Durable Object: only the platform's documentation and
  local workerd. Whether a deployed object's clock moves during SQL, and so
  whether a deadline ever cuts a search there, is not known. Cold starts,
  eviction and memory there are not measured.
- Cloudflare D1 is untested.
- A node that cannot be reached still fails the whole read behind a rig.
  Turning a dead route into refusals is a change to b3nd-core these measures
  did not include.
- Following a store from another process was measured with journals and a
  replication slot, on SQLite and Postgres only. Stores with no unit across
  keys (files, S3) can only be swept.
- The route switch of a move went through the bench's own endpoint. Mutable
  URIs carry no version, so a catch-up after the switch is not safe.
- A ranked search cannot stop early. `recent` is refused on FTS5, and both
  orders on postings.
- One index per tenant, and index states that survive a restart, are not built.
  A follower that drives a fill is described and not tested.
