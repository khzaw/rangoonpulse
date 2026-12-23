const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const Fx = require('./fx.js');

const read = (file) => fs.readFileSync(__dirname + '/' + file, 'utf8');

test('palette ranking prefers word starts and keeps the given order without a query', () => {
  const commands = [
    { label: 'Deployments', group: 'Go to' },
    { label: 'Deploy all sites', group: 'Run' },
    { label: 'Disable all shares', group: 'Run' },
    { label: 'Jellyfin', group: 'Shares', keywords: 'jellyfin share-jellyfin.example.test' },
  ];
  assert.deepEqual(Fx.rank('', commands), commands);
  assert.deepEqual(Fx.rank('   ', commands), commands);
  assert.equal(Fx.rank('dall', commands)[0].label, 'Deploy all sites');
  assert.equal(Fx.rank('dis', commands)[0].label, 'Disable all shares');
  assert.equal(Fx.rank('share-jelly', commands)[0].label, 'Jellyfin');
  assert.deepEqual(Fx.rank('zzz', commands), []);
  assert.equal(Fx.score('x', 'Overview'), 0);
  assert.ok(Fx.score('ov', 'Overview') > Fx.score('ov', 'Remove'));
});

test('clearing a page search refocuses it and delivers a single input event, including Escape outside IME composition', () => {
  const button = Object.assign(new EventTarget(), { setAttribute(name, value) { this[name] = value; } });
  const input = Object.assign(new EventTarget(), {
    type: 'search', value: 'book', ownerDocument: { createElement: () => button },
    after(node) { assert.equal(node, button); }, focus() { this.focused = true; },
  });
  const changes = [];
  input.addEventListener('input', (event) => changes.push([input.value, input.focused, event.bubbles]));
  const escape = (isComposing) => input.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape', isComposing }));
  Fx.clearable(input);
  assert.equal(button.type, 'button');
  assert.equal(button['aria-label'], 'Clear search');
  assert.equal(escape(true), true);
  assert.equal(input.value, 'book');
  assert.equal(escape(false), false);
  assert.equal(escape(false), true, 'empty input leaves Escape alone');
  input.value = 'music';
  input.focused = false;
  button.dispatchEvent(new Event('click'));
  assert.deepEqual(changes, [['', true, true], ['', true, true]]);
});

test('first readings start at their measured value, and an unchanged label never replays motion', () => {
  const effects = [];
  const node = {
    isConnected: true,
    classList: { contains: () => false, add: (name) => effects.push(name) },
  };
  let reduced = false;
  const window = {
    matchMedia: () => ({ matches: reduced }),
    document: { documentElement: { classList: node.classList } },
    setTimeout() {}, requestAnimationFrame() {},
  };
  vm.runInNewContext(read('fx.js'), { window });
  window.Fx.roll(node, '24', '—');
  assert.match(node.innerHTML, /data-d="2" style="--d:2"/);
  assert.match(node.innerHTML, /data-d="4" style="--d:4"/);
  window.Fx.roll(node, '25', '24');
  assert.match(node.innerHTML, /data-d="5" style="--d:4"/);
  window.Fx.swapText(node, 'All clear');
  window.Fx.swapText(node, 'All clear');
  reduced = true;
  window.Fx.swapText(node, 'Unavailable');
  assert.equal(node.textContent, 'Unavailable');
  window.Fx.roll(node, '32', '25');
  assert.match(node.innerHTML, /data-d="3" style="--d:3"/);
  assert.deepEqual(effects, ['is-popping', 'is-swapping-text']);
});

