const assert = require('node:assert/strict');
const { test } = require('node:test');
const Looks = require('./looks.js');

// Every change a 24-hour clock makes, by place: units, tens, and midnight.
const CHANGES = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8], [8, 9], [9, 0], [5, 0], [2, 0], [3, 0]];
const outline = (path) => path.match(/-?[\d.]+/g).map(Number);
const frame = (path) => {
  const numbers = outline(path);
  const [xs, ys] = [0, 1].map((odd) => numbers.filter((_, index) => index % 2 === odd));
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const alike = (one, other, slack, message) => one.forEach((value, index) => assert.ok(Math.abs(value - other[index]) <= slack, message + ': ' + one + ' and ' + other));

test('a numeral bends into the next one and ends exactly on it', () => {
  for (const [from, to] of [...CHANGES, ...Array.from({ length: 10 }, (_, digit) => [null, digit])]) {
    const bend = Looks.bend(from, to);
    const name = from + ' to ' + to;
    if (from !== null) alike(frame(Looks.trace(bend(0))), frame(Looks.numeral(from)), 1.5, name + ' starts');
    alike(frame(Looks.trace(bend(1))), frame(Looks.numeral(to)), 1.5, name + ' ends');
    for (const t of [.2, .5, .8]) {
      const path = Looks.trace(bend(t));
      assert.doesNotMatch(path, /NaN|Infinity/);
      const [left, top, right, bottom] = frame(path);
      assert.ok(left > -810 && right < 910 && top > -500 && bottom < 1226, name + ' swings too far: ' + [left, top, right, bottom]);
    }
  }
});

test('a stroke keeps its length while it bends, and can be sent on from any point of the way', () => {
  const reach = (form) => form.long.reduce((sum, step) => sum + step, 0);
  for (const [from, to] of CHANGES) {
    const bend = Looks.bend(from, to);
    assert.ok(Math.abs(reach(bend(.5)) - (reach(bend(0)) + reach(bend(1))) / 2) < 1, from + ' to ' + to);
  }
  const caught = Looks.bend(3, 4)(.4);
  assert.equal(Looks.trace(Looks.bend(caught, 7)(0)), Looks.trace(caught));
});

test('the first numeral of a line begins it, whatever its width', () => {
  for (let digit = 0; digit < 10; digit += 1) {
    const [x, after] = Looks.lead(digit);
    const [left, , right] = frame(Looks.numeral(digit));
    assert.ok(Math.abs(x + left - 20) < .01);
    assert.ok(after > x + right, 'the next cell is clear of a ' + digit);
  }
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

test('a share reaches as far along the ruler as the time it has left', () => {
  [.25, .5, 1, 2, 6, 12, 24].forEach((mark, step) => assert.ok(Math.abs(Looks.reach(mark) - (step + 1) / 8) < 1e-9, mark + 'h'));
  assert.equal(Looks.reach(null), 1);
  assert.equal(Looks.reach(48), 7 / 8, 'more than a day is still not for good');
  assert.equal(Looks.reach(0), 0);
  assert.equal(Looks.reach(-1), 0);
  let last = 1;
  for (let left = 30; left > 0; left -= .05) { const next = Looks.reach(left); assert.ok(next <= last); last = next; }
});

// Widths in em as a browser measures them: every letter .4, .7 or 1.3 wide.
const word = (text) => Looks.ink(text, [.4, .7, 1.3].map((width) => width * text.length));
const NAMES = ['CHARTDB', 'BENTOPDF', 'BOOKORBIT', 'COMICARR', 'MINIFLUX', 'SEERRNG', 'INTERVIEW PREP', 'KROKI', 'TUNARR', 'VAULTWARDEN', 'IRIS OPENCLAW UI', 'ATHENA HERMES'];
const STAGES = [[346, 446], [558, 240], [633, 740], [704, 960], [1360, 740], [1832, 900]];
const lay = (names, [width, height]) => Looks.typeWall(names, { width, height, floor: 30 });
const near = (a, b, why) => assert.ok(Math.abs(a - b) < .01, why + ': ' + a + ' is not ' + b);

test('names fill the stage: every line from margin to margin, the last at the foot', () => {
  for (const stage of STAGES) {
    const { size, height, places } = lay(NAMES.map(word), stage);
    near(height, stage[1], stage.join(' by '));
    const lines = Map.groupBy(places, (place) => place.line);
    let foot = 0;
    for (const line of lines.values()) {
      near(line[0].box[0], 0, 'left margin');
      near(line[line.length - 1].box[0] + line[line.length - 1].box[2], stage[0], 'right margin');
      assert.ok(line[0].box[1] >= foot, 'lines do not overlap');
      foot = line[0].box[1] + line[0].box[3];
      line.forEach((place, index) => {
        assert.ok(place.setting >= 50 && place.setting <= 200);
        // What answers the pointer has no gaps.
        if (index) near(place.left, line[index - 1].left + line[index - 1].width, 'the next name begins where one ends');
      });
    }
    near(foot, height, 'foot');
    assert.ok(size >= 30);
  }
  assert.deepEqual(lay([], [800, 600]).places, []);
  assert.ok(lay([word('KROKI')], [800, 600]).places[0].box[2] <= 800.01, 'a single name keeps within its measure');
});

test('a public name leaves the wall for a strip of its own, with its time at the far end', () => {
  const strip = { above: 44, below: 18, time: word('00M') };
  for (const stage of STAGES) {
    const names = NAMES.map(word);
    names[4].strip = strip;
    names[5].strip = { ...strip, time: null };
    const { size, height, places } = lay(names, stage);
    const wall = places.filter((place) => !place.strip);
    assert.deepEqual(places.map((place) => place.strip), NAMES.map((_, index) => index === 4 || index === 5));
    assert.ok(height >= stage[1] - 1 || wall.length, 'the stage is used');
    for (const place of [places[4], places[5]]) {
      assert.equal(place.width, stage[0]);
      near(place.height, 62 + .7 * place.size, 'its name and what stands above and below it');
      assert.ok(place.size >= size);
      for (const name of wall) assert.ok(name.box[1] + name.box[3] <= place.top + .01 || name.box[1] >= place.top + place.height - .01, 'no name behind a strip');
    }
    assert.ok(places[5].top >= places[4].top + places[4].height, 'two strips keep their order');
  }
  // With too much to show the names stay large enough to press, and the wall grows instead.
  const crowded = NAMES.map((name) => ({ ...word(name), strip }));
  crowded[0].strip = undefined;
  const { size, height } = lay(crowded, [346, 446]);
  assert.equal(size, 30);
  assert.ok(height > 446);
});

test('a name under the pointer opens up and its line keeps to its measure', () => {
  const { places } = lay(NAMES.map(word), [1360, 740]);
  const line = places.map((place) => place.line).find((other) => other.names.length > 1);
  const calm = Looks.setLine(line, 1360);
  const wide = Looks.setLine(line, 1360, 0);
  assert.ok(wide[0].box[2] > calm[0].box[2]);
  assert.ok(wide[1].box[2] < calm[1].box[2]);
  near(wide[wide.length - 1].box[0] + wide[wide.length - 1].box[2], 1360, 'right margin');
});

test('a line that changes size on the way stays within its margins', () => {
  const steps = (ratio) => Looks.easing(ratio).slice(7, -1).split(',').map(Number);
  const plain = steps();
  assert.deepEqual([plain[0], plain[plain.length - 1]], [0, 1]);
  assert.ok(plain.every((step, index) => !index || step >= plain[index - 1]));
  // One line as wide as before: what it loses in size it gains in width of letter.
  for (const ratio of [.5, .8, 1.4, 2]) {
    const bent = steps(ratio);
    plain.forEach((done, index) => near((1 + (ratio - 1) * done) * (1 + (1 / ratio - 1) * bent[index]), 1, 'measure on the way'));
  }
});

test('only names that would pass over another are taken down on the way', () => {
  const move = (name, from, to) => ({ name, from: [...from, 100, 20], to: [...to, 100, 20] });
  const down = (...moves) => [...Looks.crossing(moves)].map((one) => one.name);
  assert.deepEqual(down(move('a', [0, 0], [0, 40]), move('b', [120, 0], [120, 40])), [], 'side by side');
  assert.deepEqual(down(move('a', [0, 0], [0, 40]), move('b', [0, 40], [0, 80])), [], 'one after the other');
  assert.deepEqual(down(move('still', [100, 0], [100, 0]), move('far', [0, 0], [240, 0])), ['far'], 'the one with further to go gives way');
  assert.deepEqual(down(move('a', [0, 0], [0, 0]), move('b', [120, 0], [120, 0]), move('over both', [240, 0], [-120, 0])), ['over both'], 'as few as possible');
  assert.deepEqual(down(), []);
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
