---
version: 1
slug: "learn-index-html"
primary_target: "learn/index.html"
related_targets: ["learn/run/index.html"]
---

# /learn

Scope: `learn/index.html` (the ladder and node profiles) and `learn/run/index.html` (one rung running on one node). Visitor mode: Read, with Operate inside each rung.

Audience and job: people and agents learning how b3nd can be used to build digital capabilities. They want to see a capability work on a real node and take away the calls that make it.

Content: eleven rungs (capture, create, track, keep, curate, maintain, secure, back up, access, share, monetize), each a short document with steps that call a node; the nodes, each with a public profile; one manifest and one text file for agents.

Constraints: the site's existing visual world; no build step; every claim on the page is a call the reader can run; open nodes are bounded and say so.

Direction: a grid. Rungs down the side with the first at the bottom when the viewport has room, the nodes across. A rung is one lesson; a cell says whether that node can run it and opens it there, or gives the reason it cannot. Cells are computed from each node's live `status()`. A name of the form `<interface>-<backend>-<env>` (`bytes-cf-d1`) belongs to a type of node and never to a lesson: any lesson runs on any node that offers what it needs. On narrow screens the grid stays a grid, one narrow column of marks per node.

Memorable moment: the grid changes when a node does.

Unresolved: how node statistics are gathered and shown; whether the first rung belongs at the bottom on short screens.
