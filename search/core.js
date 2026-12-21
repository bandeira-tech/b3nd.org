// core.js: the search contract, as these pages run it.
//
// One definition, used twice: by /search/ (the page that explains it) and by
// the node in the page that /learn/ runs on (/learn/lib/local-pin.js).
//
// A port of parts of b3nd-save's search module, which is on a branch
// (feat/search) and not released:
//
//   text.ts         what a match is: fold, words, parseSearch, matchesWords
//   locator.ts      what a search locator asks: readLocator (the library's
//                   parseSearchLocator), literalScope, answerPage
//   rank.ts         the ranked orders: relevance, compareRanked
//   refusal.ts      a refusal in a search's own slot
//   declaration.ts  an index declaration, its interpreter and its hash
//
// and, in small, of what scan.ts and declared.ts answer: scan() and
// searchNode() read a region handed to them whole, where the library walks
// the node behind a page at a time, and they serve the declarations given at
// mount only. They were checked against the library on the same locators,
// texts, declarations and records. Where this file and the library disagree,
// the library is right.

import { matcher, plan } from "../learn/lib/template.js";

// ── text.ts: what a match is ────────────────────────────────────────

export const SEARCH_PARAM = "search";
export const MAX_WORD = 64;
export const MAX_TERMS = 8;

const MARKS = /\p{M}+/gu;
const SEPARATORS = /[^\p{L}\p{N}]+/u;

/** Text with case, accents and compatibility forms taken out. */
export function fold(text) {
  return text.normalize("NFKD").replace(MARKS, "").toLowerCase().normalize("NFC");
}

function cut(word) {
  const points = Array.from(word);
  return points.length > MAX_WORD ? points.slice(0, MAX_WORD).join("") : word;
}

/** The distinct words of a text, folded and cut, in the order they first appear. */
export function words(text) {
  const seen = new Set();
  for (const raw of fold(text).split(SEPARATORS)) {
    if (raw.length === 0) continue;
    seen.add(cut(raw));
  }
  return [...seen];
}

/** A search that cannot be answered as asked: the caller's mistake, a 400 over HTTP. */
export class SearchError extends Error {
  constructor(message) {
    super(message);
    this.name = "SearchError";
    this.code = "INVALID_URI";
  }
}

export function parseSearch(value) {
  const terms = words(value);
  if (terms.length === 0) {
    throw new SearchError("A search needs at least one word (a run of letters or digits)");
  }
  if (terms.length > MAX_TERMS) {
    throw new SearchError(`A search takes at most ${MAX_TERMS} words; this one has ${terms.length}`);
  }
  return { terms };
}

/** True when every term starts one of `recordWords`. */
export function matchesWords(recordWords, search) {
  return search.terms.every((term) => recordWords.some((word) => word.startsWith(term)));
}

/** True when the record whose text is `text` is found by `search`. */
export function matches(text, search) {
  return matchesWords(words(text), typeof search === "string" ? parseSearch(search) : search);
}

/** The record's words that a search word reached, for showing why it matched. */
export function hits(recordWords, search) {
  return recordWords.filter((word) => search.terms.some((term) => word.startsWith(term)));
}

// ── locator.ts: what a search locator asks ──────────────────────────

/** Asks for a ranked order instead of URI order. */
export const ORDER_PARAM = "x-order";
/** The key of the row a ranked cursor names: a number, or `none`. */
export const AFTER_PARAM = "x-after";
/** Every value `x-order` takes. Any other is refused. */
export const SEARCH_ORDERS = ["relevance", "recent"];
/** Names the index declaration a reader expects: `name@version`. */
export const INDEX_PARAM = "x-search.index";

/** True when a locator carries `?search=`. */
export function isSearch(locator) {
  const mark = locator.indexOf("?");
  return mark >= 0 && new URLSearchParams(locator.slice(mark + 1)).has(SEARCH_PARAM);
}

/**
 * The literal text every URI a locator can answer starts with: what comes
 * before the first hole or wildcard. The query string never widens it. This
 * is what a door judges a read by.
 */
