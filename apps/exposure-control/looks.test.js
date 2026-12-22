const assert = require('node:assert/strict');
const { test } = require('node:test');
const Looks = require('./looks.js');

test('a day becomes hourly means, and an hour without a reading stays empty', () => {
  assert.deepEqual(Looks.hours([20, 20, 40, 40], 2), [20, 40]);
  assert.deepEqual(Looks.hours([null, 5, 7, 9], 2), [5, 8], 'a gap is left out of the mean');
  assert.deepEqual(Looks.hours([null, null, 5, 5], 2), [null, 5]);
  assert.deepEqual(Looks.hours([], 3), [null, null, null]);
  assert.equal(Looks.hours(new Array(289).fill(1)).length, 24);
});

test('a field stands on zero, fills its frame at full and never overflows it', () => {
  const field = (means, full) => Looks.field(means, { width: 40, height: 100, full }).match(/ d="([^"]*)"/g).map((d) => d.slice(4, -1));
  assert.deepEqual(field([.25, .5, 1, .5], 1), ['M0 100V75H10V50H20V0H30V100z', 'M30 100V50h10V100z']);
  assert.deepEqual(field([9, 9, 9, 9], 1), ['M0 100V0H10V0H20V0H30V100z', 'M30 100V0h10V100z']);
  // A gap closes the shape instead of drawing a slope through missing hours.
  assert.deepEqual(field([.5, null, .5, null], 1), ['M0 100V50H10V100zM20 100V50H30V100z', '']);
  assert.match(Looks.field([0, 0]), /class="field-now"/);
  assert.doesNotMatch(Looks.field([0, 0], { full: 0 }), /NaN|Infinity/);
});

