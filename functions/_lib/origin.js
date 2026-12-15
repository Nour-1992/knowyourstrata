/**
 * Same-origin check shared by the two endpoints the site's own pages post to
 * (/api/subscribe and /api/event). A browser always sends an Origin header on a
 * POST from fetch or sendBeacon, and an embedded calculator posts from its own
 * frame, which is still this origin. A request from anywhere else is a script,
 * not a visitor. Reading Origin identifies the site that sent the request, never
 * the person, so the /privacy promise is unchanged.
 */
const ALLOWED = new Set(['https://knowyourstrata.com', 'https://www.knowyourstrata.com']);

export function originAllowed(request) {
  const origin = request.headers.get('origin') || '';
  if (ALLOWED.has(origin)) return true;
  // Cloudflare Pages preview deployments, so a branch can still be tested.
  return /^https:\/\/[a-z0-9-]+\.knowyourstrata\.pages\.dev$/.test(origin);
}