export function literalScope(locator) {
  const mark = locator.indexOf("?");
  const path = mark < 0 ? locator : locator.slice(0, mark);
  const hole = path.indexOf("{");
  const literal = hole < 0 ? path : path.slice(0, hole);
  const schemeEnd = literal.indexOf("://");
  const from = schemeEnd < 0 ? 0 : schemeEnd + 3;
  const star = literal.slice(from).search(/[*]/);
  if (star < 0) return literal;
  const at = from + star;
  return literal.slice(0, literal.lastIndexOf("/", at) + 1);
}

/** Read `x-order` and `x-after`, refusing what they cannot mean. */
function parseOrder(params, cursor) {
  for (const key of [ORDER_PARAM, AFTER_PARAM]) {
    if (params.getAll(key).length > 1) throw new SearchError(`A search takes ${key}= once`);
  }
  const asked = params.get(ORDER_PARAM);
  let order = null;
  if (asked !== null) {
    if (!SEARCH_ORDERS.includes(asked)) {
      throw new SearchError(
        `${ORDER_PARAM} takes ${SEARCH_ORDERS.join(" or ")}; ${asked} is not an order a search knows`,
      );
    }
    order = asked;
  }
  const raw = params.get(AFTER_PARAM);
  if (raw === null) {
    if (order !== null && cursor !== undefined) {
      throw new SearchError(
        `A cursor in ${ORDER_PARAM}=${order} needs ${AFTER_PARAM}=, the key of the row it names`,
      );
    }
    return { order };
  }
  if (order === null) {
    throw new SearchError(`${AFTER_PARAM}= is a place in a ranked order; it needs ${ORDER_PARAM}=`);
  }
  if (cursor === undefined) throw new SearchError(`${AFTER_PARAM}= goes with cursor=`);
  if (raw === "none") {
    if (order !== "recent") {
      throw new SearchError(
        `${AFTER_PARAM}=none names a row with no time, which only ${ORDER_PARAM}=recent has`,
      );
    }
    return { order, after: null };
  }
  const key = raw.trim() === "" ? NaN : Number(raw);
  if (!Number.isFinite(key)) {
    throw new SearchError(`${AFTER_PARAM} must be a number${order === "recent" ? " or none" : ""}: ${raw}`);
  }
  return { order, after: key === 0 ? 0 : key };
}

/**
 * Reads a search locator the way the library's parseSearchLocator does, and
 * says what it asks. Throws SearchError, with the library's message, for
 * what it refuses. The glob side covers the grammar's ls and find; anything
 * else the library's parseUrl would refuse, this refuses as an unknown read
 * param. A locator that names an index is refused here, as there: only a
 * node that serves declarations (searchNode, below) takes one.
 */
