// core.js: the search contract, as the page runs it.
//
// A port of b3nd-save's src/search/text.ts and src/search/locator.ts
// (branch feat/search). It is checked against those modules: the same
// locators are accepted and refused, the same words come out of the same
// text, and the same records match. Where this file and those disagree,
// those are right.

export const MAX_WORD = 64;
export const MAX_TERMS = 8;

const MARKS = /\p{M}+/gu;
const SEPARATORS = /[^\p{L}\p{N}]+/u;

export function fold(text) {
  return text.normalize("NFKD").replace(MARKS, "").toLowerCase().normalize("NFC");
}

function cut(word) {
  const points = Array.from(word);
  return points.length > MAX_WORD ? points.slice(0, MAX_WORD).join("") : word;
}

export function words(text) {
  const seen = new Set();
  for (const raw of fold(text).split(SEPARATORS)) {
    if (raw.length === 0) continue;
    seen.add(cut(raw));
  }
  return [...seen];
}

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

export function matchesWords(recordWords, search) {
  return search.terms.every((term) => recordWords.some((word) => word.startsWith(term)));
}

/** The record's words that a search word reached, for showing why it matched. */
export function hits(recordWords, search) {
  return recordWords.filter((word) => search.terms.some((term) => word.startsWith(term)));
}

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

const TEMPLATE_KEYS = new Set(["fn"]);
const GLOB_KEYS = new Set(["fn", "x-"]);

/**
 * Reads a search locator the way the library does, and says what it asks.
 * Throws SearchError with the library's message for what it refuses.
 * The glob side covers the grammar's ls and find; anything else the
 * library's parseUrl would refuse, this refuses as an unknown read param.
 */
export function readLocator(locator) {
  const mark = locator.indexOf("?");
  if (mark < 0) throw new SearchError(`${locator} carries no ?search=`);
  const path = locator.slice(0, mark);
  const params = new URLSearchParams(locator.slice(mark + 1));
  const value = params.get("search");
  if (value === null) throw new SearchError(`${locator} carries no ?search=`);
  if (params.getAll("search").length > 1) throw new SearchError(`${locator} carries ?search= twice`);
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
      throw new SearchError(`A search answers in URI order, a page at a time by cursor; it takes no ${key}=`);
    }
  }
  const rest = new URLSearchParams(params);
  for (const key of ["search", "limit", "cursor", "format"]) rest.delete(key);

  const scope = literalScope(locator);
  if (path.includes("{")) {
    const fn = rest.get("fn");
    if ([...rest.keys()].some((key) => !TEMPLATE_KEYS.has(key))) {
      throw new SearchError(`A template search takes fn, search, limit, cursor and format: ${locator}`);
    }
    if (fn !== null && fn !== "ls" && fn !== "find") {
      throw new SearchError(`A template search cannot ask for fn=${fn}`);
    }
    if (format !== null && format !== "uris" && format !== "records") {
      throw new SearchError("A template search answers format=uris or format=records");
    }
    const holes = [...path.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]);
    const pattern = new RegExp(
      "^" + path.split(/\{[^}]*\}/).map((s) => s.replace(/[.*+?^$()|[\]\\]/g, "\\$&")).join("[^/]+") + "$",
    );
    return {
      kind: "template", path, scope, holes, search, limit, cursor,
      rows: format === "records" ? "records" : "uris",
      inScope: (uri) => pattern.test(uri),
    };
  }

  // A bare URI defaults to fn=ls when it ends in "/", and to fn=read otherwise.
  const fn = rest.get("fn") ?? (path.includes("*") ? null : path.endsWith("/") ? "ls" : "read");
  for (const key of rest.keys()) {
    if (!GLOB_KEYS.has(key) && !key.startsWith("x-")) {
      throw new SearchError(`Unknown read param: ${key}`);
    }
  }
  if (fn !== "ls" && fn !== "find") {
    throw new SearchError(`A search lists; it cannot ask for fn=${fn ?? "read"}`);
  }
  if (format !== null && format !== "uris" && format !== "full") {
    throw new SearchError("A listing search answers format=uris or format=full");
  }
  const tail = path.slice(scope.length);
  if (fn === "ls" && tail.includes("**")) throw new SearchError("fn=ls takes * only; ** is for fn=find");
  if (fn === "find" && tail !== "" && !tail.includes("**")) throw new SearchError("fn=find needs **");
  const glob = tail === "" ? null : globRegExp(tail);
  return {
    kind: "listing", path, scope, holes: [], search, limit, cursor,
    rows: format === "uris" ? "uris" : "records",
    inScope: (uri) => {
      if (!uri.startsWith(scope) || uri === scope) return false;
      const rest = uri.slice(scope.length);
      if (glob !== null) return glob.test(rest);
      return fn === "find" || !rest.includes("/");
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