test('digit roll renders one strip per digit, starts from the previous value and escapes text', () => {
  const first = Fx.rollMarkup('12.5 %');
  assert.equal((first.match(/class="roll-digit"/g) || []).length, 3);
  assert.match(first, /data-d="1" style="--d:0"/);
  assert.match(first, /<span class="roll-char">\.<\/span>/);

  // Digits align from the right, so 9 → 10 moves the units and adds a ten.
  const grown = Fx.rollMarkup('10', '9');
  assert.match(grown, /data-d="1" style="--d:0"/);
  assert.match(grown, /data-d="0" style="--d:9"/);

  assert.match(Fx.rollMarkup('7', '7'), /data-d="7" style="--d:7"/);
  assert.match(Fx.rollMarkup('<b>'), /&lt;/);
  assert.doesNotMatch(Fx.rollMarkup('<b>'), /<b>/);
});

test('live ticks move only changed glyphs and carry from the right like an odometer', () => {
  assert.deepEqual(Fx.tickPlan('17:26:04', '17:26:05'), [{ index: 7, char: '5', order: 0 }]);
  assert.deepEqual(Fx.tickPlan('17:59:59', '18:00:00').map((step) => [step.index, step.char, step.order]), [
    [7, '0', 0], [6, '0', 1], [4, '0', 2], [3, '0', 3], [1, '8', 4],
  ]);
  assert.deepEqual(Fx.tickPlan('09', '09'), []);
  assert.equal(Fx.tick(null, '12'), 0);
});

