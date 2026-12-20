// Bot screening on the signup. Run: node tests/subscribe_guard_test.mjs
//
// Every bot path answers with a plain success, so a regression here would be
// silent from the outside: real signups dropped, or bots let through. These
// tests drive the real onRequestPost with beehiiv and Turnstile faked.
import { screen, isThrowaway, verifyTurnstile, MIN_FILL_MS } from '../functions/_lib/bot-guard.js';
import { validate, SERVER_ONLY } from '../functions/_lib/count.js';
import { onRequestPost } from '../functions/api/subscribe.js';
import { onRequestPost as eventPost } from '../functions/api/event.js';

let pass = 0, fail = 0;
const check = (label, cond, extra = '') => {
  if (cond) { pass++; console.log('  PASS ', label); }
  else { fail++; console.log('  FAIL ', label, extra); }
};

console.log('\n-- screen()');
const ok = { email: 'board@example.ca', website: '', elapsed: 20000 };
check('a person passes', screen(ok) === null);
check('trap field filled is a bot', screen({ ...ok, website: 'http://spam' }) === 'trap');
check('too fast is a bot', screen({ ...ok, elapsed: MIN_FILL_MS - 1 }) === 'fast');
check('no elapsed at all (a direct post) is a bot', screen({ email: ok.email }) === 'fast');
check('elapsed as text is not a number', screen({ ...ok, elapsed: 'soon' }) === 'fast');
check('December throwaway ecolumb.us', screen({ ...ok, email: 'kattielucerof61m7@ecolumb.us' }) === 'throwaway');
check('December throwaway educolm.us', screen({ ...ok, email: 'mariyamills17did@educolm.us' }) === 'throwaway');
check('subdomain of a throwaway service', isThrowaway('x@abc.mailinator.com'));
for (const real of ['someone@gmail.com', 'ops@ocmt.com', 'x@aol.com', 'a@gmx.at', 'b@shaw.ca', 'c@telus.net']) {
  check(`ordinary domain not throwaway: ${real.split('@')[1]}`, !isThrowaway(real));
}

console.log('\n-- verifyTurnstile()');
const fakeFetch = (status, body) => async () => ({ status, json: async () => body });
check('no secret means skip', await verifyTurnstile({}, '') === 'skip');
check('secret but no token fails', await verifyTurnstile({ TURNSTILE_SECRET_KEY: 's' }, '') === 'fail');
check('success on our host', await verifyTurnstile({ TURNSTILE_SECRET_KEY: 's' }, 't', fakeFetch(200, { success: true, hostname: 'knowyourstrata.com' })) === 'ok');
check('success on a preview host', await verifyTurnstile({ TURNSTILE_SECRET_KEY: 's' }, 't', fakeFetch(200, { success: true, hostname: 'abc123.knowyourstrata.pages.dev' })) === 'ok');
check('token from another site fails', await verifyTurnstile({ TURNSTILE_SECRET_KEY: 's' }, 't', fakeFetch(200, { success: true, hostname: 'evil.example' })) === 'fail');
check('rejected token fails', await verifyTurnstile({ TURNSTILE_SECRET_KEY: 's' }, 't', fakeFetch(200, { success: false })) === 'fail');
check('Cloudflare unreachable fails open', await verifyTurnstile({ TURNSTILE_SECRET_KEY: 's' }, 't', async () => { throw new Error('down'); }) === 'ok');
check('Cloudflare 5xx fails open', await verifyTurnstile({ TURNSTILE_SECRET_KEY: 's' }, 't', fakeFetch(503, {})) === 'ok');

console.log('\n-- counter vocabulary');
check('subscribe_blocked takes a reason', !!validate('subscribe_blocked', 'trap'));
check('subscribe_blocked rejects free text', validate('subscribe_blocked', 'anything') === null);
check('server-only names listed', SERVER_ONLY.has('subscribed') && SERVER_ONLY.has('subscribe_blocked') && SERVER_ONLY.has('purchased'));

