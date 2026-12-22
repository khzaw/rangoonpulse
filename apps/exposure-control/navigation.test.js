const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(require.resolve('./app.js'), 'utf8');
const between = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
function element(id, attributes = {}) {
  const classes = new Set();
  return {
    id, hidden: false, attributes, dataset: {},
    classList: { toggle(name, value) { if (value) classes.add(name); else classes.delete(name); }, contains(name) { return classes.has(name); } },
    setAttribute(name, value) { attributes[name] = value; },
    removeAttribute(name) { delete attributes[name]; },
    getAttribute(name) { return attributes[name]; },
    focus() { this.focused = true; },
    scrollIntoView() { this.scrolled = true; },
  };
}

function routing() {
  const pages = ['overview', 'pulse', 'activity', 'updates', 'deploy', 'travel', 'exposure', 'tuning', 'jobs', 'secrets'];
  const nodes = Object.fromEntries(pages.map((id) => {
    const node = element(id);
    node.heading = element(id + '-heading');
    node.querySelector = () => node.heading;
    return [id, node];
  }));
  nodes.auditDisclosure = element();
  const loads = [];
  const context = {
    document: { documentElement: { dataset: {} }, getElementById: (id) => nodes[id] },
    window: { location: { hash: '#overview' }, scrollTo() {} },
    history: { pushState(_a, _b, hash) { context.window.location.hash = hash; }, replaceState(_a, _b, hash) { context.window.location.hash = hash; } },
    pageSections: Object.values(nodes).filter((node) => pages.includes(node.id)),
    pageLinks: pages.map((id) => { const link = element(id, { href: '#' + id }); link.dataset.pageTitle = id === 'exposure' ? 'Public access' : id; return link; }),
    activePage: 'overview', hasLoadedDashboard: true, dashboardState: {},
    transmissionPanelEl: element(), auditPanelEl: element(),
    syncPlayback: () => { if (context.activePage === 'overview') loads.push('playback'); },
    jobsListEl: element(), jobsSummaryEl: element(), jobsRefreshBtn: element(),
    siteDeployListEl: element(), siteDeploySummaryEl: element(), siteDeployRefreshBtn: element(),
    secretsListEl: element(), secretsSummaryEl: element(), secretsRefreshBtn: element(),
    loadVitals: () => loads.push('vitals'), loadPulse: () => loads.push('pulse'), loadActivity: () => loads.push('activity'), loadJobs: () => loads.push('jobs'), loadSecrets: () => loads.push('secrets'), loadSiteDeployments: () => loads.push('deploy'),
    hideSecretValues: () => loads.push('values closed'),
    fx: { replay(node, name) { node.classList.toggle(name, true); }, arrive(node) { node.arrivals = (node.arrivals || 0) + 1; }, tint() {} },
  };
  vm.createContext(context);
  const inventories = vm.runInContext(between('      function normalizePage(', '      const dateTimeFormatter') +
    between('      function skeletonLine(', '      function skeletonShareRows(') + 'inventories', context);
  return { context, nodes, loads, inventories };
}

test('navigation shows one page in its own look, marks the current link and focuses the heading', () => {
  const { context, nodes } = routing();
  context.setActivePage('exposure', { focus: true });
  assert.deepEqual(context.pageSections.filter((node) => !node.hidden).map((node) => node.id), ['exposure']);
  assert.deepEqual(context.pageLinks.filter((node) => node.getAttribute('aria-current') === 'page').map((node) => node.id), ['exposure']);
  assert.equal(context.document.title, 'Public access · rangoonpulse');
  assert.equal(context.window.location.hash, '#exposure');
  assert.equal(context.document.documentElement.dataset.page, 'exposure');
  assert.equal(nodes.exposure.heading.focused, true);
  context.setActivePage('overview');
  assert.equal(context.pageLinks.find((node) => node.id === 'exposure').getAttribute('aria-current'), undefined);
});

