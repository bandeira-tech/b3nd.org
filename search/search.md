# Search in b3nd: a search is a read with words in it

Status: proposal. Code on b3nd-save branch `feat/search` (export
`@bandeira-tech/b3nd-save/search`), unreleased. Elasticsearch and Neo4j search
nodes are being built against the same conformance suite.

## The ask

Any locator a node reads can carry `?search=<words>`:

```
mutable://app/orgs/o/u1/notes/{id}?search=pres jose&limit=20
mutable://app/orgs/o/u1/notes/{id}?search=pres&format=records
mutable://app/orgs/o/u1/**?fn=find&search=pres&format=uris
```

- A template (`{hole}`) answers URIs, or rows with `format=records`.
- A listing (`*?fn=ls`, `**?fn=find`) answers rows, or URIs with
  `format=uris`.
- `limit` and `cursor` page it; a page ends in a cursor slot
  `[<locator with cursor=lastUri>, { next }]`.
- Refused: an empty search, more than 8 words, `page`, `sortBy`, `sortOrder`,
  `fields`, a second `search`, `fn=read|count`. A refusal is `INVALID_URI` (400
  over HTTP). A miss is `[]`.
- A plain store refuses `?search=` (unknown read param). A search layer or
  search node in front answers it.

## What a match is

A record matches when every search word is the start of some word of the
record's text. Text is folded: NFKD, combining marks removed, lowercase, NFC.
Words are runs of letters and digits, cut at 64 code points. No ranking: rows in
code-point order of URI.

A record's text is its protocol's to say: `TextOf(uri, payload) => string |
null`. A sealed record has none and is never found on a server; matching it is
the client's work after it opens it.

## Walls

A search answers inside its locator's literal prefix (`literalScope`: the text
before the first hole or wildcard). A door judges a search like any read: is
that prefix under a root the caller may read? A hole in the owner's place
widens the prefix to the org, and a door that admits only the owner's root
refuses it. Owner isolation is the door's job; the search layer only narrows.

## Who answers

| strategy | where                         | rows read (absent / rare / dense p20 / medium p20) | rows written per record | size  |
| -------- | ----------------------------- | -------------------------------------------------- | ----------------------- | ----- |
| scan     | any node, no index            | 5,301 / 5,301 / 3,363 / 2,148                      | +0                      | ×1    |
| engine   | SQLite FTS5 with scope tokens | 0 / 12 / 124 / 354                                 | +3                      | ×1.47 |
| postings | plain b3nd records            | 2 / 21 / 75 / 83                                   | 69 total                | ×31   |

Fixture: 16,302 records, one tenant's 5,000 among 40 others' plus shared
aggregates. Without search, every question read 8,305 rows (3.8 MB). FTS5 with
one scope for the whole org read 0 / 752 / 6,961 / 5,205: scope tokens keep the
match inside the prefix.

## Search nodes

A search node is a node beside the store: it receives the same outputs and
answers `?search=`. Rows come from the store, so an answer is never a stale
copy. A search node has no auth and holds the indexed words: reachable only
from the rig. Every search node passes `searchConformance`, so swapping one for
another changes cost, never rows.

## The omnibar

Apps declare search locators with holes; a key grants some, with holes bound to
its owner. An omnibar is one `read([...])` with one search locator per granted
search, each with its own `limit`. The door checks each; the search node never
sees the key. Highlights are built by the client from the rows, with the same
folding.

## Who decides what

- protocol: what a record's text is.
- operator: which strategy or search node; where the index lives.
- door: whether a literal prefix is the caller's.
- client: the words, the slice, the page size.
- store: nothing new; it refuses `?search=`.