// A fake D1 that records counter writes and answers the daily-cap query.
function fakeDB(capCount = 0) {
  const writes = [];
  return {
    writes,
    prepare(sql) {
      return {
        _a: [], bind(...a) { this._a = a; return this; },
        async run() { writes.push(this._a.slice(1, 3).join('|')); return {}; },
        async first() { return { count: capCount }; }
      };
    }
  };
}

async function post(body, { env = {}, origin = 'https://knowyourstrata.com', turnstile } = {}) {
  const DB = fakeDB();
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes('turnstile')) return { status: 200, json: async () => turnstile };
    return { ok: true, status: 201, text: async () => '' };
  };
  try {
    const request = new Request('https://knowyourstrata.com/api/subscribe', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body)
    });
    const res = await onRequestPost({ request, env: { BEEHIIV_API_KEY: 'k', BEEHIIV_PUBLICATION_ID: 'p', DB, ...env } });
    return { status: res.status, body: await res.json(), beehiiv: calls.filter((u) => u.includes('beehiiv')).length, writes: DB.writes };
  } finally { globalThis.fetch = realFetch; }
}

console.log('\n-- /api/subscribe end to end');
{
  const r = await post({ email: 'board@example.ca', website: '', elapsed: 15000, turnstile: '' });
  check('a person reaches beehiiv', r.status === 200 && r.body.ok && r.beehiiv === 1);
  check('and is counted as subscribed', r.writes.includes('subscribed|'), r.writes.join(','));
}
{
  const r = await post({ email: 'board@example.ca' });
  check('an old-style direct post never reaches beehiiv', r.beehiiv === 0);
  check('but is told it worked', r.status === 200 && r.body.ok === true);
  check('and is counted as blocked/fast', r.writes.includes('subscribe_blocked|fast'), r.writes.join(','));
}
{
  const r = await post({ email: 'board@example.ca', website: 'x', elapsed: 15000 });
  check('trap field: no beehiiv, plain success', r.beehiiv === 0 && r.body.ok === true);
}
{
  const r = await post({ email: 'valerieplace1v6zd@ecolumb.us', website: '', elapsed: 15000 });
  check('throwaway domain: no beehiiv, plain success', r.beehiiv === 0 && r.body.ok === true);
}
{
  const r = await post({ email: 'board@example.ca', website: '', elapsed: 15000, turnstile: 'tok' },
    { env: { TURNSTILE_SECRET_KEY: 's' }, turnstile: { success: true, hostname: 'knowyourstrata.com' } });
  check('Turnstile on, passed: reaches beehiiv', r.beehiiv === 1 && r.body.ok === true);
}
{
  const r = await post({ email: 'board@example.ca', website: '', elapsed: 15000, turnstile: 'tok' },
    { env: { TURNSTILE_SECRET_KEY: 's' }, turnstile: { success: false } });
  check('Turnstile on, failed: told to retry, no beehiiv', r.beehiiv === 0 && r.status === 400 && r.body.error === 'challenge');
}
{
  const r = await post({ email: 'board@example.ca', website: '', elapsed: 15000 }, { origin: 'https://evil.example' });
  check('other origins still dropped', r.beehiiv === 0 && r.body.ok === true);
}

console.log('\n-- /api/event refuses server-side names');
{
  const DB = fakeDB();
  for (const name of ['subscribed', 'subscribe_blocked', 'purchased']) {
    const request = new Request('https://knowyourstrata.com/api/event', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://knowyourstrata.com' },
      body: JSON.stringify({ name, detail: name === 'purchased' ? 'bc' : (name === 'subscribe_blocked' ? 'trap' : '') })
    });
    await eventPost({ request, env: { DB } });
  }
  check('none of them were written', DB.writes.length === 0, DB.writes.join(','));
  const request = new Request('https://knowyourstrata.com/api/event', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://knowyourstrata.com' },
    body: JSON.stringify({ name: 'tool_used', detail: 'bc/agm-notice' })
  });
  await eventPost({ request, env: { DB } });
  check('a browser event still counts', DB.writes.length === 1);
}

console.log(fail ? `\n${fail} FAILED of ${pass + fail}` : `\nAll ${pass} signup guard assertions passed.`);
process.exit(fail ? 1 : 0);