test('a page plays its entrance when it comes on screen, not when it is chosen again', () => {
  const { context, nodes } = routing();
  context.setActivePage('travel');
  context.setActivePage('travel');
  assert.equal(nodes.travel.arrivals, 1);
  context.setActivePage('overview');
  context.setActivePage('travel');
  assert.equal(nodes.travel.arrivals, 2);
});

test('legacy deep links still reveal and scroll to audit or Transmission', () => {
  const { context, nodes } = routing();
  context.setActivePage('#audit');
  assert.equal(nodes.auditDisclosure.open, true);
  assert.equal(context.auditPanelEl.scrolled, true);
  assert.equal(context.activePage, 'exposure');
  context.setActivePage('#transmission');
  assert.equal(context.transmissionPanelEl.scrolled, true);
  context.setActivePage('#unknown');
  assert.equal(context.activePage, 'overview');
});

test('page navigation loads lazy inventories but reuses an existing snapshot', () => {
  const { context, loads } = routing();
  context.setActivePage('jobs');
  context.dashboardState.jobs = { items: [] };
  context.setActivePage('overview');
  context.setActivePage('jobs');
  context.setActivePage('deploy');
  context.setActivePage('secrets');
  assert.deepEqual(loads, ['jobs', 'vitals', 'playback', 'deploy', 'secrets']);
});

test('leaving Secrets closes the values that were on show', () => {
  const { context, loads } = routing();
  context.dashboardState.secrets = { items: [] };
  context.setActivePage('secrets');
  context.setActivePage('secrets');
  assert.deepEqual(loads, []);
  context.setActivePage('travel');
  assert.deepEqual(loads, ['values closed']);
});

test('telemetry pages load on entry and not again while they stay on screen', () => {
  const { context, loads } = routing();
  context.setActivePage('activity', { focus: true });
  context.setActivePage('#activity');
  assert.equal(context.activePage, 'activity');
  assert.equal(context.window.location.hash, '#activity');
  context.setActivePage('pulse');
  context.setActivePage('activity');
  assert.deepEqual(loads, ['activity', 'pulse', 'activity']);
});

test('a share is lit by who may open it and by the time it has left', () => {
  const vars = {};
  const line = { dataset: {}, style: { getPropertyValue: (name) => vars[name] || '', setProperty: (name, value) => { vars[name] = value; } } };
  const context = vm.createContext({
    window: { Looks: require('./looks.js') }, shareDraft: null,
    accessLabel: (mode) => mode === 'cloudflare-access' ? 'login' : 'anyone',
  });
  vm.runInContext(between('      // One light for each service.', '      function buildShareRow('), context);
  const light = (svc) => {
    context.lightShare({ firstElementChild: line }, { id: 'reader', enabled: false, authMode: 'none', expiresAt: null, ...svc });
    return [line.dataset.light, line.dataset.who, Number(vars['--level'])];
  };
  const inHours = (hours) => new Date(Date.now() + hours * 3600000).toISOString();
  assert.equal(light({})[0], 'off');
  assert.deepEqual(light({ enabled: true }), ['on', 'anyone', 1], 'no expiry never sets');
  assert.deepEqual(light({ enabled: true, authMode: 'cloudflare-access', expiresAt: inHours(24) }), ['on', 'login', 1]);
  const hour = light({ enabled: true, expiresAt: inHours(1) })[2];
  assert.ok(hour > .4 && hour < .5);

  // Setting a share up previews its light without claiming it is public.
  context.shareDraft = { id: 'reader', hours: 1, authMode: 'cloudflare-access' };
  assert.deepEqual(light({}), ['draft', 'login', hour]);
  assert.equal(light({ id: 'other' })[0], 'off');
  assert.deepEqual(light({ enabled: true, expiresAt: inHours(1) }), ['on', 'anyone', hour], 'a live share keeps its own light');
});