export function readLocator(locator) {
  const mark = locator.indexOf("?");
  if (mark < 0) throw new SearchError(`${locator} carries no ?search=`);
  const path = locator.slice(0, mark);
  const params = new URLSearchParams(locator.slice(mark + 1));
  const value = params.get(SEARCH_PARAM);
  if (value === null) throw new SearchError(`${locator} carries no ?search=`);
  if (params.getAll(SEARCH_PARAM).length > 1) throw new SearchError(`${locator} carries ?search= twice`);
  const index = params.get(INDEX_PARAM);
  if (index !== null) {
    throw new SearchError(
      `${locator} asks for the index ${index}; this node answers under its own text and serves no index declarations, so it refuses rather than answer under another contract`,
    );
  }
  const search = parseSearch(value);

  let limit;
  const rawLimit = params.get("limit");
  if (rawLimit !== null) {
    limit = Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1) {
      throw new SearchError(`limit must be a whole number above 0: ${rawLimit}`);
    }
  }
  const cursor = params.get("cursor") ?? undefined;
  const format = params.get("format");
  for (const key of ["page", "sortBy", "sortOrder", "fields"]) {
    if (params.has(key)) {
      throw new SearchError(
        `A search answers in URI order or in an ${ORDER_PARAM}, a page at a time by cursor; it takes no ${key}=`,
      );
    }
  }
  const { order, after } = parseOrder(params, cursor);
  const rest = new URLSearchParams(params);
  for (const key of [SEARCH_PARAM, "limit", "cursor", "format", ORDER_PARAM, AFTER_PARAM]) rest.delete(key);

  const scope = literalScope(locator);
  const asked = { locator, path, scope, search, limit, cursor, order, after };
  if (path.includes("{")) {
    const fn = rest.get("fn");
    if ([...rest.keys()].some((key) => key !== "fn")) {
      throw new SearchError(
        `A template search takes fn, search, limit, cursor, format, ${ORDER_PARAM} and ${AFTER_PARAM}: ${locator}`,
      );
    }
    if (fn !== null && fn !== "ls" && fn !== "find") {
      throw new SearchError(`A template search cannot ask for fn=${fn}`);
    }
    if (format !== null && format !== "uris" && format !== "records") {
      throw new SearchError("A template search answers format=uris or format=records");
    }
    const p = plan(path);
    const match = matcher(p);
    return {
      ...asked,
      kind: "template",
      holes: p.names,
      rows: format === "records" ? "records" : "uris",
      inScope: (uri) => match(uri) !== null,
    };
  }

  // The listing side, as b3nd-save's parseUrl reads it: the glob is what
  // follows the literal prefix, and a wildcard needs its verb spelled out.
  for (const key of rest.keys()) {
    if (key !== "fn" && !key.startsWith("x-")) throw new SearchError(`Unknown read param: ${key}`);
  }
  const tail = path.slice(scope.length);
  let fn = rest.get("fn");
  if (fn === null) {
    if (tail !== "") {
      throw new SearchError(
        'b3nd-save: URL contains wildcards but ?fn= is absent — declare the verb explicitly (e.g. ?fn=find for "**", ?fn=ls for "*"/"?")',
      );
    }
    fn = path.endsWith("/") ? "ls" : "read";
  }
  if (tail !== "") {
    const deep = tail.includes("**");
    if (fn === "ls" && deep) {
      throw new SearchError('b3nd-save: ?fn=ls rejects URLs containing "**" — use ?fn=find for recursive walks');
    }
    if (fn === "find" && !deep) {
      throw new SearchError(`b3nd-save: ?fn=find requires "**" in the URL (or in legacy ?pattern=); got "${tail}"`);
    }
    if (fn === "read") {
      throw new SearchError("b3nd-save: ?fn=read rejects URLs containing wildcards — use ?fn=ls or ?fn=find");
    }
  }
  if (fn !== "ls" && fn !== "find") throw new SearchError(`A search lists; it cannot ask for fn=${fn}`);
  if (format !== null && format !== "uris" && format !== "full") {
    throw new SearchError("A listing search answers format=uris or format=full");
  }
  const glob = tail === "" ? null : globRegExp(tail);
  return {
    ...asked,
    kind: "listing",
    holes: [],
    rows: format === "uris" ? "uris" : "records",
    // fn=ls is shallow: the direct children of the prefix, whatever the glob.
    inScope: (uri) => {
      if (!uri.startsWith(scope) || uri === scope) return false;
      const under = uri.slice(scope.length);
      if (fn === "ls" && under.includes("/")) return false;
      return glob === null || glob.test(under);
    },
  };
}

