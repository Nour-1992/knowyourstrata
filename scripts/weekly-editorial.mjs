/**
 * Weekly editorial pass, applied automatically.
 *
 * The watcher DETECTS. This script APPLIES the only change that is safe without
 * a person reading the law: moving the date on the "Law checked" stamps after a
 * clean check, and refreshing the note under them.
 *
 * It never applies a legal change. When a legal-text or version-list source
 * moves, only a person can read the statute. In that case the stamps of the
 * province concerned keep their old date, the note under them says a change is
 * being reviewed, and the pull request is titled HUMAN REVIEW.
 *
 * Wording settled 2026-12-29. Tool pages no longer print a "last read" date or a
 * consolidation currency date, so there is nothing else here to sweep.
 *
 * Input:  --status <file>   the watcher /status.json body
 *         --repo   <dir>    the checked-out site
 *         --date   <label>  the run date, e.g. "September 14, 2026"
 * Output: edits files in place, writes a summary to stdout as JSON.
 *
 * Every rule below is from WATCHER-LOG.md. The numbers are derived by grep at
 * run time, never hard-coded, because a new tool changes them.
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  return i > -1 ? process.argv[i + 1] : d;
};
const REPO = arg('--repo', '.');
const STATUS = JSON.parse(readFileSync(arg('--status'), 'utf8'));

/* The stamp records the day the SOURCES were fetched, which is lastRun.at, not
   the day this job happens to run. Those are not the same day: the watcher has
   been firing on Sundays while this job runs Monday. Taking the date from the
   run itself makes the stamp true whichever day the cron actually fires. */
const lastRunAt = STATUS.lastRun && STATUS.lastRun.at;
if (!lastRunAt) {
  process.stdout.write(JSON.stringify({ abort: 'the watcher reports no completed run', edited: false }, null, 2));
  process.exit(0);
}
const ageDays = (Date.now() - Date.parse(lastRunAt)) / 86400000;
/* Rule 3, stall week: never advance the stamp to "no change found" on the back
   of a stale check. That would be a false claim of a clean read. */
if (!(ageDays >= 0) || ageDays > 8) {
  process.stdout.write(JSON.stringify({ abort: `the last full run is ${ageDays.toFixed(1)} days old`, lastRunAt, edited: false }, null, 2));
  process.exit(0);
}
const RUN_DATE = arg('--date') || new Intl.DateTimeFormat('en-US', {
  month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC'
}).format(new Date(lastRunAt));

/* Consolidation dates. When only these move, no legal text moved, so it still
   counts as "no change found" (settled 2026-09-08). Everything else is legal
   text or a version list, and a change in any of them is a human pass. */
const CURRENCY = {
  'bc-act-currency-date': 'BC Strata Property Act',
  'bc-reg-currency-date': 'BC Strata Property Regulation',
  'on-currency-date': 'Ontario e-Laws'
};

const STAMP_RX = /(<span class="law-checked">)Law checked [A-Z][a-z]+ \d{1,2}, \d{4}(<\/span>)/g;
const NOTE_RX = /Checked automatically every Monday\. [^<]*/g;

const htmlIn = (dir) =>
  readdirSync(join(REPO, dir)).filter((f) => f.endsWith('.html')).map((f) => `${dir}/${f}`);

/* The home page example is a BC notice, so it follows BC. */
const PAGES = { bc: [...htmlIn('bc'), 'index.html'], on: htmlIn('on') };

const read = (rel) => readFileSync(join(REPO, rel), 'utf8');
const write = (rel, t) => writeFileSync(join(REPO, rel), t, 'utf8');

const sources = STATUS.sources || [];
const byId = Object.fromEntries(sources.map((s) => [s.id, s]));

/* A source that could not be read is NOT a source that moved. Until
   2026-12-07 an error counted as a legal move, so the bclaws outage of that
   morning (13 BC legal sources and both BC stamps returned HTTP 502) produced a
   pull request setting 23 pages to "a change was found and is under human
   review", which was as false as a clean badge would have been: nothing was
   found, BC simply was not read. */
const legalMoved = sources.filter((s) => !CURRENCY[s.id] && s.status === 'changed');
const unreadable = sources.filter((s) => s.status === 'error');
const stampsMoved = sources.filter((s) => CURRENCY[s.id] && s.status === 'changed');

/* Rule 3, error week: a run that could not read every source must not claim a
   clean check, and must not claim a change either. Unless a legal source
   really did change (then the human review path below still applies, and the
   errors are listed with it), edit nothing and open no pull request. The stamp
   keeps last week's date, which is still true. Re-poll the watcher (/run) once
   the upstream is back, then kick this workflow (/dispatch). */
if (unreadable.length && !legalMoved.length) {
  process.stdout.write(JSON.stringify({
    abort: `${unreadable.length} of ${sources.length} sources could not be read this run (`
      + unreadable.map((s) => `${s.id}${s.error ? ': ' + s.error : ''}`).join('; ')
      + '). Nothing applied. Re-poll the watcher with /run once the upstream is back, then /dispatch.',
    runDate: RUN_DATE,
    lastRunAt,
    unreadable: unreadable.map((s) => s.id),
    edited: false
  }, null, 2));
  process.exit(0);
}

const summary = {
  runDate: RUN_DATE,
  lastRunAt,
  edited: true,
  legalReview: legalMoved.length > 0,
  legalSources: legalMoved.map((s) => ({ id: s.id, status: s.status })),
  badge: { files: 0, occurrences: 0, text: '' },
  currency: [],
  errors: unreadable.map((s) => `${s.id} could not be read this run${s.error ? ' (' + s.error + ')' : ''}; it was not checked`)
};

/* ---------------------------------------------------------------- stamps */
/* Decided per province: a change in Ontario law says nothing about a BC page.
   Ontario source ids start with "on-". Every other id is a BC source. */
const touches = (id, prov) => (id.startsWith('on-') ? 'on' : 'bc') === prov;
const QUIET = 'Checked automatically every Monday. No change found.';
const REVIEW = 'Checked automatically every Monday. The latest check found a change in the law, and we are reviewing it now.';
const states = [];

for (const prov of ['bc', 'on']) {
  const moved = legalMoved.some((s) => touches(s.id, prov));
  const unread = unreadable.some((s) => touches(s.id, prov));
  if (!moved && unread) {
    states.push(`${prov.toUpperCase()}: left alone, a source could not be read`);
    continue;
  }
  const note = moved ? REVIEW : QUIET;
  for (const rel of PAGES[prov]) {
    const before = read(rel);
    const hits = (before.match(STAMP_RX) || []).length + (before.match(NOTE_RX) || []).length;
    if (!hits) continue;
    let after = before.replace(NOTE_RX, note);
    /* A legal week never moves the date. */
    if (!moved) after = after.replace(STAMP_RX, `$1Law checked ${RUN_DATE}$2`);
    write(rel, after);
    summary.badge.files += 1;
    summary.badge.occurrences += hits;
  }
  states.push(`${prov.toUpperCase()}: ${moved ? 'date held. ' : `Law checked ${RUN_DATE}. `}${note}`);
}
summary.badge.text = states.join(' | ');

/* Zero stamps means the markup changed and this script no longer fits it. */
if (!summary.badge.occurrences) summary.errors.push('no "Law checked" stamp was found on any page');

for (const s of stampsMoved) {
  summary.currency.push(`${CURRENCY[s.id]}: ${(s.removedSample || [])[0]} -> ${(s.addedSample || [])[0]}`);
}

/* monitoring.html is never edited here. Its rows are the record. */
process.stdout.write(JSON.stringify(summary, null, 2));
