// learn-hosts: gives each cell of the /learn grid a hostname of its own.
//
// A lesson is named <interface>-<backend>-<env>, for example
// capture-d1-play. This Worker answers at <that name>.b3nd.org and serves
// the same runner the site serves at /learn/run/, which reads its address
// from the hostname. It holds no state and no logic of its own: it is a
// pass-through to the site for the handful of paths the runner needs.
//
// Which hostnames it answers on is decided by the routes in wrangler.toml,
// one custom domain per cell, generated from /learn/manifest.json.

const PASSED = ["/learn/", "/brand/"];

export default {
  async fetch(request, env) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    const site = env.SITE_ORIGIN;
    const url = new URL(request.url);
    // The ladder itself lives on the site, not here.
    if (url.pathname === "/learn/" || url.pathname === "/learn") {
      return Response.redirect(`${site}/learn/`, 302);
    }
    const path = url.pathname === "/" ? "/learn/run/" : url.pathname;
    if (!PASSED.some((prefix) => path.startsWith(prefix))) {
      return new Response("Not found", { status: 404 });
    }
    const upstream = await fetch(`${site}${path}${url.pathname === "/" ? "" : url.search}`, {
      method: request.method,
      headers: { accept: request.headers.get("accept") ?? "*/*" },
    });
    // The site's own headers (caching, framing, content type) travel with it.
    return new Response(upstream.body, { status: upstream.status, headers: upstream.headers });
  },
};