test('the wall hangs before its services load, with nothing to press or read', () => {
  const context = vm.createContext({});
  vm.runInContext(between('      function skeletonShareRows(', '      function skeletonTableRows('), context);
  const wall = context.skeletonShareRows(3);
  assert.equal((wall.match(/<li [^>]*data-spare aria-hidden="true"/g) || []).length, 3);
  assert.equal((wall.match(/<button [^>]*disabled>/g) || []).length, 3);
  assert.doesNotMatch(wall, /data-light="(?!off)/);
});

test('share rows keep their configured order and their nodes across refreshes', () => {
  const rowsEl = {
    children: [],
    appendChild(node) { return this.insertBefore(node, null); },
    insertBefore(node, reference) {
      const at = this.children.indexOf(node);
      if (at !== -1) this.children.splice(at, 1);
      const index = reference ? this.children.indexOf(reference) : -1;
      node.parent = this;
      if (index === -1) this.children.push(node); else this.children.splice(index, 0, node);
      return node;
    },
  };
  function domNode(tag) {
    return {
      tag, dataset: {}, textContent: '',
      remove() { const list = this.parent.children; list.splice(list.indexOf(this), 1); },
    };
  }
  const context = vm.createContext({
    rowsEl,
    shareDraft: null,
    openShareId: null,
    isAgent: (service) => Boolean(service) && service.kind === 'agent',
    renderAgents() {},
    tickExpiryCountdowns() {},
    buildShareRow: (svc, spare) => { const row = spare || domNode('li'); delete row.dataset.spare; row.dataset.serviceId = svc.id; return row; },
    paintShareRow() {},
    document: { createElement: domNode },
  });
  vm.runInContext(between('      function renderRows(', '      // Each agent host is one standing switch:'), context);
  const serviceOrder = () => rowsEl.children.map((row) => row.dataset.serviceId).filter(Boolean);
  const catalog = [
    { id: 'bento', name: 'BentoPDF', publicHost: 'share-bento.example.test', enabled: false },
    { id: 'jellyfin', name: 'Jellyfin', publicHost: 'share-jellyfin.example.test', enabled: false },
    { id: 'vaultwarden', name: 'Vaultwarden', publicHost: 'share-vaultwarden.example.test', enabled: false },
    { id: 'actual', name: 'Actual Budget', kind: 'agent', enabled: true },
  ];
  // The openings hung while loading are given to the services in place.
  const hung = [1, 2, 3, 4, 5].map(() => { const row = domNode('li'); row.dataset.spare = ''; return rowsEl.appendChild(row); });
  context.renderRows(catalog);
  assert.deepEqual(serviceOrder(), ['bento', 'jellyfin', 'vaultwarden']);
  const firstRows = [...rowsEl.children];
  assert.deepEqual(firstRows, hung.slice(0, 3), 'openings beyond the services are taken down');
  context.renderRows(catalog.map((svc) => (svc.id === 'vaultwarden' ? { ...svc, enabled: true } : svc)));
  assert.deepEqual(serviceOrder(), ['bento', 'jellyfin', 'vaultwarden']);
  context.renderRows(catalog.map((svc) => (svc.id === 'jellyfin' ? { ...svc, enabled: true } : svc)));
  assert.deepEqual(serviceOrder(), ['bento', 'jellyfin', 'vaultwarden']);
  assert.deepEqual(rowsEl.children, firstRows, 'rows are repainted, not rebuilt');
  context.renderRows(catalog.filter((svc) => svc.id !== 'bento').reverse());
  assert.deepEqual(serviceOrder(), ['vaultwarden', 'jellyfin']);
  context.renderRows([]);
  context.renderRows([]);
  assert.deepEqual(rowsEl.children.map((row) => row.textContent), ['No services']);
  context.renderRows(catalog);
  assert.deepEqual(rowsEl.children.map((row) => row.dataset.serviceId), ['bento', 'jellyfin', 'vaultwarden']);
});

for (const page of ['jobs', 'deploy', 'secrets']) {
  test(page + ' starts once while the dashboard loads and reveals its own result immediately', async () => {
    const { context, inventories } = routing();
    let resolveServices;
    const services = new Promise((resolve) => { resolveServices = resolve; });
    Object.assign(context, {
      hasLoadedDashboard: false,
      exposureClient: { list: () => services, audit: async () => ({ entries: [] }) },
      request: async () => ({}), rowsEl: element(),
      renderPlanner() {}, renderRows() {}, renderAudit() {}, renderTransmissionVpn() {}, renderUpdates() {}, renderHelmUpdates() {},
      renderRenovateStatus() {}, renderTravel() {}, renderOverview() {}, setLoadState() {}, fmtTime: () => 'now',
    });
    const inventory = inventories[page];
    const { list, key, button } = inventory;
    let finish;
    let requests = 0;
    inventory.load = () => new Promise((resolve) => {
      requests++;
      finish = () => {
        context.dashboardState[key] = { items: [] };
        list.innerHTML = 'Loaded';
        resolve();
      };
    });
    vm.runInContext(between('      async function loadDashboard(', '      refreshAllBtn.onclick'), context);
    const pending = context.loadDashboard({ silent: true });
    context.setActivePage(page);
    assert.equal(list.getAttribute('aria-busy'), 'true');
    assert.equal(button.disabled, true);
    // Secrets needs no placeholder: its page is already a wall of cipher.
    if (page === 'secrets') assert.equal(list.innerHTML, '');
    else assert.match(list.innerHTML, /aria-hidden="true".*skeleton-line/);
    assert.doesNotMatch(list.innerHTML, /<tr|<button/);
    context.setActivePage('overview');
    context.setActivePage(page);
    assert.equal(requests, 1);
    finish();
    await new Promise(setImmediate);
    assert.equal(context.hasLoadedDashboard, false);
    assert.equal(list.getAttribute('aria-busy'), undefined);
    assert.equal(button.disabled, false);
    assert.equal(list.classList.contains('is-revealing'), true);
    resolveServices({ services: [] });
    await pending;
    assert.equal(context.hasLoadedDashboard, true);
    assert.equal(list.innerHTML, 'Loaded');
    assert.equal(requests, 1);
  });
}

test('a failed first inventory load leaves a retryable error and no false snapshot', async () => {
  const { context, inventories } = routing();
  const { list, button } = inventories.secrets;
  inventories.secrets.load = () => { list.innerHTML = 'Unavailable'; };
  await context.loadInventory('secrets');
  assert.equal(list.innerHTML, 'Unavailable');
  assert.equal(list.classList.contains('is-revealing'), false);
  assert.equal(button.disabled, false);
  assert.equal(context.dashboardState.secrets, undefined);
  inventories.secrets.load = () => { context.dashboardState.secrets = {}; list.innerHTML = 'Recovered'; };
  await context.loadInventory('secrets', true);
  assert.equal(list.innerHTML, 'Recovered');
  assert.equal(list.getAttribute('aria-busy'), undefined);
});

test('a figure rolls from its own last value, not from its neighbour in the strip', () => {
  const rolls = [];
  const strip = { id: 'pulseReadings' };
  const figure = (label, value) => ({ dataset: { roll: value }, closest: (selector) => (selector === '[id]' ? strip : { querySelector: () => ({ textContent: label }) }) });
  let figures = [figure('CPU', '24'), figure('Memory', '61')];
  const context = vm.createContext({ document: { querySelectorAll: () => figures }, fx: { roll: (_node, value, from) => rolls.push([value, from]) } });
  vm.runInContext(between('      // Figures roll to a new value', '      new MutationObserver(rollFigures)'), context);
  context.rollFigures();
  figures = [figure('CPU', '25'), figure('Memory', '60')];
  context.rollFigures();
  assert.deepEqual(rolls, [['24', undefined], ['61', undefined], ['25', '24'], ['60', '61']]);
});

test('the audit names what changed and tells an unreadable log from an empty one', () => {
  const context = vm.createContext({ auditMetaEl: element(), auditRowsEl: element(), dashboardState: { services: [{ id: 'reader', name: 'Book <library>' }] } });
  vm.runInContext(between('      const dateTimeFormatter', '      function fmtTime(') + between('      function fmtShareHours(', '      const untilFormatter') +
    between('      const AUDIT_VERBS', '      // Each region repaints') + between('      function escapeHtml(', '      function setBtnLoading('), context);
  const read = (entries) => {
    context.renderAudit(entries);
    return [...context.auditRowsEl.innerHTML.matchAll(/<tr>(.*?)<\/tr>/g)].map(([, row]) => row.split('</td>').slice(1, 3).map((cell) => cell.replace(/<[^>]*>/g, '')).join(' | '));
  };
  assert.deepEqual(read(null), []);
  assert.equal(context.auditMetaEl.textContent, 'unavailable');
  assert.deepEqual(read([]), []);
  assert.equal(context.auditMetaEl.textContent, '0');

  const ts = '2026-09-04T01:02:03.000Z';
  assert.deepEqual(read([
    { ts, action: 'enable', serviceId: 'reader', hours: 1, authMode: 'cloudflare-access' },
    { ts, action: 'update', serviceId: 'gone', extendHours: .25 },
    { ts, action: 'emergency-disable-all', serviceId: 'all', disabled: 0 },
    { ts, action: 'transmission-vpn-set', serviceId: 'transmission', mode: 'vpn' },
    { ts, action: 'something-new', serviceId: '<img>' },
  ]), ['Opened Book &lt;library&gt; | 1h, login', 'Changed gone | +15m', 'Stopped all | 0 closed', 'Routed Transmission | VPN', 'something new &lt;img&gt; | ']);
  assert.equal(context.auditMetaEl.textContent, '5');
  assert.match(context.auditRowsEl.innerHTML, /<time datetime="2026-09-04T01:02:03\.000Z" title="[^"]+">0?4 Sep, /);
  assert.equal((context.auditRowsEl.innerHTML.match(/<td data-who="login">/g) || []).length, 1, 'only an opening carries its light');
  assert.doesNotMatch(context.auditRowsEl.innerHTML, /<img|<library/);
  read([{ action: 'disable', serviceId: 'reader', ts: 'not a date' }]);
  assert.match(context.auditRowsEl.innerHTML, /<time><\/time>/);
});

test('the Travel sign turns red for what fails and claims nothing it has not read', () => {
  const nodes = {};
  const node = (id) => nodes[id] ||= { value: { textContent: '' }, label: {}, closed: false,
    querySelector(selector) { return selector === 'a' ? null : selector === 'b' ? this.value : this.label; }, toggleAttribute(_name, on) { this.closed = on; } };
  const button = () => Object.assign(element(), { disabled: false });
  const context = vm.createContext({
    document: { getElementById: node }, window: { Looks: { gates: (bundles) => bundles ? 'gates:' + bundles.length : 'unlit' } }, fx: { swapText(target, text) { target.textContent = text; }, arrive() { context.arrivals += 1; } },
    arrivals: 0, activePage: 'travel', mutationInFlight: 0, dashboardState: { services: [] }, travelEl: {}, travelBundlesEl: {},
    travelDirectBtn: button(), travelVpnBtn: button(), travelDisableSharesBtn: button(),
    isAgent: (service) => service.kind === 'agent', paintLinks(region, markup) { region.markup = markup; },
  });
  vm.runInContext(between('      function travelStateLabel(', '      // A telemetry refresh can arrive while') + between('      // The way home as an overhead sign', '      // Direct leaves through the home connection'), context);
  const sign = (travel) => { context.renderTravel(travel); return ['travelPath', 'travelExit', 'travelRoute', 'travelOpen'].map((id) => [nodes[id].value.textContent, nodes[id].label.textContent, nodes[id].closed ? 'red' : ''].filter(Boolean).join(' | ')); };

  assert.deepEqual(sign(null), ['Unavailable | Private path | red', 'Exit node', 'Transmission', 'Public']);
  assert.equal(context.travelBundlesEl.markup, 'unlit');
  assert.equal(context.arrivals, 0);
  assert.equal(context.travelVpnBtn.disabled, true);

  const target = (state) => ({ state });
  const travel = {
    summary: { state: 'ready' }, connector: { name: 'router', state: 'ready', advertisedRoutes: ['a', 'b'], missingRoutes: [] }, privateAccess: { state: 'ready' }, exitNode: { state: 'ready' },
    transmission: { desiredMode: 'direct', effectiveMode: 'direct', placeholderConfig: true }, exposures: { activeCount: 0 }, bundles: [{ targets: [target('ready'), target('ready')] }, { targets: [target('ready')] }],
  };
  assert.deepEqual(sign(travel), ['Open | Private path', 'On | Exit node', 'Transmission', '0 | Public']);
  assert.equal(nodes.travelPath.title, '2 routes through router');
  assert.equal(context.travelBundlesEl.markup, 'gates:2');
  assert.equal(context.travelDisableSharesBtn.hidden, true);
  assert.deepEqual([context.travelDirectBtn.disabled, context.travelVpnBtn.disabled], [true, false]);
  context.renderTravel(travel);
  assert.equal(context.arrivals, 1, 'only the first reading plays the entrance');

  assert.deepEqual(sign({ ...travel, privateAccess: { state: 'blocked' }, bundles: [{ targets: [target('blocked'), target('degraded'), target('ready')] }] })[0], '1 of 3 | Private path | red');
  assert.deepEqual(sign({ ...travel, privateAccess: { state: 'degraded' }, connector: { ...travel.connector, state: 'degraded', missingRoutes: ['c'] } })[0], 'Limited | Private path, 1 route missing | red');
  assert.deepEqual(sign({ ...travel, privateAccess: { state: 'blocked' }, connector: { state: 'blocked' }, exitNode: { state: 'blocked' } }).slice(0, 2), ['Closed | Private path | red', 'Down | Exit node | red']);
  assert.equal(sign({ ...travel, transmission: { desiredMode: 'vpn', effectiveMode: 'direct', rolloutPending: true } })[2], 'Transmission, switching');
  assert.equal(sign({ ...travel, transmission: { desiredMode: 'vpn', effectiveMode: 'vpn', placeholderConfig: true } })[2], 'Transmission, not configured | red');

  // The live list wins over a snapshot that may be a minute old, and agents are not shares.
  context.dashboardState.services = [{ enabled: true }, { enabled: false }, { enabled: true, kind: 'agent' }];
  assert.equal(sign(travel)[3], '1 | Public');
  assert.equal(context.travelDisableSharesBtn.hidden, false);
  context.dashboardState.services = [];
  assert.equal(sign({ ...travel, exposures: { activeCount: 3 } })[3], '3 | Public');
});

test('Overview binds machines by role and never marks partial readiness as healthy', () => {
  const entry = (node, value) => ({ labels: { node }, values: [[0, value]] });
  const metrics = {
    node_role: { series: [{ labels: { node: 'server', role: 'control-plane' } }] },
    node_ready: { series: [entry('pi', 1), entry('server', 1)] },
    node_cpu: { series: [entry('server', 0), entry('pi', .4)] },
  };
  const context = { window: { Pulse: require('./pulse') }, pulseMetric: (name) => metrics[name] };
  vm.createContext(context);
  vm.runInContext(between('      function overviewNodes()', '      const overviewEl ='), context);
  const nodes = context.overviewNodes();
  assert.equal(nodes.nodeCount, '2/2');
  assert.equal(nodes.nodeTone, 'status');
  assert.equal(nodes.core.name, 'server');
  assert.equal(nodes.edge.name, 'pi');
  assert.equal(nodes.core.cpu.values[0][1], 0);
  for (const name of ['server', 'pi']) {
    metrics.node_ready.series = [entry(name, 1)];
    assert.equal(context.overviewNodes().nodeTone, 'warning');
    assert.equal(context.overviewNodes().nodeCount, '1 ready');
  }
  metrics.node_ready.series = [entry('server', 0), entry('pi', 1)];
  assert.equal(context.overviewNodes().nodeTone, 'danger');
  delete metrics.node_role;
  assert.equal(context.overviewNodes().core.name, undefined);
  delete metrics.node_ready;
  assert.equal(context.overviewNodes().nodeCount, '—');
});

test('Now Playing streams only on visible Overview, advances the clock and honors seeks and pauses', () => {
  const track = { firstChild: { style: {} } };
  const time = {};
  const list = { addEventListener() {}, children: [{ querySelector: (s) => s === '.stream-track' ? track : time }] };
  const nodes = { playbackList: list, playbackCount: {}, playbackSummary: {} };
  const sources = [];
  let now = 0;
  const context = vm.createContext({
    activePage: 'pulse', document: { hidden: false, getElementById: (id) => nodes[id] },
    performance: { now: () => now }, setInterval() {}, clearInterval() {},
    EventSource: class {
      constructor(url) { this.url = url; sources.push(this); }
      close() { this.closed = true; }
      push(sessions) { this.onmessage({ data: JSON.stringify({ sessions }) }); }
    },
  });
  vm.runInContext(between('      function escapeHtml(', '      function setBtnLoading(') +
    between('      function playbackTime(', '      function overviewNodes('), context);
  context.syncPlayback();
  context.activePage = 'overview';
  context.document.hidden = true;
  context.syncPlayback();
  context.document.hidden = false;
  context.syncPlayback();
  context.syncPlayback();
  assert.equal(sources.length, 1);
  const stream = sources[0];
  assert.equal(stream.url, '/api/jellyfin/now-playing/events');
  const item = { title: '<Series>', viewer: 'A & B', subtitle: 'Episode 10', episode: 'S2E10',
    poster: '/api/jellyfin/posters/' + 'a'.repeat(32), position: 3605, duration: 7210 };
  stream.push([item]);
  assert.equal(nodes.playbackCount.textContent, '1');
  assert.equal(nodes.playbackSummary.textContent, 'Jellyfin');
  assert.match(list.innerHTML, /lamp status/);
  assert.match(list.innerHTML, /<img .*A &amp; B.*&lt;Series&gt;.*Episode 10.*S2E10.*2:00:10/);
  assert.equal(time.textContent, '1:00:05');
  assert.equal(track.firstChild.style.width, '50%');
  now += 2000;
  context.tickPlayback();
  assert.equal(time.textContent, '1:00:07');
  stream.push([{ ...item, position: 3, paused: true }]);
  now += 5000;
  context.tickPlayback();
  assert.match(list.innerHTML, /lamp off.*Paused/);
  assert.equal(time.textContent, '0:03');
  stream.push([{ ...item, position: 7209 }]);
  now += 2000;
  context.tickPlayback();
  assert.equal(time.textContent, '2:00:10');
  assert.equal(track.firstChild.style.width, '100%');
  stream.push([{ title: 'Radio', poster: 'https://invalid.example/', duration: null, position: null }]);
  assert.equal(track.hidden, true);
  assert.doesNotMatch(list.innerHTML, /<img/);
  stream.push([]);
  assert.equal(list.innerHTML, '');
  assert.equal(nodes.playbackCount.textContent, '0');
  assert.equal(nodes.playbackSummary.textContent, 'No active streams');
  stream.onerror();
  assert.equal(nodes.playbackCount.textContent, '—');
  assert.equal(nodes.playbackSummary.textContent, 'Jellyfin unavailable');
  stream.push([item]);
  now += 14000;
  context.tickPlayback();
  assert.equal(nodes.playbackCount.textContent, '—');
  assert.equal(nodes.playbackSummary.textContent, 'Jellyfin unavailable');
  context.document.hidden = true;
  context.syncPlayback();
  assert.equal(stream.closed, true);
  stream.push([item]);
  assert.doesNotMatch(list.innerHTML, /Series/);
});

test('poster retries are bounded and stop when the stream disappears', () => {
  const timers = [];
  const context = vm.createContext({ setTimeout: (fn, ms) => timers.push({ fn, ms }) });
  vm.runInContext(between('      function retryPoster(', "      document.getElementById('playbackList').addEventListener"), context);
  const image = { tagName: 'IMG', dataset: {}, isConnected: true, src: 'poster' };
  context.retryPoster({ target: image });
  assert.equal(image.hidden, true);
  assert.equal(timers[0].ms, 2000);
  timers.shift().fn();
  assert.equal(image.hidden, false);
  context.retryPoster({ target: image });
  assert.equal(timers[0].ms, 8000);
  image.isConnected = false;
  timers.shift().fn();
  assert.equal(image.hidden, true);
  context.retryPoster({ target: image });
  assert.equal(timers.length, 0);
});

test('Overview and Pulse share pending metrics and drop readings on failure', async () => {
  const requests = [];
  let finish;
  const context = {
    activePage: 'overview', document: { hidden: false }, hasLoadedDashboard: true,
    dashboardState: { metrics: {} }, renderVitals() {}, renderOverview() {},
    window: { Pulse: { fetch: (names) => {
      requests.push(names);
      return new Promise((resolve) => { finish = resolve; });
    } } },
  };
  vm.createContext(context);
  vm.runInContext(between('      let vitalsAt =', '      function vitalSeries(') +
    between('      const pulseMetric =', '      const pulseEl =') +
    between('      async function loadMetrics(', '      function renderOverview()'), context);
  const first = context.loadVitals();
  context.activePage = 'pulse';
  assert.equal(context.loadVitals(true), first);
  assert.equal(requests.length, 1);
  finish({ metrics: Object.fromEntries(requests[0].map((name) => [name, { state: 'live', series: [{}] }])) });
  await first;
  context.activePage = 'overview';
  context.loadVitals();
  assert.equal(requests.length, 1);
  context.window.Pulse.fetch = async () => { throw new Error('offline'); };
  await context.loadVitals(true);
  assert.equal(context.dashboardState.metrics['node_ready|24h'].state, 'degraded');
  assert.equal(context.dashboardState.metrics['node_cpu|24h'].series.length, 0);
  assert.equal(context.dashboardState.powerMonth.state, 'unavailable');
  context.document.hidden = true;
  assert.equal(context.loadVitals(true), undefined);
});

test('Overview Power leads with the month-to-date cost and keeps the live draw secondary', () => {
  const context = {
    window: { Pulse: require('./pulse') }, attrText: String,
    dashboardState: { powerMonth: {
      state: 'live', month: '2026-12', costSgd: 10.3893, recordedSgd: 6.9324, liveSgd: 3.4569,
      recordedThrough: '2026-12-13T16:10:00.000Z', coveragePercent: 99.23,
    } },
  };
  vm.createContext(context);
  vm.runInContext(between('      const monthName =', '      function renderVitals()'), context);
  const watts = { values: [[1, 61], [2, 69.44]] };
  const tile = context.powerVital(watts);
  assert.equal(tile.caption, 'Power · Dec');
  assert.match(tile.value, /^<span class="vital-value vital-money" data-roll="10.39">10.39<\/span>/);
  assert.match(tile.value, /<span class="vital-aux"><i>now<\/i>69.4<span>W<\/span><\/span>$/);
  assert.equal(tile.label, 'Power · Dec, S$ 10.39 so far, 69.4\u00a0W now · Pulse');
  assert.match(tile.title, /^Month to date S\$ 10.39 · S\$ 6.93 saved through 14 Dec, 00:10 SGT, S\$ 3.46 live since · 99.2% coverage/);

  context.dashboardState.powerMonth.coveragePercent = 80;
  assert.equal(context.powerVital(watts).caption, 'Power · Dec · partial');

  // An unavailable month never shows a stale total or a currency sign beside the dash.
  context.dashboardState.powerMonth = { state: 'unavailable' };
  const missing = context.powerVital({ values: [] });
  assert.match(missing.caption, /^Power · [A-Z][a-z]{2}$/);
  assert.match(missing.value, /vital-money is-empty" data-roll="—">—</);
  assert.doesNotMatch(missing.value, /vital-aux/, 'no draw, no second dash');
  assert.match(missing.label, /cost unavailable/);
});
