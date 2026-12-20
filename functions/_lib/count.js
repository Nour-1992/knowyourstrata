/**
 * First-party event counting.
 *
 * The whole design constraint is the promise on /privacy: no cookies beyond
 * the one that unlocks a purchased pack, no cross-site trackers, no
 * fingerprinting, and therefore no consent banner. So this stores exactly one
 * thing: how many times a named event happened on a given day.
 *
 * There is no visitor identifier, no session, no IP address, no user agent and
 * no referrer anywhere in this file or in the table it writes to. Two people
 * doing the same thing are indistinguishable from one person doing it twice --
 * that is a deliberate accuracy cost, paid to keep the privacy claim true.
 *
 * Storage is Cloudflare D1, bound as DB. If the binding is missing the
 * counters silently do nothing: analytics must never be able to break a
 * calculator or a checkout.
 */

// Only these names are ever written. An unknown name is dropped rather than
// stored, so a malicious or buggy caller cannot fill the table with junk.
export const EVENTS = {
  tool_used: 'a calculator was run',
  embed_view: 'a calculator was shown inside another website (?embed=1)',
  pack_view: 'a Starter Pack sales page was opened',
  pack_click: 'the Stripe checkout link was clicked',
  subscribed: 'an address joined the list (counted server-side)',
  subscribe_blocked: 'a signup was dropped as a bot, by reason (counted server-side, since 20 December 2026)',
  purchased: 'a pack was paid for (counted server-side)',
  app_installed: 'the site was installed as an app from the browser (since December 2026)'
};

// Detail is a small closed vocabulary, never free text.
const TOOL_SLUGS = new Set([
  'bc/agm-notice', 'bc/special-levy', 'bc/quorum', 'bc/voting-threshold',
  'bc/records-deadline', 'bc/strata-fees', 'bc/crf-contribution',
  'bc/insurance-deductible', 'bc/fine-enforcement-procedure',
  'bc/meeting-minutes-generator', 'bc/depreciation-report-deadline',
  'on/quorum', 'on/notice-of-meeting-deadline', 'on/records-request-deadline',
  'on/requisition-threshold', 'on/reserve-fund-study-deadline',
  'on/status-certificate-deadline', 'on/voting-threshold', 'on/insurance-deductible',
  'on/common-expense-calculator', 'on/lien-deadline',
  'on/information-certificate-deadline', 'on/agm-deadline'
]);
// Must list every tool in scripts/tools.json. tests/events_test.py asserts it:
// until 2026-10-16 the seven newest Ontario tools were missing and dropped.
export { TOOL_SLUGS };
const PACKS = new Set(['bc', 'on']);
const BLOCK_REASONS = new Set(['trap', 'fast', 'throwaway', 'challenge']);

// Counted only by the server. /api/event refuses these, so a script posting to
// it cannot inflate the signup count (which also drives the daily cap) or the
// purchase count.
export const SERVER_ONLY = new Set(['subscribed', 'subscribe_blocked', 'purchased']);

export function validate(name, detail) {
  if (!Object.prototype.hasOwnProperty.call(EVENTS, name)) return null;
  detail = typeof detail === 'string' ? detail : '';

  if (name === 'tool_used' || name === 'embed_view') {
    return TOOL_SLUGS.has(detail) ? { name, detail } : null;
  }
  if (name === 'pack_view' || name === 'pack_click' || name === 'purchased') {
    return PACKS.has(detail) ? { name, detail } : null;
  }
  if (name === 'subscribe_blocked') {
    return BLOCK_REASONS.has(detail) ? { name, detail } : null;
  }
  return { name, detail: '' };   // subscribed carries no detail
}

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS events (day TEXT NOT NULL, name TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, name, detail))`,
  `CREATE INDEX IF NOT EXISTS events_day_idx ON events (day)`
];

export async function ensureSchema(env) {
  for (const sql of SCHEMA) await env.DB.prepare(sql).run();
}

function utcDay(now) {
  return (now || new Date()).toISOString().slice(0, 10);
}

/**
 * Increment one counter. Never throws: a failure here must not surface to the
 * visitor, and must never take a checkout or a subscribe down with it.
 * Returns true only if a row was actually written.
 */
export async function count(env, name, detail) {
  try {
    if (!env || !env.DB) return false;
    const ok = validate(name, detail);
    if (!ok) return false;

    const write = () => env.DB.prepare(
      `INSERT INTO events (day, name, detail, count) VALUES (?, ?, ?, 1)
         ON CONFLICT (day, name, detail) DO UPDATE SET count = count + 1`
    ).bind(utcDay(), ok.name, ok.detail).run();
    try {
      await write();
    } catch (err) {
      // Safety net: if the table is ever missing (a new or reset database),
      // create it on first use instead of depending on a manual console step,
      // then retry once. Same statements as db/schema.sql. (The live table has
      // existed since 26 August 2026; this guards against it going missing.)
      if (!/no such table/i.test(String(err && err.message))) throw err;
      await ensureSchema(env);
      await write();
    }
    return true;
  } catch (err) {
    console.error('count: failed', name, detail, err && err.message);
    return false;
  }
}