test('the clock ticks on whole seconds and catches up when the tab returns', () => {
  const app = read('app.js');
  assert.match(app, /second: '2-digit'/);
  assert.match(app, /setTimeout\(\(\) => \{ tickClock\(true\); scheduleClock\(\); \}, 1000 - \(Date\.now\(\) % 1000\)/);
  assert.match(app, /if \(document\.hidden\) return;\s+tickClock\(false\);/);
  assert.doesNotMatch(app, /setInterval\(tickClock/);
});

test('a clock in strokes turns only what changed, from the last numeral back, and keeps still when asked to', () => {
  const Looks = require('./looks.js');
  const face = ({ reduced = false } = {}) => {
    const node = () => ({ at: {}, on: new Set(), setAttribute(name, value) { this.at[name] = value; }, classList: { add(name) { this.of.on.add(name); }, remove(name) { this.of.on.delete(name); } } });
    const cells = Array.from({ length: 6 }, () => { const cell = node(); cell.classList.of = cell; return cell; });
    const line = node();
    const queue = [];
    let now = 0;
    const window = {
      matchMedia: () => ({ matches: reduced }), performance: { now: () => now }, requestAnimationFrame: (step) => queue.push(step),
      document: { documentElement: { classList: { contains: () => false } } },
    };
    vm.runInNewContext(read('fx.js'), { window });
    const clock = window.Fx.strokes({ querySelector: () => line, querySelectorAll: () => cells }, Looks);
    const run = (ms) => { now += ms; queue.splice(0).forEach((step) => step(now)); };
    return { clock, cells, line, queue, run, shows: (digits) => cells.every((cell, index) => cell.at.d === Looks.numeral(Number(digits[index]))) };
  };
  const { clock, cells, line, queue, run, shows } = face();
  clock.show('095959');
  assert.ok(shows('095959'));
  assert.equal(queue.length, 0, 'a time that is set costs no frames');
  clock.turn('100000');
  run(20);
  assert.deepEqual(cells.map((cell) => cell.on.has('is-turning')), [false, false, false, false, false, true]);
  run(200);
  assert.deepEqual(cells.map((cell) => cell.on.has('is-turning')), [false, false, true, true, true, true]);
  run(300);
  assert.ok(cells.every((cell) => cell.on.has('is-turning')));
  const between = Looks.lead(0).map((from, index) => [from, Looks.lead(1)[index]].sort((a, b) => a - b));
  const after = Number(line.at.transform.match(/[\d.]+/)[0]);
  assert.ok(after > between[1][0] && after < between[1][1], 'the line closes up on a narrower first numeral');
  run(700);
  assert.ok(shows('100000'));
  assert.equal(queue.length, 0);
  // It opens on the time at which it has opened.
  const asked = [];
  const takes = clock.unfold((wait) => { asked.push(wait); return '123456'; });
  assert.deepEqual(asked, [takes]);
  run(takes);
  assert.ok(shows('123456'));
  const still = face({ reduced: true });
  assert.equal(still.clock.unfold((wait) => { assert.equal(wait, 0); return '235959'; }), 0);
  still.clock.turn('000000');
  assert.ok(still.shows('000000'));
  assert.equal(still.queue.length, 0);
});

// A page to lay a sheet on, and the fades of that sheet to end by hand.
function screen({ still = false, hidden = false, keyboard = false } = {}) {
  const [sheets, fades, classes] = [[], [], new Set(keyboard ? ['keyboard'] : [])];
  const sheet = () => ({
    style: {}, remove() { sheets.splice(sheets.indexOf(this), 1); },
    animate({ opacity }) {
      const { promise: finished, resolve } = Promise.withResolvers();
      fades.push({ opacity, end: resolve });
      return { finished };
    },
  });
  const window = {
    matchMedia: () => ({ matches: still }), getComputedStyle: () => ({ backgroundColor: 'rgb(0, 0, 0)' }),
    document: {
      hidden, createElement: sheet, body: { append: (node) => sheets.push(node) },
      documentElement: { offsetWidth: 0, classList: { contains: (name) => classes.has(name), add: (name) => classes.add(name), remove: (name) => classes.delete(name) } },
    },
  };
  vm.runInNewContext(read('fx.js'), { window });
  const end = (fade) => { fade.end(); return new Promise(setImmediate); };
  return { fx: window.Fx, sheets, fades, classes, end };
}

test('a page changes behind a sheet of its own colour, once that covers it', async () => {
  const { fx, sheets, fades, end } = screen();
  const seen = [];
  fx.turn(() => seen.push('jobs'));
  assert.equal(sheets[0].style.backgroundColor, 'rgb(0, 0, 0)');
  assert.deepEqual([...fades[0].opacity], [0, 1]);
  assert.deepEqual(seen, []);
  await end(fades[0]);
  assert.deepEqual(seen, ['jobs']);
  assert.deepEqual([...fades[1].opacity], [1, 0]);
  await end(fades[1]);
  assert.equal(sheets.length, 0);
  // A page that is chosen while another is on its way comes after it.
  fx.turn(() => seen.push('travel'));
  fx.turn(() => seen.push('secrets'));
  assert.deepEqual(seen, ['jobs', 'travel']);
  await end(fades[2]);
  await end(fades[3]);
  assert.deepEqual(seen, ['jobs', 'travel', 'secrets']);
  await end(fades[4]);
  await end(fades[5]);
  assert.equal(sheets.length, 0);
});

test('a new theme reaches every part in one frame, and a change waits for nothing when it may not move', async () => {
  const { fx, fades, classes, end } = screen();
  let held = null;
  fx.recolour(() => { held = classes.has('is-recolouring'); });
  await end(fades[0]);
  assert.equal(held, true);
  assert.equal(classes.has('is-recolouring'), false);
  for (const state of [{ still: true }, { hidden: true }, { keyboard: true }]) {
    const page = screen(state);
    const seen = [];
    page.fx.turn(() => seen.push('jobs'));
    page.fx.recolour(() => seen.push('light'));
    assert.deepEqual(seen, ['jobs', 'light']);
    assert.equal(page.sheets.length, 0);
  }
  // A browser may draw the pictures of a view transition lower than the page.
  assert.doesNotMatch(read('fx.js') + read('app.js') + read('styles.css') + read('looks.css'), /startViewTransition|view-transition/);
});

// A page that measures and moves without drawing: lines by their place, and a clock to step.
function stage({ still = false } = {}) {
  const queue = [];
  const window = {
    now: 0, scrollY: 0, matchMedia: () => ({ matches: still }), performance: { now: () => window.now }, requestAnimationFrame: (step) => queue.push(step),
    document: { documentElement: { classList: { contains: () => false } } },
    getComputedStyle: ({ shift, cut }) => ({ transform: shift, clipPath: cut ? 'inset(0px 0px ' + cut + 'px)' : 'inset(0px)' }),
    DOMMatrixReadOnly: class { constructor(shift) { this.m42 = shift; } },
  };
  vm.runInNewContext(read('fx.js'), { window });
  const run = (ms) => { window.now += ms; queue.splice(0).forEach((step) => step(window.now)); };
  const line = (top) => ({
    top, height: 50, shift: 0, cut: 0, moves: [], covers: [],
    getBoundingClientRect() { return { top: this.top + this.shift - window.scrollY, height: this.height }; },
    animate([{ transform, clipPath }], timing) {
      const { promise: finished, resolve, reject } = Promise.withResolvers();
      finished.catch(() => {});
      const [kind, list, from] = transform ? ['shift', this.moves, transform.slice('translateY('.length)] : ['cut', this.covers, clipPath.split(' ')[2]];
      const move = { from: parseFloat(from), timing, finished, end: () => { this[kind] = 0; resolve(); }, cancel() { this.cancelled = true; reject(new Error('cancelled')); } };
      this[kind] = move.from;
      list.push(move);
      return move;
    },
  });
  return { window, queue, run, line };
}

test('a width that follows the pointer closes in without overshoot, and turns back without a jump', () => {
  const { window, queue, run } = stage();
  const name = {};
  const seen = [];
  const type = window.Fx.follow((node, [setting, size]) => { assert.equal(node, name); seen.push(setting); assert.equal(size, 80); });
  type.set(name, [100, 80]);
  assert.deepEqual(seen, [100], 'what is set first is simply drawn');
  assert.equal(queue.length, 0);
  type.set(name, [200, 80], { pull: 15 });
  for (let frame = 0; frame < 12; frame += 1) run(16);
  const up = seen.slice(1);
  assert.ok(up.length === 12 && up.every((setting, index) => setting > (index ? up[index - 1] : 100) && setting < 200));
  type.set(name, [100, 80], { pull: 7 });
  const from = seen.at(-1);
  run(16);
  assert.ok(Math.abs(seen.at(-1) - from) < up[11] - up[10] + 1, 'it slows down before it turns');
  while (queue.length) run(16);
  assert.equal(seen.at(-1), 100);
  assert.ok(Math.min(...seen) >= 100 && window.now < 2500);
  // Set off from elsewhere, later.
  type.set(name, [150, 80], { from: [50, 80], wait: 100 });
  assert.equal(seen.at(-1), 50);
  run(60);
  assert.equal(seen.at(-1), 50);
  while (queue.length) run(16);
  assert.equal(seen.at(-1), 150);
  type.redraw(name);
  assert.equal(seen.at(-1), 150);

  const places = [];
  const place = window.Fx.follow((node, [out]) => places.push(out));
  place.set(name, [0], { from: [1] });
  for (let frame = 0; queue.length && frame < 200; frame += 1) run(16);
  assert.ok(places.length < 200 && places.at(-1) === 0, 'it comes to rest at nought as well');

  const calm = stage({ still: true });
  const drawn = [];
  const fixed = calm.window.Fx.follow((node, [setting]) => drawn.push(setting));
  fixed.set(name, [100]);
  fixed.set(name, [200], { from: [50], wait: 100 });
  assert.deepEqual([drawn, calm.queue.length], [[100, 200], 0], 'nothing moves for who asked for that');
});

test('lines slide from where they stand on the screen, and one that need not move does not', async () => {
  const { window, line } = stage();
  const { slide } = window.Fx;
  const [first, second, third] = [line(0), line(50), line(100)];
  const down = (by) => () => { second.top += by; third.top += by; };
  const opened = slide([first, second, third], down(120));
  assert.deepEqual([first, second, third].map((node) => node.moves.map((move) => move.from)), [[], [-120], [-120]]);
  assert.deepEqual(second.moves[0].timing, window.Fx.SLIDE);

  // On its way, the same place again leaves it alone, and another sends it on from there.
  second.shift = third.shift = -40;
  void slide([first, second, third], () => {});
  assert.equal(second.moves.length, 1);
  void slide([first, second, third], down(-120));
  assert.ok(second.moves[0].cancelled);
  assert.equal(second.moves[1].from, 80);

  // A page that scrolls in the same step carries every line along.
  for (const node of [second, third]) node.moves.at(-1).end();
  await opened;
  await Promise.resolve();
  void slide([first, second], () => { window.scrollY = 30; second.top += 100; });
  assert.deepEqual([first.moves.at(-1).from, second.moves.at(-1).from], [30, -70]);

  const calm = stage({ still: true });
  const node = calm.line(0);
  await calm.window.Fx.slide([node], () => { node.top = 90; });
  assert.deepEqual([node.top, node.moves.length], [90, 0]);
});

test('a line that opens is uncovered by as much as the next one moves, and covered again', () => {
  const { window, line } = stage();
  const [first, second] = [line(0), line(50)];
  const grow = (by) => () => { first.height += by; second.top += by; };
  const slide = (change) => void window.Fx.slide([first, second], change, (node) => node === first);
  slide(grow(120));
  assert.deepEqual([first.covers.map((move) => move.from), first.moves.length, second.moves.map((move) => move.from), second.covers.length], [[120], 0, [-120], 0]);
  assert.deepEqual(first.covers[0].timing, window.Fx.SLIDE);

  // Halfway there it goes on if nothing changes, and turns back from what it shows.
  first.cut = 40;
  second.shift = -40;
  slide(() => {});
  assert.equal(first.covers.length, 1);
  slide(grow(-120));
  assert.ok(first.covers[0].cancelled);
  assert.deepEqual([first.covers[1].from, second.moves[1].from], [-80, 80]);
});

test('a plot is read by pointer, touch and keys, and keeps its reading through a repaint', () => {
  const events = {};
  const seen = [];
  const stage = {
    addEventListener(name, fn) { events[name] = fn; },
    getBoundingClientRect: () => ({ left: 100, top: 50, width: 200, height: 100 }),
    setPointerCapture() {},
    focus() {},
  };
  const drawing = {
    peak: { line: 1, column: 3 },
    at: (x, y) => ({ line: Math.round(y * 2), column: Math.round(x * 10) }),
    step: (from, { line = 0, column = 0 }) => ({ line: Math.max(0, Math.min(2, from.line + line)), column: Math.max(0, Math.min(10, from.column + column)) }),
    has: ({ column }) => column < 10,
  };
  let view = drawing;
  const survey = Fx.survey(stage, () => view, (spot) => seen.push(spot && [spot.line, spot.column]));
  const key = (name) => { let stopped = false; events.keydown({ key: name, preventDefault() { stopped = true; } }); return stopped; };

  events.pointermove({ pointerType: 'mouse', clientX: 200, clientY: 100 });
  events.pointermove({ pointerType: 'mouse', clientX: 201, clientY: 101 });
  events.pointerleave({ pointerType: 'mouse' });
  assert.deepEqual(seen.splice(0), [[1, 5], null], 'one report per reading, and none once the pointer has left');

  events.pointermove({ pointerType: 'touch', clientX: 200, clientY: 100 });
  assert.deepEqual(seen.splice(0), [], 'a finger that only scrolls past reads nothing');
  events.pointerdown({ isPrimary: true, pointerId: 1, pointerType: 'touch', clientX: 140, clientY: 50 });
  events.pointermove({ pointerType: 'touch', clientX: 900, clientY: 900 });
  events.pointerup();
  events.pointerleave({ pointerType: 'touch' });
  assert.deepEqual(seen.splice(0), [[0, 2], [2, 10]], 'a drag stays inside the plot and leaves its reading up');

  assert.equal(key('Escape'), false);
  assert.equal(key('ArrowRight'), true);
  key('ArrowDown');
  key('PageUp');
  key('Home');
  assert.deepEqual(seen.splice(0), [null, [1, 4], [2, 4], [2, 10], [2, 0]], 'keys start from the highest point');
  assert.equal(key('Tab'), false);

  survey.refresh();
  assert.deepEqual(seen.splice(0), [[2, 0]]);
  view = null;
  survey.refresh();
  assert.deepEqual(seen.splice(0), [null]);
  assert.equal(key('ArrowRight'), false);
  events.pointerdown({ isPrimary: true, pointerId: 1, clientX: 140, clientY: 50 });
  assert.deepEqual(seen, []);
});

test('a value settles from the left, and a newer run on the same node ends the older one', async () => {
  const frames = [];
  const window = {
    matchMedia: () => ({ matches: false }), document: { documentElement: { classList: { contains: () => false } } },
    performance: { now: () => 1 }, requestAnimationFrame: (fn) => frames.push(fn),
  };
  vm.runInNewContext(read('fx.js'), { window });
  const node = { set innerHTML(_html) { this.children = [{}, {}, {}]; } };
  const drawn = () => node.children.map((part) => part.textContent);
  const done = window.Fx.decrypt(node, '########', 'open it!', 100);
  assert.deepEqual(drawn(), ['', '', '########']);
  frames.shift()(51);
  const [settled, edge, rest] = drawn();
  assert.equal(settled, 'op');
  assert.match(edge, /^[A-Za-z0-9+/]{2} [A-Za-z0-9+/]$/, 'a space stays a space');
  assert.equal(rest, '##');
  frames.shift()(101);
  assert.equal(await done, true);
  assert.equal(node.textContent, 'open it!');

  const older = window.Fx.decrypt(node, 'a', 'b');
  const newer = window.Fx.decrypt(node, 'b', 'a');
  frames.shift()(1);
  assert.equal(await older, false);
  frames.shift()(1000);
  assert.equal(await newer, true);
  window.matchMedia = () => ({ matches: true });
  assert.equal(await window.Fx.decrypt(node, 'a', 'calm'), true);
  assert.equal(node.textContent, 'calm');
  assert.equal(frames.length, 0);
});

test('browser scripts keep their JavaScript variables through Flux substitution', () => {
  const scripts = [...read('index.html').matchAll(/<script src="\/assets\/([^"]+\.js)"/g)];
  assert.ok(scripts.length > 8);
  for (const [, file] of scripts) {
    assert.doesNotMatch(read(file), /(?<!\$)\$\{[A-Za-z_]\w*\}/, file + ' contains a Flux placeholder');
  }
});

test('the looks are delivered as versioned assets the application can rely on', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('/assets/looks.css') > html.indexOf('/assets/styles.css'));
  assert.ok(html.indexOf('/assets/looks.js') < html.indexOf('/assets/app.js'));
  for (const file of ['looks.css', 'looks.js']) {
    assert.ok(read('server.js').includes('"/assets/' + file + '"'), file + ' is not served');
    assert.ok(read('kustomization.yaml').includes('- ' + file), file + ' is not in the ConfigMap');
  }
});

