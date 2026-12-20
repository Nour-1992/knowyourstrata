/**
 * Bot screening for the newsletter signup (/api/subscribe).
 *
 * Why (20 December 2026): after the 13 to 15 December list bombing, a slower
 * bot kept going. It typed strangers' real addresses (and a few made-up ones
 * at throwaway domains such as ecolumb.us) into the form, about one every five
 * minutes, and so used up the daily cap of 10 before a real visitor could sign
 * up. Double opt-in kept them all pending, but each one still got a
 * confirmation email they never asked for.
 *
 * Every check here looks at what the form sent, never at who sent it: no IP
 * address, no user agent, no cookie, nothing stored. The /privacy promise holds.
 *
 *   1. Trap field. The form carries a field named "website" that people never
 *      see. Form-filling bots fill every field; a person leaves it empty.
 *   2. Fill time. The page sends how long it had been open when the form was
 *      submitted. A person reads the page and types an address; a script posts
 *      at once, or posts without the field at all.
 *   3. Throwaway domains. A short list of disposable-mail domains, including the
 *      two the December bot used. Kept short on purpose: a false positive turns
 *      away a real board member, so only domains that never belong to a person.
 *   4. Cloudflare Turnstile, only once TURNSTILE_SECRET_KEY is set in Pages and
 *      the pages carry the matching site key (scripts/subscribe_guard.py). Fails
 *      open if Cloudflare itself cannot be reached, so an outage there never
 *      takes the form down.
 *
 * Checks 1 to 3 answer the bot with the same plain success a person gets, so a
 * script cannot tell it was dropped and has nothing to tune against.
 */

// Under three seconds from page load to submit is not a person reading a page.
export const MIN_FILL_MS = 3000;

export const THROWAWAY_DOMAINS = new Set([
  // Seen in the December 2026 signups.
  'ecolumb.us', 'educolm.us',
  // Long-standing disposable-mail services.
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'sharklasers.com',
  'grr.la', 'yopmail.com', 'yopmail.net', '10minutemail.com', 'temp-mail.org',
  'tempmail.com', 'tempmail.net', 'trashmail.com', 'getnada.com', 'dispostable.com',
  'maildrop.cc', 'mailnesia.com', 'mintemail.com', 'fakeinbox.com', 'throwawaymail.com',
  'emailondeck.com', 'mohmal.com', 'tempail.com', 'burnermail.io', 'spamgourmet.com'
]);

export function emailDomain(email) {
  const at = String(email).lastIndexOf('@');
  return at < 0 ? '' : String(email).slice(at + 1).toLowerCase().replace(/\.$/, '');
}

export function isThrowaway(email) {
  const d = emailDomain(email);
  if (!d) return false;
  if (THROWAWAY_DOMAINS.has(d)) return true;
  // A subdomain of a listed service (e.g. something.mailinator.com).
  for (const t of THROWAWAY_DOMAINS) if (d.endsWith('.' + t)) return true;
  return false;
}

/**
 * Screen the fields the form sent. Returns null when the submission looks like
 * a person, or a short reason ('trap', 'fast', 'throwaway') when it does not.
 * `fields` is the parsed body: { email, website, elapsed }.
 */
export function screen(fields) {
  const trap = fields && fields.website;
  if (trap !== undefined && trap !== null && String(trap).trim() !== '') return 'trap';

  const elapsed = Number(fields && fields.elapsed);
  if (!Number.isFinite(elapsed) || elapsed < MIN_FILL_MS) return 'fast';

  if (isThrowaway(fields && fields.email)) return 'throwaway';
  return null;
}

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const OK_HOSTS = /^(www\.)?knowyourstrata\.com$|^[a-z0-9-]+\.knowyourstrata\.pages\.dev$/;

/**
 * Verify a Turnstile token server-side. Returns 'ok', 'fail' or 'skip'.
 *   skip: no secret configured yet, so Turnstile is not switched on.
 *   ok:   Cloudflare says a person passed, on this site.
 *   fail: no token, a rejected token, or a token issued for another site.
 * Cloudflare unreachable counts as 'ok' (fail open, as WellDecoded does).
 * The visitor's IP is deliberately not sent: it is optional for siteverify.
 */
export async function verifyTurnstile(env, token, fetchImpl = fetch) {
  const secret = env && env.TURNSTILE_SECRET_KEY;
  if (!secret) return 'skip';
  if (typeof token !== 'string' || !token || token.length > 2048) return 'fail';

  let res;
  try {
    const body = new FormData();
    body.append('secret', secret);
    body.append('response', token);
    res = await fetchImpl(SITEVERIFY, { method: 'POST', body });
  } catch (err) {
    console.error('subscribe: Turnstile unreachable, failing open', err && err.message);
    return 'ok';
  }
  if (!res || res.status >= 500) {
    console.error('subscribe: Turnstile answered', res && res.status, 'failing open');
    return 'ok';
  }
  let data;
  try { data = await res.json(); } catch (err) { return 'ok'; }
  if (!data || data.success !== true) return 'fail';
  if (data.hostname && !OK_HOSTS.test(String(data.hostname))) return 'fail';
  return 'ok';
}
