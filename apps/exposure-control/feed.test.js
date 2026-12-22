const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const Feed = require('./feed.js');

const read = (file) => fs.readFileSync(__dirname + '/' + file, 'utf8');
const count = (text, pattern) => (text.match(pattern) || []).length;
const event = (overrides = {}) => ({
  id: 'commit:abc', at: '2026-11-21T15:49:13.000Z', kind: 'commit',
  actor: { name: 'renovate', kind: 'bot', icon: 'cycle' }, via: 'git', text: 'Update jackett to v2', detail: null,
  area: 'jackett', areas: ['jackett'], tone: 'neutral', failed: false, pinned: false,
  tags: [['state', 'applied']], links: [], quote: null, progress: null, ...overrides,
});

test('the headline states its meaning in text and the counters never print an unread count as zero', () => {
  assert.match(Feed.headlineMarkup('stalled'), /<span class="sr-only">Activity: stalled<\/span><span class="feed-word" style="--letters:7" aria-hidden="true">Stalled<\/span>/);
  assert.match(Feed.headlineMarkup('in-sync'), /Activity: in sync.*>In sync</s);
  assert.match(Feed.headlineMarkup('syncing'), /Activity: syncing/);
  assert.match(Feed.headlineMarkup('nonsense'), /Activity: no signal.*>No signal</s);
  assert.equal(Feed.stateOf('toString'), 'unknown', 'only listed states colour the band');

  const counters = Feed.countersMarkup({ hours: 24, commits: 9, rollouts: 0, failed: 2 });
  assert.match(counters, /<div><dt>commits<\/dt><dd><span data-roll="9">9<\/span><\/dd><\/div>/);
  assert.match(counters, /<dt>rollouts<\/dt><dd><span data-roll="0">0<\/span>/);
  assert.match(counters, /<div data-tone="danger"><dt>failed<\/dt>/);
  assert.match(counters, /<dt>24 h<\/dt><\/div>$/);
  assert.doesNotMatch(Feed.countersMarkup({ failed: 0 }), /data-tone/);
  const blind = Feed.countersMarkup({ commits: null, rollouts: undefined, failed: null });
  assert.equal(count(blind, /<span aria-label="unavailable">—<\/span>/g), 3);
  assert.doesNotMatch(blind, /data-tone|>0</);
  assert.equal(count(Feed.countersMarkup(), /unavailable/g), 3);
});

test('the status line speaks only to name a source that could not be read', () => {
  assert.equal(Feed.statusLine({ sources: { git: 'live', flux: 'live', jobs: 'live', panel: 'live' } }), '');
  assert.equal(Feed.statusLine({ sources: { git: 'unconfigured', flux: 'unavailable', panel: 'live' } }), 'No git, flux');
  assert.equal(Feed.statusLine(null), '');
});

test('the tape counts the last 24 clock hours, the current one last', () => {
  const now = Date.parse('2026-11-21T15:49:00Z');
  const at = (value, extra) => event({ at: value, ...extra });
  const slots = Feed.hours([
    at('2026-11-21T15:00:00Z'), at('2026-11-21T15:48:59Z', { failed: true }), at('2026-11-21T14:59:59Z'),
    at('2026-11-20T16:00:00Z'), at('2026-11-20T15:59:59Z'), at('2026-11-21T16:00:00Z'), at('not a date'),
  ], now);
  assert.equal(slots.length, 24);
  assert.deepEqual([slots[23].count, slots[23].failed, slots[22].count, slots[22].failed, slots[0].count], [2, true, 1, false, 1]);
  assert.equal(slots.reduce((sum, slot) => sum + slot.count, 0), 4, 'older, future and undated events stay off the tape');
  assert.equal(slots[23].at, Date.parse('2026-11-21T15:00:00Z'));
  assert.equal(Feed.hours(null, now).every((slot) => slot.count === 0), true);
});

