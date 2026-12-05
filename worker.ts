// The website's Worker. Cloudflare serves the files in dist/ directly; this
// script only runs for /api (see run_worker_first in wrangler.jsonc).
//
// The Worker's route is mcface.tirbo.fish/*, which also matches /api. The API
// is not part of this deploy, so pass those requests on untouched: a fetch to
// the same hostname from a route Worker goes to the origin behind it (or to
// the API's own Worker, if it has a more specific route, which wins anyway).

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> }; // the dist/ files
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      return fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};