test('fx is delivered as a versioned asset ahead of the application script', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('/assets/fx.js') > html.indexOf('/assets/pulse.js'));
  assert.ok(html.indexOf('/assets/fx.js') < html.indexOf('/assets/app.js'));
  assert.match(read('server.js'), /"\/assets\/fx.js"/);
  assert.match(read('server.js'), /fx\\.js\|/);
  assert.match(read('kustomization.yaml'), /- fx.js/);
  assert.match(fs.readFileSync(__dirname + '/../../package.json', 'utf8'), /node --check apps\/exposure-control\/fx.js/);
});

test('motion has a reduced-motion fallback and commands reach the page as text', () => {
  assert.match(read('styles.css'), /@media \(prefers-reduced-motion: reduce\)/);
  const fx = read('fx.js');
  assert.match(fx, /prefers-reduced-motion: reduce/);
  // Toast and palette text reaches the DOM as text or escaped markup only.
  assert.match(fx, /\.textContent = text/);
  assert.doesNotMatch(fx, /innerHTML = [^;]*command\.label(?![^;]*escape)/);
});

test('the bar names every page in text, and what it hides stays in search', () => {
  const html = read('index.html');
  const css = read('styles.css');
  const tabs = [...html.matchAll(/<a class="tab" data-page-link data-page-title="([^"]+)" href="#(\w+)" style="--i:(\d)">([A-Z][a-z]+)/g)];
  assert.equal(tabs.length, 10);
  assert.deepEqual(tabs.map(([, , , index]) => Number(index)), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  for (const [, , id] of tabs) assert.match(html, new RegExp('<section id="' + id + '" class="section[^"]*" data-page-section'));
  // Narrow screens drop the theme button; the palette still sets the theme.
  assert.match(css, /@media \(max-width: 820px\) \{[^\n]*#themeBtn \{ display: none; \}/);
  assert.match(read('app.js'), /group: 'Theme'/);
});

test('every page has a look of its own, on true black in dark mode', () => {
  const html = read('index.html');
  const css = read('looks.css');
  const pages = [...html.matchAll(/<section id="(\w+)" class="section" data-page-section/g)];
  assert.equal(pages.length, 10);
  const canvases = new Map();
  const faces = new Map();
  for (const [, id] of pages) {
    const block = css.match(new RegExp(':root\\[data-page="' + id + '"\\] \\{([^}]*)\\}'))?.[1];
    assert.ok(block, id + ' has no look');
    const canvas = block.match(/--bg-base: light-dark\((#[0-9a-f]{3,6}), (#[0-9a-f]{3,6})\)/);
    assert.ok(canvas, id + ' does not set its canvas');
    assert.equal(canvas[2], '#000', id + ' is not true black in dark mode');
    assert.ok(!canvases.has(canvas[1]), id + ' shares its light canvas with ' + canvases.get(canvas[1]));
    canvases.set(canvas[1], id);
    const face = block.match(/--font-sans: "([^"]+)"/)?.[1];
    assert.ok(face, id + ' does not set its typeface');
    assert.ok(!faces.has(face), id + ' shares its typeface with ' + faces.get(face));
    faces.set(face, id);
    assert.ok(html.includes('family=' + face.replaceAll(' ', '+')) || html.includes('font-family: "' + face + '"; src: url("/assets/'), face + ' is not loaded');
  }
});

test('no class or id looks like a social or ad widget to content blockers', () => {
  // Content blockers hide generic social and promo hooks on every site:
  // `.share-list` and `.share-toggle` once emptied the Public access list and
  // hid its Share buttons. Name hooks after what they do, never "share".
  const bait = /share|social|sponsor|advert|promo|banner|newsletter|subscribe|cookie|consent|popup/i;
  const tokens = new Set();
  for (const file of ['styles.css', 'looks.css']) for (const match of read(file).matchAll(/[.#]([A-Za-z_][\w-]*)/g)) tokens.add(match[1]);
  for (const match of read('index.html').matchAll(/\b(?:class|id)="([^"]*)"/g)) match[1].split(/\s+/).forEach((token) => tokens.add(token));
  for (const file of ['app.js', 'fx.js', 'looks.js', 'feed.js', 'pulse.js', 'tuning.js', 'updates-view.js']) {
    const source = read(file);
    for (const match of source.matchAll(/\b(?:class|className)\s*=\s*\\?["']([^"'\\]*)/g)) match[1].split(/\s+/).forEach((token) => tokens.add(token));
    for (const match of source.matchAll(/classList\.(?:add|remove|toggle|contains)\(\s*'([^']+)'/g)) tokens.add(match[1]);
    for (const match of source.matchAll(/getElementById\('([^']+)'\)/g)) tokens.add(match[1]);
  }
  assert.ok(tokens.has('access-list') && tokens.has('access-toggle'), 'the Public access hooks were not found');
  assert.deepEqual([...tokens].filter((token) => bait.test(token)), []);
});
