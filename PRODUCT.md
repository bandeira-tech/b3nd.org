# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **People and agents learning how b3nd can be used to build digital
  capabilities.** This is who `/learn` is for (confirmed 2026-12-18). The people
  are newly able to build software with AI: designers, vibecoders, new
  engineers. The agents are coding assistants reading the same material to build
  for them, so every lesson needs a form a program can read.
- **Who benefits from what they build:** the people using it, whose data the app
  never holds.

## Product Purpose

b3nd is a way to build software in which an application talks to one small
interface and the infrastructure behind it can be chosen, swapped and composed
freely. Everything is a node with four operations (`receive`, `read`, `observe`,
`status`) and all data is an output, `[uri, payload]`.

`/learn` teaches it by use. It follows the ladder by which a person adopts
digital capabilities: capturing events and creating content, tracking over time,
keeping knowledge and references, curating, maintaining, securing, backing up,
accessing, sharing, monetizing. Making those capabilities useful is what
businesses do; as AI makes them easier to produce, more people will have them.
Each rung is shown running against real nodes.

Success: a person or an agent can take a rung, see it work on a public node, and
build that capability themselves.

## Positioning

An application built on b3nd is interface only. The backend is a standard node
anyone can run, the contract sits between interfaces, and the same interface
runs on different backends without change. A sender cannot make a node forget,
so removal, payment and access are agreements between parties carried by
`receive`, not operations of the protocol.

## Operating Context

- The public site is static HTML, CSS and JavaScript on Cloudflare Pages, with
  no build step. `main` is staging; `production` is prod.
- Nodes are Cloudflare deployables that anyone can stand up with one click, and
  the site offers the same ones under "try it now". The first two run on D1 and
  on Durable Objects.
- Each public node has a profile: what it runs on, what it serves, and in time
  its statistics, so a reader can see which technology suits what.
- There is one public node per type of node. A type is named
  `<interface>-<backend>-<env>` (`bytes-cf-d1`, `json-cf-do`), lives at that
  name under b3nd.org, and is described by a manifest. Examples have no
  hostnames of their own: any example can run on any node.
- The ladder is filled in passes: the whole ladder first, thin, then one rung at
  a time.

## Capabilities and Constraints

- The protocol and its HTTP binding are written down as draft 0, with a
  dependency-free client and a black-box conformance runner.
- There is no delete. Removal is an agreement between a caller and a node.
- URI Templates (RFC 6570) as locators are an experiment, not part of the
  protocol draft.
- Open public nodes accept writes from anyone. They are bounded by size caps,
  expiry and a rate limit, and say so in their status.
- Undecided: whether people may ask for nodes on their own technology, and how
  node statistics are gathered and shown.

## Brand Commitments

- `b3nd` is always lowercase and never bold or italic. No italic display copy.
- Fonts: Inter and JetBrains Mono. No serif display family.
- Public verbs. Protocol surface: `move`, `save`, `send`. Application surface:
  `receive`, `read`, `observe`. "bend" is not used as a verb.
- Details in `CLAUDE.md`.

## Evidence on Hand

- `/protocol/` (the written protocol and binding) and `/demo/` (notes moved
  between a browser store and a node, byte for byte), on a preview address.
- Conformance results per node, from the runner in `b3nd-move`.
- No customers, testimonials, benchmarks or pricing exist. Do not invent them.
  Node statistics shown on the site must be measured, dated and labelled.

## Product Principles

1. Show it running. A claim on the page is backed by a call the reader can make.
2. The same words for people and agents: one manifest, one set of steps.
3. Say what a node does and does not do, in its own profile, including limits.
4. The ladder is the map. New material lands on a rung.
5. Nothing is claimed that was not run.
