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

test('the topbar clock ticks on whole seconds and catches up when the tab returns', () => {
  const app = read('app.js');
  assert.match(app, /second: '2-digit'/);
  assert.match(app, /setTimeout\(\(\) => \{ tickClock\(true\); scheduleClock\(\); \}, 1000 - \(Date\.now\(\) % 1000\)/);
  assert.match(app, /if \(document\.hidden\) return;\s+tickClock\(false\);/);
  assert.doesNotMatch(app, /setInterval\(tickClock/);
});

test('the signal trace is brightest at the sweep head, fades behind it and flattens without a reading', () => {
  const base = { width: 800, step: 8, gap: 120, tail: 500, period: 340, amp: 80, mid: 140, sigma: 5, flat: true, head: 400 };
  const onLine = (x, extra = {}) => Fx.fieldLevel(x, base.mid, { ...base, ...extra });
  assert.ok(onLine(396) > 0.9);
  assert.ok(onLine(300) < onLine(396));
  assert.equal(onLine(404), 0, 'cells ahead of the head stay dark until the sweep reaches them');
  assert.ok(Fx.fieldLevel(396, base.mid - 60, base) < 1e-6, 'cells far from the stroke stay dark');

  // A live trace leaves the baseline at the QRS spike and keeps the stroke continuous.
  const spikeX = 0.37 * base.period;
  const live = { ...base, flat: false, head: spikeX + 40 };
  assert.ok(Fx.fieldLevel(spikeX, base.mid - base.amp * 0.6, live) > 0.4);
  assert.ok(Fx.fieldLevel(spikeX, base.mid - base.amp * 0.6, { ...live, flat: true }) < 1e-6);

  assert.equal(onLine(400), 1, 'the cached trace uses each column at peak brightness');
  assert.ok(onLine(790, { head: 10, gap: 0 }) > 0.9, 'the sweep wraps at the right edge');
  assert.ok(Math.abs(Fx.ecg(0.37) - 1) < 0.05);
});

test('the chart cursor stays on its original trace during a drag and supports touch and keys', () => {
  const events = {};
  const props = { 'aria-valuemax': 288, 'aria-valuenow': 288, 'aria-disabled': 'false' };
  const slider = {
    addEventListener(name, fn) { events[name] = fn; },
    getAttribute: (name) => props[name],
    classList: { contains: () => inspecting },
    focus() {},
  };
  let inspecting = false;
  Fx.scrub(slider, '.trace', (index) => {
    inspecting = index !== -1;
    props['aria-valuenow'] = inspecting ? index : 288;
  });
  const plot = (left) => ({
    closest() { return this; },
    setPointerCapture() {},
    getBoundingClientRect: () => ({ left, width: 100 }),
  });
  const key = (key) => events.keydown({ key, preventDefault() {} });
  events.pointerdown({ isPrimary: true, target: plot(0), clientX: 50 });
  assert.equal(props['aria-valuenow'], 144);
  events.pointermove({ target: plot(120), clientX: 120 });
  assert.equal(props['aria-valuenow'], 288);
  events.pointerup();
  events.pointerleave({ pointerType: 'touch' });
  assert.equal(inspecting, true);
  key('Home');
  key('ArrowLeft');
  assert.equal(props['aria-valuenow'], 0);
  key('PageUp');
  key('ArrowRight');
  assert.equal(props['aria-valuenow'], 13);
  key('Escape');
  assert.equal(inspecting, false);
  props['aria-disabled'] = 'true';
  key('Home');
  events.pointermove({ target: plot(0), clientX: 20 });
  assert.equal(inspecting, false);
});

test('browser scripts keep their JavaScript variables through Flux substitution', () => {
  const scripts = [...read('index.html').matchAll(/<script src="\/assets\/([^"]+\.js)"/g)];
  assert.ok(scripts.some(([, file]) => file === 'thinking-orb.js'));
  for (const [, file] of scripts) {
    assert.doesNotMatch(read(file), /(?<!\$)\$\{[A-Za-z_]\w*\}/, file + ' contains a Flux placeholder');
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

test('motion has a reduced-motion fallback and state is never colour alone', () => {
  const css = read('styles.css');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /\.pill\[data-tone="neutral"\]::before/);
  const fx = read('fx.js');
  assert.match(fx, /prefers-reduced-motion: reduce/);
  // Toast and palette text reaches the DOM as text or escaped markup only.
  assert.match(fx, /\.textContent = text/);
  assert.doesNotMatch(fx, /innerHTML = [^;]*command\.label(?![^;]*escape)/);
});

test('the rail folds from one control and the choice is restored before first paint', () => {
  const html = read('index.html');
  assert.match(html, /localStorage\.getItem\('rp-nav'\) === 'folded'/);
  assert.match(html, /id="navMenuBtn"[^>]*aria-controls="navigation"/);
  const app = read('app.js');
  assert.match(app, /localStorage\.setItem\('rp-nav', 'folded'\)/);
  assert.match(app, /if \(!mobileNavigation\.matches\) \{\s+setNavFolded\(!navFolded\(\)\);/, 'narrow screens keep the modal menu');
  const css = read('styles.css');
  const wide = css.slice(css.indexOf('@media (min-width: 981px)'));
  assert.match(wide, /:root\[data-nav="folded"\] \{ --sidebar-w: 56px; \}/);
  // Folded labels stay in the accessibility tree; they are moved, not removed.
  assert.doesNotMatch(wide.slice(0, wide.indexOf('.nav-count')), /\.nav-pill > span[^{]*\{[^}]*display: none/);
});

test('the panel uses open layouts, square controls and pure backgrounds', () => {
  const html = read('index.html');
  const section = (id) => {
    const start = html.indexOf('<section id="' + id + '"');
    return html.slice(start, html.indexOf('</section>\n\n', start));
  };
  const classTokens = (source) => [...source.matchAll(/class="([^"]*)"/g)].flatMap((match) => match[1].split(/\s+/));
  for (const id of ['overview', 'pulse', 'activity', 'exposure', 'deploy', 'updates', 'travel', 'tuning', 'jobs', 'secrets']) {
    const tokens = classTokens(section(id));
    assert.ok(tokens.length > 0, id + ' section was not found');
    for (const boxed of ['box', 'panel']) assert.ok(!tokens.includes(boxed), id + ' must not use ' + boxed);
  }
  const css = read('styles.css');
  assert.match(css, /--bg-base: light-dark\(#fff, #000\)/);
  assert.doesNotMatch(css, /\.(?:panel|box)\b/);
  // Only the read-only Now Playing artwork, card and indicators are rounded.
  const rounded = [...css.matchAll(/([^{}]+)\{[^{}]*border-radius:(?! 0;)[^{}]*\}/g)];
  assert.deepEqual(rounded.map((match) => match[1].trim()), [
    '.stream', '.stream-art', '.stream-viewer::before', '.stream-track', '.stream-track i',
  ]);
});

test('no class or id looks like a social or ad widget to content blockers', () => {
  // Content blockers hide generic social and promo hooks on every site:
  // `.share-list` and `.share-toggle` once emptied the Public access list and
  // hid its Share buttons. Name hooks after what they do, never "share".
  const bait = /share|social|sponsor|advert|promo|banner|newsletter|subscribe|cookie|consent|popup/i;
  const tokens = new Set();
  for (const match of read('styles.css').matchAll(/[.#]([A-Za-z_][\w-]*)/g)) tokens.add(match[1]);
  for (const match of read('index.html').matchAll(/\b(?:class|id)="([^"]*)"/g)) match[1].split(/\s+/).forEach((token) => tokens.add(token));
  for (const file of ['app.js', 'fx.js', 'feed.js', 'pulse.js', 'tuning.js', 'updates-view.js']) {
    const source = read(file);
    for (const match of source.matchAll(/\b(?:class|className)\s*=\s*\\?["']([^"'\\]*)/g)) match[1].split(/\s+/).forEach((token) => tokens.add(token));
    for (const match of source.matchAll(/classList\.(?:add|remove|toggle|contains)\(\s*'([^']+)'/g)) tokens.add(match[1]);
    for (const match of source.matchAll(/getElementById\('([^']+)'\)/g)) tokens.add(match[1]);
  }
  assert.ok(tokens.has('access-list') && tokens.has('access-toggle'), 'the Public access hooks were not found');
  assert.deepEqual([...tokens].filter((token) => bait.test(token)), []);
});