function globRegExp(tail) {
  let out = "";
  for (let i = 0; i < tail.length; i++) {
    const c = tail[i];
    if (c === "*" && tail[i + 1] === "*") {
      out += ".*";
      i++;
      if (tail[i + 1] === "/") i++;
    } else if (c === "*") out += "[^/]*";
    else out += c.replace(/[.+?^$()|[\]\\{}]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

/** Code-point order of two strings, which is not JavaScript's `<`. */
export function compareUris(a, b) {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a.codePointAt(i);
    const y = b.codePointAt(j);
    if (x !== y) return x - y;
    i += x > 0xffff ? 2 : 1;
    j += y > 0xffff ? 2 : 1;
  }
  return (a.length - i) - (b.length - j);
}

/**
 * The answer to a search, given the matching rows after the cursor in the
 * order asked. Without `limit` the rows are the answer. With it, at most
 * `limit` rows, then the cursor slot: `[<this locator with cursor=…>, { next }]`.
 * A ranked search gives each row's key, and its slot carries the last one
 * as `x-after`.
 */
export function answerPage(asked, rows, more, keys) {
  if (asked.limit === undefined) return rows;
  const page = rows.slice(0, asked.limit);
  const tail = page.length > 0 ? page[page.length - 1] : null;
  const last = tail === null ? null : typeof tail === "string" ? tail : tail[0];
  const mark = asked.locator.indexOf("?");
  const params = new URLSearchParams(asked.locator.slice(mark + 1));
  if (last !== null) {
    params.set("cursor", last);
    if (asked.order !== null) {
      const key = keys?.[page.length - 1];
      if (key === undefined) throw new Error("answerPage: a ranked page needs the key of its rows");
      params.set(AFTER_PARAM, key === null ? "none" : String(key));
    }
  } else {
    params.delete("cursor");
    params.delete(AFTER_PARAM);
  }
  const again = `${asked.locator.slice(0, mark)}?${params}`;
  const next = last !== null && (more || rows.length > asked.limit) ? last : null;
  return [...page, [again, { next }]];
}

// ── rank.ts: the ranked orders ──────────────────────────────────────

export const RELEVANCE_WHOLE = 4096;
export const RELEVANCE_WORDS = 4095;

/**
 * The relevance of a record to a search, from the record's own distinct
 * words only: 4096 for each search word it says whole, plus 4095 less the
 * number of its distinct words. No count of other records enters it, so a
 * write elsewhere never moves a row's place.
 */
export function relevance(recordWords, search) {
  let whole = 0;
  for (const term of search.terms) if (recordWords.includes(term)) whole++;
  return whole * RELEVANCE_WHOLE + RELEVANCE_WORDS - Math.min(recordWords.length, RELEVANCE_WORDS);
}

function timeKey(timeOf, uri, payload) {
  const time = timeOf(uri, payload);
  if (time === null) return null;
  if (typeof time !== "number" || !Number.isFinite(time)) {
    throw new Error(`timeOf gave ${JSON.stringify(uri)} ${String(time)}; a time is a finite number or null`);
  }
  return time === 0 ? 0 : time;
}

/** Larger key first, no key last, then ascending code-point order of URI. */
export function compareRanked(a, ua, b, ub) {
  if (a !== b) {
    if (a === null) return 1;
    if (b === null) return -1;
    return b - a;
  }
  return compareUris(ua, ub);
}

function rankedAfterCursor(asked, key, uri) {
  if (asked.cursor === undefined) return true;
  return compareRanked(key, uri, asked.after ?? null, asked.cursor) > 0;
}

/** Refuse an order this node does not answer, so it is never answered in another. */
function refuseOrder(asked, offered, who) {
  if (asked.order === null || offered.includes(asked.order)) return;
  throw new SearchError(
    `${who} does not answer x-order=${asked.order}; ${
      offered.length === 0 ? "it answers in URI order only" : `it answers in URI order or x-order=${offered.join(" or ")}`
    }${asked.order === "recent" && !offered.includes("recent") ? " (recent needs the protocol's timeOf)" : ""}`,
  );
}

// ── refusal.ts: a refusal, in a search's own slot ───────────────────

export const SEARCH_REFUSAL_CODES = ["deadline", "engine", "store", "unserved", "filling"];

export function searchRefusal(code, message, waitingOn) {
  return waitingOn === undefined ? { refused: { code, message } } : { refused: { code, message, waitingOn } };
}

/**
 * True when a search slot holds a refusal rather than an answer. An answer
 * is always an array, so the two cannot be mistaken.
 */
export function isSearchRefusal(payload) {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return false;
  const refused = payload.refused;
  if (refused === null || typeof refused !== "object") return false;
  const { code, message, waitingOn } = refused;
  return SEARCH_REFUSAL_CODES.includes(code) && typeof message === "string" &&
    (waitingOn === undefined || typeof waitingOn === "string");
}

// ── scan.ts, in small ───────────────────────────────────────────────

/**
 * The answer of one search locator over `records`, an iterable of
 * `[uri, payload]`, by reading every one of them. `textOf` is the protocol's
 * (required: no text is right for every protocol); with `timeOf` the scan
 * also answers `x-order=recent`. Answers `{ asked, inside, matched, answer }`:
 * the URIs it read inside the locator's scope, the ones that matched, and
 * the answer as it crosses the wire.
 */
export function scan(locator, records, options) {
  if (typeof options?.textOf !== "function") throw new Error("scan: textOf is required");
  const { textOf, timeOf } = options;
  const asked = readLocator(locator);
  if (asked.kind === "template") {
    // What the library refuses when it lowers a template onto the listings
    // the node behind already answers.
    if (asked.path.includes("*")) {
      throw new SearchError(
        'The glob grammar reads "*" as a wildcard, so a template with a literal "*" cannot be lowered onto it',
      );
    }
    if (!spellsOutRoute(asked.scope)) {
      throw new SearchError(
        "The glob grammar routes by scheme and host (or, with no scheme, by the first segment), so a template must spell that out before its first variable",
      );
    }
  }
  refuseOrder(asked, timeOf === undefined ? ["relevance"] : ["relevance", "recent"], "searchable");
  const ranked = asked.order !== null;
  const inside = [];
  const found = [];
  for (const [uri, payload] of records) {
    if (payload === undefined || payload === null || !asked.inScope(uri)) continue;
    inside.push(uri);
    const text = textOf(uri, payload);
    if (text === null) continue;
    const said = words(text);
    if (!matchesWords(said, asked.search)) continue;
    const key = asked.order === "relevance"
      ? relevance(said, asked.search)
      : asked.order === "recent"
      ? timeKey(timeOf, uri, payload)
      : null;
    found.push({ uri, key, row: asked.rows === "uris" ? uri : [uri, payload] });
  }
  found.sort((a, b) => ranked ? compareRanked(a.key, a.uri, b.key, b.uri) : compareUris(a.uri, b.uri));
  const after = found.filter((r) =>
    ranked ? rankedAfterCursor(asked, r.key, r.uri) : asked.cursor === undefined || compareUris(r.uri, asked.cursor) > 0
  );
  return {
    asked,
    inside,
    matched: found.map((r) => r.uri),
    answer: answerPage(asked, after.map((r) => r.row), false, after.map((r) => r.key)),
  };
}

// ── declaration.ts: what an app expects indexed, as data ────────────

const NAME = /^[a-z0-9][a-z0-9._/-]{0,127}$/;
const KEYS = new Set(["name", "version", "covers", "except", "decode", "text", "time"]);

/** `name@version`. */
export const declarationKey = (declaration) => `${declaration.name}@${declaration.version}`;

/** Read `name@version` as a reader writes it. A malformed one is the reader's mistake. */
export function parseIndexKey(value) {
  const at = value.lastIndexOf("@");
  const name = at < 0 ? "" : value.slice(0, at);
  const raw = at < 0 ? "" : value.slice(at + 1);
  const version = /^[1-9][0-9]{0,8}$/.test(raw) ? Number(raw) : NaN;
  if (!NAME.test(name) || !Number.isSafeInteger(version)) {
    throw new SearchError(`An index is named name@version, like app-a.notes@1: ${value}`);
  }
  return { name, version };
}

function pointerTokens(pointer, where) {
  if (typeof pointer !== "string") throw new Error(`${where}: a JSON pointer must be a string`);
  if (pointer === "") return [];
  if (!pointer.startsWith("/") || /~[^01]|~$/.test(pointer)) {
    throw new Error(`${where}: not a JSON pointer (RFC 6901): ${JSON.stringify(pointer)}`);
  }
  return pointer.slice(1).split("/").map((t) => t.replaceAll("~1", "/").replaceAll("~0", "~"));
}

/** True when a prefix spells out what a locator is routed by: scheme and host. */
function spellsOutRoute(prefix) {
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/]*\//.test(prefix)) return true;
  return !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(prefix) && /^[^/]+\//.test(prefix);
}

function templates(value, where, empty) {
  if (!Array.isArray(value) || (!empty && value.length === 0)) {
    throw new Error(`${where} must be a list of URI templates`);
  }
  for (const template of value) {
    if (typeof template !== "string") throw new Error(`${where} must be a list of URI templates`);
    const p = plan(template);
    if (p.query !== "") throw new Error(`${where}: a template names records, not a query: ${template}`);
    if (!spellsOutRoute(p.prefix)) {
      throw new Error(
        `${where}: a template must spell out scheme and host (or, with no scheme, a first segment) before its first variable: ${template}`,
      );
    }
  }
  return value;
}

/**
 * Check a declaration: the parsed object, or its bytes as UTF-8 JSON. Throws
 * on anything it does not know, unknown keys among them: a key a node
 * skipped would be a contract it does not keep.
 */
export function parseDeclaration(value) {
  let v = value;
  if (v instanceof Uint8Array) v = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(v));
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error("An index declaration is an object");
  for (const key of Object.keys(v)) {
    if (!KEYS.has(key)) throw new Error(`An index declaration has no key ${key}`);
  }
  if (typeof v.name !== "string" || !NAME.test(v.name)) {
    throw new Error(
      `An index declaration's name is lower case letters, digits, ".", "_", "-" and "/": ${JSON.stringify(v.name)}`,
    );
  }
  if (typeof v.version !== "number" || !Number.isSafeInteger(v.version) || v.version < 1 || v.version > 999_999_999) {
    throw new Error(`${v.name}: version is a whole number above 0: ${JSON.stringify(v.version)}`);
  }
  const where = `${v.name}@${v.version}`;
  const out = { name: v.name, version: v.version, covers: templates(v.covers, `${where} covers`, false), text: [] };
  if (v.except !== undefined) out.except = templates(v.except, `${where} except`, true);
  if (v.decode !== undefined) {
    if (typeof v.decode !== "string" || v.decode.length === 0) throw new Error(`${where}: decode names a decoder`);
    out.decode = v.decode;
  }
  if (!Array.isArray(v.text) || v.text.length === 0) {
    throw new Error(`${where}: text is a list of at least one JSON pointer`);
  }
  for (const p of v.text) pointerTokens(p, `${where} text`);
  out.text = v.text;
  if (v.time !== undefined) {
    if (!Array.isArray(v.time) || v.time.length < 1 || v.time.length > 2) {
      throw new Error(`${where}: time is one JSON pointer (an instant) or two (a date and a time of day)`);
    }
    for (const p of v.time) pointerTokens(p, `${where} time`);
    out.time = v.time;
  }
  return out;
}