test('markup helpers escape every character that could end an attribute', () => {
  assert.equal(Looks.escape('<a href="x">\'&'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  assert.equal(Looks.escape(null), '');
});

const sgt = 'Asia/Singapore';
const at = (text) => Date.parse(text + ':00+08:00');
const runs = (schedule, from, to, zone = sgt) => Looks.cronRuns(schedule, zone, at(from), at(to)).map((run) => new Date(run + 8 * 3600000).toISOString().slice(5, 16).replace('T', ' '));

test('a schedule runs when Kubernetes would run it, in the zone of the job', () => {
  assert.deepEqual(runs('30 2 * * *', '2026-12-22T20:00', '2026-12-24T20:00'), ['12-23 02:30', '12-24 02:30']);
  assert.deepEqual(runs('*/15 * * * *', '2026-12-22T20:00', '2026-12-22T20:45'), ['12-22 20:15', '12-22 20:30', '12-22 20:45'], 'a run at this very minute has already started');
  // Limited by both date and weekday, a job runs on either: Mondays, and the first.
  assert.deepEqual(runs('15 0 1 * 1', '2026-12-22T20:00', '2027-01-05T00:00'), ['12-28 00:15', '01-01 00:15', '01-04 00:15']);
  assert.deepEqual(runs('0 9 * JAN Sun,Tue', '2026-12-22T20:00', '2027-01-06T00:00'), ['01-03 09:00', '01-05 09:00']);
  assert.deepEqual(runs('0 9 * * 7', '2026-12-22T20:00', '2026-12-28T00:00'), ['12-27 09:00'], 'seven is also Sunday');
  assert.deepEqual(runs('0 12-20/4 * * *', '2026-12-23T00:00', '2026-12-24T00:00'), ['12-23 12:00', '12-23 16:00', '12-23 20:00']);
  assert.deepEqual(runs('0 0 * * *', '2026-12-22T20:00', '2026-12-23T20:00', 'UTC'), ['12-23 08:00']);
  // A clock that springs forward keeps the job at its wall time.
  assert.deepEqual([0, 86400000].map((day) => new Date(Looks.cronNext('0 9 * * *', 'America/New_York', Date.parse('2027-03-13T00:00:00Z') + day)).toISOString()), ['2027-03-13T14:00:00.000Z', '2027-03-14T13:00:00.000Z']);
});

test('a schedule that cannot be read shows no runs and keeps its own text', () => {
  for (const schedule of ['', '@daily', '60 * * * *', '* * * *', '5-1 * * * *', '*/0 * * * *', 'x y z a b', '0 0 30 2 *']) {
    assert.equal(Looks.cronNext(schedule, sgt, at('2026-12-22T20:00')), null, schedule);
  }
  assert.equal(Looks.cronWords('@daily'), '@daily');
  assert.equal(Looks.cronNext('0 0 * * *', 'Not/AZone', 0), null);
});

test('a schedule reads in as few words as it can', () => {
  const words = {
    '* * * * *': 'Every minute', '*/15 * * * *': 'Every 15 min', '5 * * * *': 'Hourly :05', '0 */6 * * *': 'Every 6 h',
    '30 2 * * *': 'Daily 02:30', '40 4 * * 1,4': 'Mon, Thu 04:40', '15 0 1 * 1': 'Mon, 1st 00:15', '0 9 * * 1-5': 'Mon–Fri 09:00',
    '0 9 * * 0': 'Sun 09:00', '0 3 1,15 * *': '1st, 15th 03:00', '0 3 25 12 *': '25 Dec 03:00', '0,7,14,21 5 * * *': '0,7,14,21 5 * * *',
  };
  for (const [schedule, text] of Object.entries(words)) assert.equal(Looks.cronWords(schedule), text);
});

test('the dial has one numbered ring per job and marks the coming day', () => {
  const now = at('2026-12-22T20:00');
  const job = (id, schedule, more) => ({ id, schedule, timeZone: sgt, ...more });
  const draw = (jobs, when = now) => Looks.dial(jobs, { now: when, timeZone: sgt });
  assert.equal(Looks.turnOf(at('2026-12-22T18:00'), sgt), .75);

  const art = draw([job('often', '*/15 * * * *'), job('night', '30 2 * * *', { state: 'failed' }), job('later', '0 6 * * 6'), job('off', '0 1 * * *', { suspended: true, state: 'suspended' })]);
  const [face, marks, names] = art.split('</svg>');
  const part = (sheet, id) => sheet.split('<g data-ring="').find((ring) => ring.startsWith(id + '"')) || '';
  assert.equal((face.match(/class="dial-track"/g) || []).length, 4);
  assert.equal((names.match(/class="dial-name"/g) || []).length, 4);
  assert.match(part(marks, 'often'), /dial-runs is-dense/);
  assert.equal((part(marks, 'often').match(/M/g) || []).length, 95, 'the mark beneath the ring number gives way');
  assert.equal((part(marks, 'night').match(/M/g) || []).length, 1);
  assert.match(part(face, 'night'), /data-state="failed"/);
  assert.match(part(face, 'later'), /dial-later/, 'a run after tomorrow is only hinted at');
  assert.doesNotMatch(part(face, 'often') + part(face, 'night') + part(face, 'off'), /dial-later/);
  assert.doesNotMatch(part(marks, 'off'), /<path/);
  assert.match(draw([job('a', '* * * * *')]), /data-solid/, 'a run every minute is a band, not 1440 lines');
  assert.match(draw([job('a', '0 0 * * *', { state: 'running' })]), /class="dial-run"/);

  // Numbers leave the hour that the hand or a mark is using.
  const spot = (jobs, when) => / x="([\d.]+)"/.exec(draw(jobs, when).split('class="dial-name"')[1])[1];
  assert.equal(spot([job('a', '0 3 * * *')]), '300');
  assert.notEqual(spot([job('a', '0 12 * * *')]), '300');
  assert.notEqual(spot([job('a', '0 3 * * *')], at('2026-12-22T12:05')), '300');
  assert.doesNotMatch(draw([]) + draw([job('a', 'nonsense')]), /NaN|undefined/);
  assert.doesNotMatch(draw([job('"><x', '0 1 * * *')]), /<x/);
});

test('a day of light fills an opening and each halving takes the same step', () => {
  assert.equal(Looks.light(null), 1);
  assert.equal(Looks.light(24), 1);
  assert.equal(Looks.light(168), 1);
  const steps = [12, 6, 3, 1.5].map((left) => Looks.light(left * 2) - Looks.light(left));
  for (const step of steps) assert.ok(Math.abs(step - steps[0]) < 1e-9);
  for (const left of [1 / 12, 0, -3]) assert.equal(Looks.light(left), .08, 'the last minutes keep an ember');
});

test('gates are numbered in one run and a closed one says why', () => {
  const target = (name, more) => ({ name, url: 'https://' + name + '.example.test', state: 'ready', statusCode: 200, detail: 'HTTP 200 matched.', ...more });
  const wall = Looks.gates([
    { name: 'Home <1>', targets: [target('nas'), target('router', { state: 'degraded', statusCode: 502, detail: 'HTTP 502 did not match.' })] },
    { id: 'media', targets: [target('films', { state: 'blocked', statusCode: 0, detail: 'connect "refused"' })] },
    { name: 'Empty' },
  ]);
  const gates = [...wall.matchAll(/<li><a href="([^"]*)"([^>]*)><b>(\d+)<\/b><span>([^<]*)(?:<small>([^<]*)<\/small>)?<\/span>/g)];
  assert.deepEqual(gates.map(([, , , number, name, why]) => [number, name, why]), [['1', 'nas', undefined], ['2', 'router', 'HTTP 502'], ['3', 'films', 'connect &quot;refused&quot;']]);
  assert.deepEqual(gates.map(([, , attributes]) => attributes.includes('data-closed')), [false, true, true]);
  assert.match(gates[1][2], /aria-keyshortcuts="2" data-closed title="HTTP 502 did not match\."/);
  assert.match(wall, /<h2>Home &lt;1&gt;<\/h2>.*<h2>media<\/h2>/);
  assert.equal((wall.match(/--across:2/g) || []).length, 3, 'every band keeps the same columns');

  const many = Looks.gates([{ name: 'All', targets: Array.from({ length: 11 }, (_, i) => target('t' + i)) }]);
  assert.equal((many.match(/aria-keyshortcuts/g) || []).length, 9, 'a tenth gate has no key');
  assert.match(many, /--across:4/);
  const unlit = Looks.gates(null);
  assert.equal((unlit.match(/<li aria-hidden="true"><a><b>\d<\/b>/g) || []).length, 9);
  assert.doesNotMatch(unlit + Looks.gates([]), /href|undefined|Infinity/);
});

test('the filler is the same for the same name and only looks like cipher', () => {
  assert.equal(Looks.cipher('TOKEN', 240), Looks.cipher('TOKEN', 240));
  assert.equal(Looks.cipher('TOKEN', 240).slice(0, 30), Looks.cipher('TOKEN', 30));
  assert.notEqual(Looks.cipher('TOKEN', 30), Looks.cipher('TOKEN_2', 30));
  for (const seed of ['', null, 'a', '\u{1f511}']) assert.match(Looks.cipher(seed, 500), /^[A-Za-z0-9+/]{500}$/);
});

test('the wall lists every secret once under its namespace, in words a screen reader can use', () => {
  const secret = (namespace, name, keys, more) => ({ namespace, name, keys, keyCount: keys.length, existsLive: true, ...more });
  const wall = Looks.vault([secret('default', 'books', ['A', 'B"<i>']), secret('network', 'tunnel', ['TOKEN']), secret('default', 'films', [], { existsLive: false })]);
  assert.deepEqual([...wall.matchAll(/<h2[^>]*>([^<]+)</g)].map(([, name]) => name), ['default', 'network']);
  assert.deepEqual([...wall.matchAll(/aria-label="([^"]*)" data-secret-namespace="([^"]*)" data-secret-name="([^"]*)"/g)].map((match) => match.slice(1)), [
    ['books, 2 keys', 'default', 'books'], ['films, 0 keys, not live', 'default', 'films'], ['tunnel, 1 key', 'network', 'tunnel'],
  ]);
  assert.deepEqual([...wall.matchAll(/--i:(\d+)/g)].map(([, row]) => Number(row)), [1, 2, 3, 4, 5], 'names clear from the top down');
  assert.match(wall, /<span class="cf-keys">A B&quot;&lt;i&gt; <\/span>/);
  assert.equal((wall.match(/<em>Not live<\/em>/g) || []).length, 1);
  assert.doesNotMatch(wall, /<i>[^\d]|undefined/);
  assert.equal(Looks.vault([]) + Looks.vault(null), '');
});