test('views filter by actor, kind, failure or area, and unknown views fall back to everything', () => {
  const events = [
    event({ id: 'a', actor: { name: 'khzaw', kind: 'person' } }),
    event({ id: 'b', kind: 'rollout', actor: { name: 'flux', kind: 'bot' }, failed: true }),
    event({ id: 'c', kind: 'reconcile', area: 'radarr', areas: ['radarr'] }),
    event({ id: 'd', kind: 'job', area: null, areas: [] }),
  ];
  const ids = (view) => Feed.select(events, view).map((item) => item.id);
  assert.deepEqual(ids('all'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids('people'), ['a']);
  assert.deepEqual(ids('bots'), ['b', 'c', 'd']);
  assert.deepEqual(ids('rollouts'), ['b', 'c']);
  assert.deepEqual(ids('failed'), ['b']);
  assert.deepEqual(ids('area:radarr'), ['c']);
  assert.deepEqual(ids('area:missing'), []);
  assert.deepEqual(ids('nonsense'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(Feed.select(null, 'all'), []);
});

test('one filter is pressed, failures are counted and a chosen area joins the row', () => {
  const events = [
    ...Array.from({ length: 4 }, (_, index) => event({ id: 'j' + index })),
    ...Array.from({ length: 3 }, (_, index) => event({ id: 'r' + index, area: 'radarr', areas: ['radarr'], failed: index === 0 })),
    ...Array.from({ length: 3 }, (_, index) => event({ id: 'b' + index, area: 'blog', areas: ['blog', 'jackett'] })),
    event({ id: 'x', area: '<img>', areas: ['<img>'] }),
  ];
  const all = Feed.filtersMarkup(events, 'all');
  assert.equal(count(all, /<button type="button" class="feed-key"/g), 5);
  assert.equal(count(all, /aria-pressed="true"/g), 1);
  assert.match(all, /data-feed-view="all" aria-pressed="true">All</);
  assert.match(all, /data-feed-view="failed" aria-pressed="false">Failed&nbsp;1</);
  assert.match(Feed.filtersMarkup([], 'all'), />Failed</);
  assert.match(Feed.filtersMarkup(events, 'nonsense'), /data-feed-view="all" aria-pressed="true"/);

  const chosen = Feed.filtersMarkup(events, 'area:<img>');
  assert.match(chosen, /data-feed-view="area:&lt;img&gt;" aria-pressed="true">&lt;img&gt;</);
  assert.equal(count(chosen, /aria-pressed="true"/g), 1);
  assert.doesNotMatch(chosen, /<img>/);

  // Every area an event touched counts, and ties break by name.
  const areas = Feed.areasMarkup(events, 'area:blog', 3);
  assert.deepEqual([...areas.matchAll(/data-feed-view="area:([^"]+)" aria-pressed="(\w+)" style="--i:\d;--share:([\d.]+)%"><span>[^<]+<\/span>(\d+)</g)].map((match) => match.slice(1)), [
    ['jackett', 'false', '100.0', '7'], ['blog', 'true', '42.9', '3'], ['radarr', 'false', '42.9', '3'],
  ]);
  assert.equal(Feed.select(events, 'area:jackett').length, 7, 'the count is what choosing the area shows');
  assert.doesNotMatch(Feed.areasMarkup(events, 'all'), /<img>/);
  assert.equal(Feed.areasMarkup([], 'all'), '');
});

test('a subject drops the prefix its area column repeats', () => {
  assert.equal(Feed.subject('jackett: update to v2', ['jackett']), 'Update to v2');
  assert.equal(Feed.subject('chore(deps): update jackett', []), 'Update jackett');
  assert.equal(Feed.subject('docs: explain areas', ['jackett']), 'docs: explain areas');
  assert.equal(Feed.subject('Rolled out jackett', ['jackett']), 'Rolled out jackett');
  assert.equal(Feed.subject(null, []), '');
});

test('a row shows Singapore time, escapes everything it was given and follows only repository links', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const row = Feed.rowMarkup(event({
    id: hostile, text: hostile, detail: hostile, area: hostile, via: hostile,
    actor: { name: hostile, kind: 'person' },
    tags: [[hostile, hostile]],
    links: [
      { label: 'evil', href: 'javascript:alert(1)' },
      { label: 'abc1234', href: 'https://github.com/khzaw/rangoonpulse/commit/abc' },
      { label: 'elsewhere', href: 'https://example.test/' },
      { label: hostile, href: 'https://github.com/"onmouseover="x' },
    ],
    quote: { actor: { name: hostile, icon: hostile }, via: hostile, at: '2026-11-21T15:40:00Z', text: hostile, more: 2 },
  }));
  assert.doesNotMatch(row, /<img/);
  assert.doesNotMatch(row, /javascript:|example\.test/);
  assert.doesNotMatch(row, /href="[^"]*"onmouseover/);
  assert.equal(count(row, /<a href="https:\/\/github\.com\/[^"]*" target="_blank" rel="noreferrer">/g), 2);
  assert.match(row, /commit\/abc" target="_blank" rel="noreferrer">&lt;img src=x onerror=alert\(1\)&gt;<\/a>/, 'the subject is the first link');
  assert.match(row, /<time datetime="2026-11-21T15:49:13\.000Z" title="Sat, 21 Nov 2026, 23:49:13 SGT">23:49<\/time>/);
  assert.match(row, /title="&lt;img src=x onerror=alert\(1\)&gt; 23:40, 2 more"/);

  const plain = Feed.rowMarkup(event({ area: null, tags: [], detail: null }));
  assert.doesNotMatch(plain, /feed-area|feed-tag|feed-note|feed-meter|<a /);
  assert.match(plain, /<span class="feed-who">renovate<\/span>/);
  assert.match(Feed.rowMarkup(event({ at: 'not a date' })), /<time>--:--<\/time>/);
  assert.match(Feed.rowMarkup(event()), /<button type="button" class="feed-area" data-feed-view="area:jackett">jackett<\/button>/);
});

test('tags appear only for what a row does not already say, and pinned rows show how long the condition has held', () => {
  const tags = (overrides) => [...Feed.rowMarkup(event(overrides)).matchAll(/<span class="feed-tag"(?: data-tone="(\w+)")?>([^<]+)</g)].map((match) => [match[2], match[1] || '']);
  assert.deepEqual(tags({ tags: [['state', 'applied'], ['status', 'deployed'], ['run', 'succeeded'], ['rev', '12'], ['status', 'failed'], ['run', 'running']] }), []);
  assert.deepEqual(tags({ tags: [['state', 'pending'], ['auth', 'none'], ['auth', 'cf-access'], ['ttl', '2h'], ['trigger', 'manual']] }), [['pending', 'warning'], ['no sign-in', 'warning'], ['cf-access', ''], ['2h', ''], ['trigger manual', '']]);
  assert.deepEqual(tags({ tone: 'danger', failed: true, tags: [['reason', 'UpgradeFailed']] }), [['UpgradeFailed', '']]);
  assert.deepEqual(tags({ tone: 'danger', failed: true, detail: 'timed out', tags: [['reason', 'UpgradeFailed']] }), []);
  assert.deepEqual(tags({ tags: [['reason', 'Progressing']] }), []);

  const now = Date.parse('2026-11-21T16:15:13Z');
  assert.match(Feed.rowMarkup(event({ pinned: true }), { now }), /<span class="sr-only">for <\/span>26m<\/time>/);
  assert.deepEqual([Feed.age(new Date(now - 59 * 60000), now), Feed.age(new Date(now - 60 * 60000), now), Feed.age(new Date(now - 49 * 3600000), now), Feed.age(new Date(now + 5000), now)], ['59m', '1h', '2d', '0m']);
});

test('progress is a measured bar only when there is something to measure against', () => {
  const measured = Feed.rowMarkup(event({ progress: { ratio: 0.6, label: '48 s of ~2 min' } }));
  assert.match(measured, /class="feed-meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="60" aria-label="48 s of ~2 min" style="--done:60\.0%"/);
  assert.match(measured, /<span class="feed-tag">48 s of ~2 min<\/span>/);
  const open = Feed.rowMarkup(event({ progress: { ratio: null, label: 'in progress' } }));
  assert.match(open, /class="feed-meter is-indeterminate" role="progressbar" aria-label="in progress"/);
  assert.doesNotMatch(open, /aria-valuenow|class="feed-tag">in progress/);
  assert.match(Feed.rowMarkup(event({ progress: { ratio: 7, label: 'x' } })), /--done:100\.0%/);
  assert.match(Feed.rowMarkup(event({ progress: { ratio: -1, label: 'x' } })), /--done:0\.0%/);
});

test('the list groups pinned conditions under Now, then by Singapore day, and pages older rows', () => {
  const events = [
    event({ id: 'pin', pinned: true }),
    event({ id: 'late', at: '2026-11-21T16:30:00Z' }),
    event({ id: 'early', at: '2026-11-21T15:59:59Z' }),
    event({ id: 'older', at: '2026-11-20T10:00:00Z' }),
  ];
  const markup = Feed.listMarkup(events, { limit: 3, fresh: new Set(['early']), now: Date.parse('2026-11-21T17:00:00Z') });
  assert.deepEqual([...markup.matchAll(/<h2>([^<]+)</g)].map((match) => match[1]), ['Now', 'Sun 22 Nov', 'Sat 21 Nov'], '16:00 UTC is midnight in Singapore');
  assert.equal(count(markup, /<li class="feed-row/g), 3);
  assert.equal(count(markup, /class="feed-row is-new"/g), 1);
  assert.match(markup, /class="feed-row is-new" data-id="early"/);
  assert.match(markup, /<button type="button" class="feed-key feed-more" data-feed-more>Older 1<\/button>/);
  assert.deepEqual([...markup.matchAll(/style="--i:(\d+)"/g)].map((match) => match[1]), ['0', '1', '2']);

  assert.doesNotMatch(Feed.listMarkup(events, { limit: 40 }), /data-feed-more/);
  assert.match(Feed.listMarkup([], { empty: '<nothing>' }), /<p class="feed-none">&lt;nothing&gt;<\/p>/);
  assert.match(Feed.listMarkup(null), />Nothing</);
  assert.equal(count(Feed.waitingMarkup(3), /<li class="feed-row is-waiting">/g), 3);
  assert.match(Feed.waitingMarkup(1), /^<ol aria-hidden="true">/);
});

test('the feed module is delivered as a versioned asset ahead of the application script', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('/assets/feed.js') > html.indexOf('/assets/fx.js'));
  assert.ok(html.indexOf('/assets/feed.js') < html.indexOf('/assets/app.js'));
  const server = read('server.js');
  assert.match(server, /"\/assets\/feed.js"/);
  assert.match(server, /feed\\.js\|/);
  assert.match(server, /require\("\.\/activity-feed\.js"\)/);
  const kustomization = read('kustomization.yaml');
  assert.match(kustomization, /- feed.js/);
  assert.match(kustomization, /- activity-feed.js/);
  const checks = fs.readFileSync(__dirname + '/../../package.json', 'utf8');
  assert.match(checks, /node --check apps\/exposure-control\/feed.js/);
  assert.match(checks, /node --check apps\/exposure-control\/activity-feed.js/);

  // As a browser script it defines one global and needs nothing but Intl.
  const context = vm.createContext({ window: {}, Intl });
  context.window = context;
  vm.runInContext(read('feed.js'), context);
  assert.equal(typeof context.Feed.listMarkup, 'function');
});

test('the page keeps its state readable without colour or motion', () => {
  const html = read('index.html');
  const section = html.slice(html.indexOf('<section id="activity"'), html.indexOf('<section id="exposure"'));
  assert.match(section, /<h1 id="feedHeadline"/);
  assert.match(section, /id="feedFilters" class="feed-filters" role="group" aria-label="Filter activity"/);
  assert.match(section, /id="feedStatus" role="status"/);
  assert.match(section, /id="feedHours" class="spectrum tape" role="slider" aria-label="Events by hour" aria-valuemin="0" aria-valuemax="23"/);
  assert.match(html, /data-page-title="Activity" href="#activity"/);

  const css = read('styles.css');
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduced, /animation: none !important/);
  // The rule that brings rows in together must not outlive a change of view.
  const app = read('app.js');
  assert.match(app, /feedListEl\.classList\.toggle\('is-swapping', swap\)/);
  assert.match(app, /if \(activePage === 'activity'\) loadActivity\(\);/);
  assert.match(app, /request\(force \? '\/api\/activity\?force=1' : '\/api\/activity', 'GET'\)/);
});