/** JSON with every object's keys in code-unit order, recursively. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * The content hash of a declaration: `sha256:` and the hex SHA-256 of its
 * canonical JSON (keys sorted, no space). A node records it when it first
 * serves `name@version` and refuses that key with any other hash from then
 * on, so a version is never rewritten.
 */
export async function declarationHash(value) {
  const bytes = new TextEncoder().encode(canonical(parseDeclaration(value)));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return "sha256:" + Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

function at(value, tokens) {
  let here = value;
  for (const token of tokens) {
    if (Array.isArray(here)) {
      if (!/^(0|[1-9][0-9]*)$/.test(token)) return undefined;
      here = here[Number(token)];
    } else if (here !== null && typeof here === "object") {
      if (!Object.hasOwn(here, token)) return undefined;
      here = here[token];
    } else return undefined;
  }
  return here;
}

function collect(value, into, depth) {
  if (depth > 32) return;
  if (typeof value === "string") into.push(value);
  else if (typeof value === "number" && Number.isFinite(value)) into.push(String(value));
  else if (Array.isArray(value)) { for (const item of value) collect(item, into, depth + 1); }
  else if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) collect(item, into, depth + 1);
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?$/;

/** An instant from what the pointers found, or null. */
function instant(parts) {
  let text;
  if (parts.length === 1) {
    const [only] = parts;
    if (typeof only === "number") return Number.isFinite(only) ? only : null;
    if (typeof only !== "string") return null;
    text = only;
  } else {
    const [date, time] = parts;
    if (typeof date !== "string" || typeof time !== "string") return null;
    if (!DATE.test(date)) return null;
    text = `${date}T${time}`;
  }
  if (DATE.test(text)) text += "T00:00Z";
  else if (!DATE_TIME.test(text)) return null;
  else if (!/(Z|[+-]\d{2}:\d{2})$/.test(text)) text += "Z";
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : null;
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/**
 * Turn a declaration into the functions a search node takes:
 * `{ key, declaration, covers(uri), textOf, timeOf }`. `decoders` is the
 * operator's registry, required even when empty: a declaration naming a
 * decoder that is not in it is refused here, not on the first record.
 * Without `decode`, a payload is JSON: an object, or bytes read as UTF-8
 * JSON. Anything else has no text and no time.
 */
export function interpret(declaration, options) {
  const d = parseDeclaration(declaration);
  const key = declarationKey(d);
  if (options === undefined || options.decoders === undefined) {
    throw new Error(`${key}: decoders is required (it may be empty)`);
  }
  let decode = null;
  if (d.decode !== undefined) {
    if (!Object.hasOwn(options.decoders, d.decode)) {
      throw new Error(`${key} reads its records with ${d.decode}, which no decoder here is registered as`);
    }
    decode = options.decoders[d.decode];
  }
  const inside = d.covers.map((t) => matcher(plan(t)));
  const outside = (d.except ?? []).map((t) => matcher(plan(t)));
  const covers = (uri) => inside.some((m) => m(uri) !== null) && !outside.some((m) => m(uri) !== null);

  const valueOf = (uri, payload) => {
    if (payload === null || payload === undefined || !covers(uri)) return null;
    try {
      if (decode !== null) return { v: decode(payload, uri) };
      if (payload instanceof Uint8Array) return { v: JSON.parse(utf8.decode(payload)) };
      if (typeof payload === "object") return { v: payload };
      return null;
    } catch {
      return null;
    }
  };

  const textTokens = d.text.map((p) => pointerTokens(p, key));
  const textOf = (uri, payload) => {
    const value = valueOf(uri, payload);
    if (value === null) return null;
    const parts = [];
    for (const tokens of textTokens) collect(at(value.v, tokens), parts, 0);
    return parts.join(" ");
  };

  let timeOf = null;
  if (d.time !== undefined) {
    const timeTokens = d.time.map((p) => pointerTokens(p, key));
    timeOf = (uri, payload) => {
      const value = valueOf(uri, payload);
      if (value === null) return null;
      return instant(timeTokens.map((tokens) => at(value.v, tokens)));
    };
  }
  return { key, declaration: d, covers, textOf, timeOf };
}

// ── declared.ts, in small ───────────────────────────────────────────

/** The value of `x-search.index` on a locator, or null. */
export function indexAsked(locator) {
  const mark = locator.indexOf("?");
  if (mark < 0) return null;
  const all = new URLSearchParams(locator.slice(mark + 1)).getAll(INDEX_PARAM);
  if (all.length > 1) throw new SearchError(`${locator} names ${INDEX_PARAM} twice`);
  return all[0] ?? null;
}

/** A locator with `x-search.index` set to `key`, or taken out (null). */
export function withIndex(locator, key) {
  const mark = locator.indexOf("?");
  const path = mark < 0 ? locator : locator.slice(0, mark);
  const params = new URLSearchParams(mark < 0 ? "" : locator.slice(mark + 1));
  if (key === null) params.delete(INDEX_PARAM);
  else params.set(INDEX_PARAM, key);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** Put the index back into the cursor slot a paged answer ends in. */
function named(answer, asked, key) {
  const mark = asked.indexOf("?");
  const paged = new URLSearchParams(asked.slice(mark + 1)).has("limit");
  if (!paged || !Array.isArray(answer) || answer.length === 0) return answer;
  const slot = answer[answer.length - 1];
  if (!Array.isArray(slot) || typeof slot[0] !== "string") return answer;
  return [...answer.slice(0, -1), [withIndex(slot[0], key), slot[1]]];
}

/**
 * The search side of a node: index declarations, each answered by a scan
 * under its own text and time. Every option is required.
 *
 *   records(scope)  the rows the node holds under a literal prefix, as
 *                   `[uri, payload]`; the scan reads them where they are kept
 *   declarations    the index declarations served, as data
 *   decoders        the operator's registry of decoders; may be empty
 *   unnamed         what a search that names no index means: "refuse"
 *                   (the whole read is refused), "pass" (sent to `behind`),
 *                   or `{ as: "name@version" }` (answered under that one)
 *   behind          what answers a passed search: `{ textOf, timeOf? }` for
 *                   a scan under its own text, or null for a store, which
 *                   refuses `?search=` as an unknown read param
 *
 * `slot(locator)` is that search's slot of a read: its answer, always an
 * array, or a refusal, never one (`isSearchRefusal`). It throws SearchError
 * for the caller's grammar, which refuses the whole read. `details()` is
 * what the node adds to its `status()`.
 */
export function searchNode(options) {
  const { records, declarations, decoders, unnamed, behind } = options ?? {};
  if (typeof records !== "function") throw new Error("searchNode: records is required");
  if (!Array.isArray(declarations)) throw new Error("searchNode: declarations is required (it may be empty)");
  if (behind === undefined) throw new Error("searchNode: behind is required (null for a store)");
  const entries = new Map();
  for (const declaration of declarations) {
    const entry = interpret(declaration, { decoders });
    if (entries.has(entry.key)) throw new Error(`searchNode: ${entry.key} is declared twice`);
    entries.set(entry.key, entry);
  }
  const keys = [...entries.keys()];
  if (unnamed !== "refuse" && unnamed !== "pass" && typeof unnamed?.as !== "string") {
    throw new Error('searchNode: unnamed is "refuse", "pass" or { as: "name@version" }');
  }
  if (typeof unnamed === "object" && !entries.has(unnamed.as)) {
    throw new Error(`searchNode: unnamed answers as ${unnamed.as}, not served`);
  }

  /** Where a search goes and what it is sent as; or its refusal. */
  function route(locator) {
    const asked = indexAsked(locator);
    if (!isSearch(locator)) {
      throw new SearchError(
        asked === null
          ? `${locator} carries no ?search=`
          : `${INDEX_PARAM} names the index a search is answered from; ${locator} is not a search`,
      );
    }
    if (asked === null) {
      if (unnamed === "refuse") {
        throw new SearchError(
          `${locator} names no index; this node answers a search only under the one it names (${INDEX_PARAM}=${
            keys.join(" or ") || "none served"
          })`,
        );
      }
      if (unnamed === "pass") {
        if (behind === null) throw new SearchError("Unknown read param: search");
        return { index: null, send: locator, text: behind };
      }
      return { index: unnamed.as, send: locator, text: entries.get(unnamed.as) };
    }
    // A malformed key is the caller's grammar: it throws.
    const { name, version } = parseIndexKey(asked);
    const key = `${name}@${version}`;
    const entry = entries.get(key);
    if (entry === undefined) {
      return searchRefusal(
        "unserved",
        `This node does not serve the index ${asked}; it serves ${
          keys.length === 0 ? "none" : keys.join(", ")
        }. It refuses rather than answer under another contract`,
      );
    }
    return { index: key, send: withIndex(locator, null), text: entry };
  }

  /** A search's slot, with what was read to fill it. */
  function explain(locator) {
    const to = route(locator);
    if (isSearchRefusal(to)) return { payload: to, index: null, asked: null, inside: [], matched: [] };
    const read = scan(to.send, records(literalScope(to.send)), {
      textOf: to.text.textOf,
      timeOf: to.text.timeOf ?? undefined,
    });
    const payload = to.index === null ? read.answer : named(read.answer, to.send, to.index);
    return { payload, index: to.index, asked: read.asked, inside: read.inside, matched: read.matched };
  }

  return {
    keys,
    explain,
    slot: (locator) => explain(locator).payload,
    details: () => ({
      search: `read takes ?search= with ${INDEX_PARAM}=${keys.join(" or ") || "(none served)"}; one with no ${INDEX_PARAM} is ${
        unnamed === "refuse" ? "refused" : unnamed === "pass" ? "passed to the node behind" : `answered as ${unnamed.as}`
      }; an index filling or retired is refused`,
      indexes: keys,
      filling: {},
      retired: [],
    }),
  };
}
