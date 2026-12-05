import { serve } from "bun";
import index from "./index.html";
import * as ratelimit from "./ratelimit";

// The Flask API (src/main.py). Override with FLASK_URL if it runs elsewhere.
const FLASK_URL = process.env.FLASK_URL ?? "http://127.0.0.1:5000";

// Bun serves the bundled page only from a route of its own, which cannot run
// a rate limit check. So the bundle lives at a random path nobody can guess,
// and the public route checks the limit and then fetches it from there.
const PAGE_PATH = `/_page_${crypto.randomUUID()}`;

const server = serve({
  routes: {
    [PAGE_PATH]: index,

    // Serve index.html for all unmatched routes, rate limited per IP.
    "/*": async (req, server) => {
      const verdict = ratelimit.check(req, server.requestIP(req)?.address, "page");
      if (!verdict.ok) {
        const html = `<!doctype html><meta name="viewport" content="width=device-width">
<title>429</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#000;color:#fff;font:15px ui-monospace,monospace;text-align:center">
<div><img src="https://http.cat/429" alt="http cat 429" referrerpolicy="no-referrer" style="max-width:min(90vw,480px);border-radius:8px">
<p>too many requests, try again in ${verdict.resetSeconds} s</p></div>`;
        return new Response(html, {
          status: 429,
          headers: { "Content-Type": "text/html", "Retry-After": String(verdict.resetSeconds) },
        });
      }
      return fetch(new URL(PAGE_PATH, server.url));
    },

    // Forward /api/<path> to Flask's /<path>, rate limited per IP.
    // The website uses these same routes, so its users get the same limits.
    "/api/*": async (req, server) => {
      const url = new URL(req.url);
      const path = url.pathname.replace(/^\/api/, "");

      const verdict = ratelimit.check(req, server.requestIP(req)?.address, path);
      const limitHeaders = ratelimit.headers(verdict);
      if (!verdict.ok) {
        return Response.json(
          { error: `too many requests, try again in ${verdict.resetSeconds} s` },
          { status: 429, headers: { ...limitHeaders, "Retry-After": String(verdict.resetSeconds) } },
        );
      }

      try {
        const res = await fetch(FLASK_URL + path + url.search, {
          method: req.method,
          headers: req.headers,
          body: req.body,
        });
        const out = new Response(res.body, res); // fetch responses have read-only headers
        for (const [k, v] of Object.entries(limitHeaders)) out.headers.set(k, v);
        return out;
      } catch {
        return Response.json({ error: "API is not running" }, { status: 502 });
      }
    },
  },

  development: process.env.NODE_ENV !== "production" && {
    // Enable browser hot reloading in development
    hmr: true,

    // Echo console logs from the browser to the server
    console: true,
  },
});

console.log(`🚀 Server running at ${server.url}`);
