const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');

// Synthetic fixtures only: raw advice deliberately differs from the apply plan.
function workload(overrides = {}) {
  return {
    namespace: 'apps', workload: 'reader', release: 'reader', container: 'main',
    action: 'upsize', notes: [], cpu_p95_m: 0, mem_p95_mi: 100,
    restarts_window: 8, current_restarts: 0, matched_pods: 1, replicas: 1,
    current: { requests: { cpu: '100m', memory: '256Mi' }, limits: { cpu: '1', memory: '1Gi' } },
    recommended: { requests: { cpu: '75m', memory: '320Mi' }, limits: { cpu: '750m', memory: '1280Mi' } },
    ...overrides,
  };
}
function snapshot(rows = [workload()]) {
  return {
    fetch: { state: 'live', lastFetchOk: true, lastRunAt: '2026-09-29T18:30:00Z' },
    report: { recommendations: rows, metricsWindow: '14d', metricsCoverageDaysEstimate: 14.5,
      summary: { containers_analyzed: rows.length, containers_with_metrics: rows.length,
        total_current_requests_cpu_m: 100, total_recommended_requests_cpu_m: 75 } },
    applyPreflight: { builtAt: '2026-09-30T01:00:00Z', selectedCount: 1,
      selected: [{ ...rows[0], selection_reason: 'upsize_with_node_fit_under_advisory_pressure',
        recommended: { requests: { cpu: '100m', memory: '320Mi' }, limits: { cpu: '1', memory: '1280Mi' } } }],
      skipped: [], hardFitOk: true, advisoryPressure: { cpu: true, memory: false },
      nodeFit: { hard_fit_ok: true, nodes: [{ name: 'node-1',
        allocatable: { cpu_m: 8000, memory_mi: 32000 }, advisory_budget: { cpu_m: 4800, memory_mi: 20800 },
        current_requests: { cpu_m: 6000, memory_mi: 20000 }, projected_requests: { cpu_m: 6000, memory_mi: 20064 } }] },
      currentRequests: { cpu_m: 6000, memory_mi: 20000 },
      projectedRequestsAfterSelected: { cpu_m: 6000, memory_mi: 20064 } },
    schedule: { nextRunAt: '2026-10-04T19:30:00Z', timeZone: 'Asia/Singapore', schedule: '30 3 * * 1' },
  };
}
function api() {
  const file = __dirname + '/tuning.js';
  const context = { module: { exports: {} }, URL, Intl, console };
  vm.runInNewContext(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', context);
  return context.module.exports;
}

test('the ledger uses adjusted selected resources and whole-cluster preview totals, not raw advice', () => {
  const tuning = api();
  assert.equal(typeof tuning.buildModel, 'function', 'the tuning model must exist');
  const model = tuning.buildModel(snapshot());
  assert.equal(model.previewAvailable, true);
  assert.equal(model.counts.selected, 1);
  assert.equal(model.rows[0].current.requests.cpu, '100m');
  assert.equal(model.rows[0].recommended.requests.cpu, '100m');
  assert.equal(model.rows[0].recommended.limits.cpu, '1');
  assert.equal(model.rows[0].report.recommended.requests.cpu, '75m');
  assert.equal(model.cpuDelta, 0);
  assert.equal(model.memoryDelta, 64);
  const data = snapshot();
  data.report.recommendations[0].current = { requests: { cpu: '20m', memory: '128Mi' } };
  assert.equal(tuning.buildModel(data).rows[0].current.requests.cpu, '100m', 'current quantities also come from selected preflight');
});

test('all discovered containers remain inspectable, with no-change and waiting classified before skip reasons', () => {
  const tuning = api();
  const rows = [workload(), workload({ workload: 'quiet', release: 'quiet', action: 'no-change' }),
    workload({ workload: 'new', release: 'new', action: 'no-change', cpu_p95_m: null, notes: ['awaiting_metrics'] }),
    workload({ workload: 'small', release: 'small', action: 'downsize', notes: ['restart_guard'] })];
  const data = snapshot(rows);
  data.applyPreflight.skipped = rows.slice(1).map((row) => ({ release: row.release, container: row.container, reason: 'not_allowlisted' }));
  const model = tuning.buildModel(data);
  assert.deepEqual(JSON.parse(JSON.stringify(model.counts)), { selected: 1, deferred: 2, unchanged: 1, all: 4 });
  assert.equal(model.rows[1].status, 'No change');
  assert.equal(model.rows[2].status, 'Awaiting metrics');
  assert.equal(model.rows[3].reason, 'Manual only');
  assert.equal(tuning.filterRows(model, { view: 'all' }).length, 4);
  assert.equal(tuning.filterRows(model, { view: 'selected' }).length, 1);
  assert.equal(tuning.filterRows(model, { view: 'deferred' }).length, 2);
  assert.equal(tuning.filterRows(model, { view: 'unchanged' }).length, 1);
  assert.equal(tuning.filterRows(model, { view: 'all', action: 'downsize', note: 'restart_guard', query: 'small' }).length, 1);
  assert.equal(tuning.filterRows(model, { view: 'all', query: 'absent' }).length, 0);
});

test('no-change explains the report threshold without claiming raw requests and limits are identical', () => {
  const tuning = api();
  const data = snapshot([workload({ action: 'no-change',
    current: { requests: { cpu: '100m', memory: '192Mi' }, limits: { cpu: '1', memory: '384Mi' } },
    recommended: { requests: { cpu: '100m', memory: '185Mi' }, limits: { cpu: '1', memory: '370Mi' } } })]);
  data.applyPreflight.selected = [];
  data.applyPreflight.selectedCount = 0;
  const model = tuning.buildModel(data);
  const row = model.rows[0];
  assert.equal(row.action, 'no-change');
  assert.equal(row.category, 'unchanged');
  assert.equal(row.status, 'No change');
  assert.equal(row.limitsChanged, true);
  assert.equal(row.reason, 'Within threshold');
  const html = tuning.renderRow(row, model);
  assert.match(html, /192Mi[\s\S]*185Mi/);
  assert.match(html, /384Mi[\s\S]*370Mi/);
  assert.doesNotMatch(html, /limits (?:too|only)/, 'only a proposal says its limits move');
});

test('partial skip identities never spread reasons across workloads or namespaces', () => {
  const tuning = api();
  const rows = [workload(), workload({ workload: 'reader-worker' }), workload({ namespace: 'other' })];
  const data = snapshot(rows);
  data.applyPreflight.skipped = [{ release: 'reader', container: 'main', reason: 'node_capacity_block' }];
  const model = tuning.buildModel(data);
  assert.equal(model.counts.selected, 1);
  assert.equal(model.rows[1].status, 'Deferred');
  assert.equal(model.rows[1].reason, 'Reason unclear');
  assert.equal(model.rows[2].reason, model.rows[1].reason);
  data.applyPreflight.skipped[0].namespace = 'other';
  const precise = tuning.buildModel(data);
  assert.match(precise.rows[2].reason, /node capacity/i);
  assert.doesNotMatch(precise.rows[1].reason, /node capacity/i);
});

test('limit-only growth is proposed even when requests are steady', () => {
  const tuning = api();
  const data = snapshot();
  data.applyPreflight.selected[0].recommended.requests.memory = '256Mi';
  const row = tuning.buildModel(data).rows[0];
  assert.equal(row.limitOnly, true);
  assert.equal(row.limitsChanged, true);
  assert.equal(row.action, 'upsize');
  assert.equal(row.category, 'selected');
});

test('missing evidence does not turn into a zero-change or safe preview', () => {
  const tuning = api();
  for (const mutate of [d => delete d.applyPreflight, d => d.applyPreflight.builtAt = 'invalid',
    d => d.fetch.state = 'degraded', d => d.fetch.lastFetchOk = false,
    d => d.applyPreflight.selectedCount = 20, d => delete d.report,
    d => delete d.applyPreflight.selected[0].namespace,
    d => delete d.applyPreflight.nodeFit, d => d.applyPreflight.nodeFit = {},
    d => delete d.applyPreflight.nodeFit.hard_fit_ok, d => delete d.applyPreflight.nodeFit.nodes,
    d => delete d.applyPreflight.currentRequests, d => d.applyPreflight.currentRequests.memory_mi = null,
    d => d.applyPreflight.projectedRequestsAfterSelected = {},
    d => d.applyPreflight.projectedRequestsAfterSelected.cpu_m = '6000']) {
    const data = snapshot(); mutate(data);
    const model = tuning.buildModel(data);
    assert.equal(model.previewAvailable, false);
    assert.equal(model.counts.selected, 0);
    assert.equal(model.cpuDelta, null);
  }
  const data = snapshot();
  delete data.applyPreflight.currentRequests;
  assert.equal(tuning.buildModel(data).cpuDelta, null);
  assert.equal(tuning.buildModel(null).rows.length, 0);
});

test('the exporter failed-plan fallback is unavailable despite a healthy fetch and fresh timestamp', () => {
  const tuning = api();
  const data = snapshot();
  // Exact applyPreflight shape from exporter.build_ui_payload after build_apply_plan throws.
  data.applyPreflight = { builtAt: '2026-09-30T01:00:00Z', selectedCount: 0, selected: [], nextUp: [],
    skipped: [], skipSummary: [], selectedReasonCounts: {}, skippedReasonCounts: {},
    advisoryPressure: { cpu: false, memory: false }, nodeFit: { assumptions: 'A new pod may land on any node.' }, hardFitOk: false,
    budgets: {}, currentRequests: {}, projectedRequestsAfterSelected: {} };
  const model = tuning.buildModel(data);
  assert.equal(model.previewAvailable, false);
  assert.equal(model.cpuDelta, null);
  assert.equal(model.memoryDelta, null);
  assert.match(model.rows[0].reason, /Preview unavailable/);
  const h = viewHarness();
  const view = tuning.createView(h.root);
  view.render(data);
  assert.equal(view.preview, null, 'Overview must not treat a failed plan as zero proposals');
  assert.match(h.ids.tuningSummary.innerHTML, /Preview unavailable/);
  for (const cell of ['CPU', 'Memory', 'Node fit']) assert.ok(h.ids.tuningSummary.innerHTML.includes('<dt>' + cell + '</dt><dd>Unknown'), cell);
  assert.doesNotMatch(h.ids.tuningSummary.innerHTML, /Fits|Blocked|No change|tn-now|tn-step|tn-dim|tn-advised/, 'the nodes stay undrawn');
  assert.equal(h.ids.tuningEmpty.hidden, true, 'the head of the sheet has already said why the list is empty');
  assert.match(h.buttons[0].innerHTML, /Proposed <span aria-hidden="true">—/, 'the count is unknown, not zero');
  assert.doesNotMatch(h.ids.tuningDiagnostics.innerHTML, /may land on any node/, 'a failed plan vouches for nothing');
});

test('successful empty-selection plans still show a zero-change preview, including zero request totals', () => {
  const tuning = api();
  for (const totals of [{ cpu_m: 6000, memory_mi: 20000 }, { cpu_m: 0, memory_mi: 0 }]) {
    const data = snapshot();
    data.applyPreflight.selected = [];
    data.applyPreflight.selectedCount = 0;
    data.applyPreflight.currentRequests = totals;
    data.applyPreflight.projectedRequestsAfterSelected = totals;
    data.applyPreflight.nodeFit.nodes[0].current_requests = totals;
    data.applyPreflight.nodeFit.nodes[0].projected_requests = totals;
    const model = tuning.buildModel(data);
    assert.equal(model.previewAvailable, true);
    assert.equal(model.counts.selected, 0);
    assert.equal(model.cpuDelta, 0);
    assert.equal(model.memoryDelta, 0);
    const html = tuning.renderSummary(model);
    for (const cell of ['CPU', 'Memory']) assert.ok(html.includes('<dt>' + cell + '</dt><dd>No change'), cell);
    assert.match(html, /<dt>Node fit<\/dt><dd>Fits/);
    assert.doesNotMatch(html, /Preview unavailable|tn-step|tn-dim/);
  }
});

test('a loose date-like token is not a valid preflight timestamp', () => {
  const tuning = api();
  for (const token of ['0', '1', 'September 30, 2026', '', null]) {
    const data = snapshot(); data.applyPreflight.builtAt = token;
    assert.equal(tuning.buildModel(data).previewAvailable, false, String(token));
  }
});

test('advice-only limits never read as queued changes and unmeasured proposals do not claim steady resources', () => {
  const tuning = api();
  const data = snapshot(); data.applyPreflight.selected = []; data.applyPreflight.selectedCount = 0;
  let model = tuning.buildModel(data);
  const advice = tuning.renderRow(model.rows[0], model);
  assert.match(advice, /CPU limit<\/dt><dd>[\s\S]*?1 <i>→<\/i> <strong>750m/);
  assert.doesNotMatch(advice, /limits (?:too|only)/);
  const missing = snapshot(); missing.applyPreflight.selected[0].current = {}; missing.applyPreflight.selected[0].recommended = {};
  model = tuning.buildModel(missing);
  assert.equal(model.rows[0].action, 'unknown');
});

test('duplicate full identities do not attach one selected proposal twice, and absent report entries remain visible', () => {
  const tuning = api();
  const data = snapshot([workload(), workload()]);
  const model = tuning.buildModel(data);
  assert.equal(model.counts.selected, 1);
  assert.equal(model.counts.all, 3);
  assert.equal(new Set(model.rows.map(row => row.key)).size, 3);
  assert.equal(model.rows.filter(row => row.proposal).length, 1);
  data.report.recommendations = [];
  assert.equal(tuning.buildModel(data).counts.selected, 1);
});

test('the decision summary separates reservations, node fit, pressure, schedule, and actual PR execution', () => {
  const tuning = api();
  assert.equal(typeof tuning.renderSummary, 'function');
  const data = snapshot();
  data.lastApply = { runAt: '2026-09-27T19:30:00Z', status: 'created_or_updated', prCount: 1,
    execution: { pull_requests: [{ release: 'reader', status: 'created', pr_url: 'https://github.com/example/cluster/pull/42' }] } };
  const html = tuning.renderSummary(tuning.buildModel(data));
  assert.match(html, /<dt>CPU<\/dt><dd>No change/);
  assert.match(html, /<dt>Memory<\/dt><dd>\+64Mi<span>20000 → 20064Mi/);
  assert.match(html, /<dt>Node fit<\/dt><dd>Fits/);
  // One zone for every time; the year and the zone are in the title.
  assert.match(html, /<dt>Next PRs<\/dt><dd><time datetime="2026-10-04T19:30:00\.000Z" title="5 Oct 2026, 03:30 Asia\/Singapore">Mon 5 Oct, 03:30</);
  assert.match(html, /<dt>Last PRs<\/dt><dd><time [^>]*>Mon 28 Sep, 03:30</);
  assert.match(html, /<dt>Report<\/dt><dd><time [^>]*>Wed 30 Sep, 02:30</);
  assert.doesNotMatch(html, /UTC/);
  assert.match(html, /<a href="https:\/\/github.com\/example\/cluster\/pull\/42"[^>]*>#42<\/a>/);
  assert.doesNotMatch(html, /75m|merged|deployed|applied/i, 'an opened PR is not a rollout, and raw advice is not the plan');
});

test('rendered evidence distinguishes zero from absent metrics and history from current restarts', () => {
  const tuning = api();
  assert.equal(typeof tuning.renderRow, 'function');
  const data = snapshot();
  const html = tuning.renderRow(tuning.buildModel(data).rows[0], tuning.buildModel(data));
  assert.match(html, /p95 0m/, 'a measured zero is a number');
  assert.match(html, /p95 100Mi/);
  assert.match(html, /<dt>Restarts<\/dt><dd>8 in 14d, 0 now/);
  assert.match(html, /<dt>Pods<\/dt><dd>1 of 1/);
  assert.match(html, /<dt>Preflight<\/dt>/);
  assert.match(html, /100m/);
  assert.doesNotMatch(html, /750m|75m/);
  data.report.recommendations[0].restart_assessment = { status: 'node_reboot', reason: 'confirmed_node_reboot', excluded_restarts: 1 };
  const reboot = tuning.renderRow(tuning.buildModel(data).rows[0], tuning.buildModel(data));
  assert.match(reboot, /confirmed node reboot, 1 excluded/);
  assert.match(reboot, /8 in 14d/, 'keep raw history visible alongside the exemption');
  delete data.report.recommendations[0].cpu_p95_m;
  delete data.report.recommendations[0].current_restarts;
  const missing = tuning.renderRow(tuning.buildModel(data).rows[0], tuning.buildModel(data));
  assert.doesNotMatch(missing, /p95 0m|0 now/);
  assert.match(missing, /8 in 14d, — now/);
  data.applyPreflight.selected = [];
  data.applyPreflight.selectedCount = 0;
  const waiting = tuning.renderRow(tuning.buildModel(data).rows[0], tuning.buildModel(data));
  assert.match(waiting, /<dt>CPU p95<\/dt><dd>—/);
  const limits = snapshot();
  limits.applyPreflight.selected[0].recommended.requests.memory = '256Mi';
  assert.match(tuning.renderRow(tuning.buildModel(limits).rows[0], tuning.buildModel(limits)), /limits only/);
});

test('rows with one outcome share one heading: proposals first, then the commonest reason', () => {
  const tuning = api();
  const names = ['reader', 'a', 'b', 'c', 'd', 'quiet'];
  const data = snapshot(names.map((name) => workload({ workload: name, release: name, action: name === 'quiet' ? 'no-change' : 'upsize' })));
  data.applyPreflight.skipped = [['a', 'node_capacity_block'], ['b', 'not_allowlisted'], ['c', 'not_allowlisted'], ['d', 'a_reason_added_later']]
    .map(([release, reason]) => ({ release, container: 'main', reason }));
  const model = tuning.buildModel(data);
  assert.deepEqual(JSON.parse(JSON.stringify(tuning.groupRows(model.rows).map((group) => [group.label, group.rows.length]))),
    [['Proposed', 1], ['Manual only', 2], ['Exceeds node capacity', 1], ['a reason added later', 1], ['No change', 1]]);
  const h = viewHarness();
  tuning.createView(h.root).render(data);
  assert.doesNotMatch(h.ids.tuningRows.innerHTML, /<h2>/, 'the pressed filter already names the proposals');
  h.buttons[1].fire('click');
  assert.deepEqual([...h.ids.tuningRows.innerHTML.matchAll(/<h2>(.*?) <span>(\d+)/g)].map((match) => match[1] + ' ' + match[2]),
    ['Manual only 2', 'Exceeds node capacity 1', 'a reason added later 1']);
  h.buttons[2].fire('click');
  assert.doesNotMatch(h.ids.tuningRows.innerHTML, /<h2>/);
});

test('a request is drawn to scale: the step it takes, and a break where use runs off the sheet', () => {
  const tuning = api();
  const drawn = (from, to, used) => {
    const data = snapshot([workload({ cpu_p95_m: used })]);
    data.applyPreflight.selected[0].current = { requests: { cpu: from, memory: '256Mi' }, limits: {} };
    data.applyPreflight.selected[0].recommended = { requests: { cpu: to, memory: '256Mi' }, limits: {} };
    const model = tuning.buildModel(data);
    return tuning.renderRow(model.rows[0], model).match(/<span class="tn-part"[\s\S]*?(?=<span class="tn-part"|<\/summary>)/)[0];
  };
  const grown = drawn('100m', '125m', 110);
  assert.match(grown, /data-way="up" style="--a:71\.43%;--b:89\.29%;--used:78\.57%"/);
  assert.match(grown, /tn-step/);
  assert.match(grown, /<b>\+25m<\/b>/);
  assert.doesNotMatch(grown, /tn-past/);
  const cut = drawn('125m', '100m', 20);
  assert.match(cut, /data-way="down" style="--a:71\.43%;--b:89\.29%/, 'the same two sizes, whichever comes first');
  assert.match(cut, /<b>−25m<\/b>/);
  const beyond = drawn('100m', '125m', 900);
  assert.match(beyond, /tn-past/);
  assert.match(beyond, /--used:100\.00%/);
  const steady = drawn('1', '1000m', 500);
  assert.match(steady, /data-way="same"/, 'one core is one thousand millicores');
  assert.doesNotMatch(steady, /tn-step|tn-dim|→/);
  const unread = drawn(undefined, '100m', 50);
  assert.match(unread, /data-way="unknown"/);
  assert.doesNotMatch(unread, /tn-step|tn-dim/, 'no size is claimed from half a comparison');
});

test('a node is drawn against what it can allocate, the CPU it must keep free, and the advised ceiling', () => {
  const tuning = api();
  const node = (now, next, reserve) => {
    const data = snapshot();
    const fit = data.applyPreflight.nodeFit;
    fit.nodes[0].current_requests.cpu_m = now;
    fit.nodes[0].projected_requests.cpu_m = next;
    if (reserve !== undefined) fit.cpu_headroom = { nodes: { 'node-1': { required_cpu_headroom_m: reserve } } };
    return tuning.renderSummary(tuning.buildModel(data)).match(/<div class="tn-part is-node"[\s\S]*?(?=<div class="tn-part is-node"|<dl)/)[0];
  };
  const roomy = node(4000, 4400, 1000);
  assert.match(roomy, /--a:50\.00%;--b:55\.00%;--cap:100\.00%;--advised:60\.00%;--reserve:12\.50%/);
  assert.match(roomy, /CPU requests 4000 of 8000m, then 4400m\. Advised ceiling 4800m\. Kept free 1000m\./, 'the drawing is also a sentence');
  assert.match(roomy, /tn-reserve/);
  assert.doesNotMatch(roomy, /data-short|data-crowded/);
  const tight = node(6000, 7200, 1000);
  assert.match(tight, /data-short data-crowded/, 'growing into the CPU that must stay free does not fit');
  assert.match(tight, /Does not fit/);
  assert.doesNotMatch(node(7200, 7200, 1000), /data-short/, 'a node already past the line is not blamed on a plan that adds nothing');
  assert.match(node(7000, 8400), /data-short/);
  const plain = node(4000, 4000);
  assert.doesNotMatch(plain, /tn-reserve|tn-step|Kept free/, 'an unreported reserve is left out, not drawn as zero');
});

test('unavailable and unknown states never acquire a passing status', () => {
  const tuning = api();
  assert.equal(typeof tuning.renderSummary, 'function');
  const data = snapshot();
  delete data.applyPreflight.hardFitOk;
  data.lastApply = { runAt: '2026-09-27T19:30:00Z', status: 'new_backend_result' };
  let html = tuning.renderSummary(tuning.buildModel(data));
  assert.match(html, /<dt>Node fit<\/dt><dd>Unknown/);
  assert.match(html, /data-tone="danger"><dt>Last PRs<\/dt>[\s\S]*?new backend result/);
  assert.doesNotMatch(html, /Fits/);
  data.applyPreflight.builtAt = 'bad';
  data.lastApply.runAt = 'bad';
  html = tuning.renderSummary(tuning.buildModel(data));
  assert.match(html, /Preview unavailable/);
  assert.match(html, /<dt>Last PRs<\/dt><dd>None/);
  assert.doesNotMatch(html, /Fits|new backend result/);
});

test('API strings are escaped in every rendered surface and unsafe PR URLs are not links', () => {
  const tuning = api();
  assert.equal(typeof tuning.renderDiagnostics, 'function');
  const attack = '<img src=x onerror="alert(1)">';
  const row = workload({ workload: attack, notes: [attack], current: { requests: { cpu: attack, memory: '1Gi' } } });
  const data = snapshot([row]);
  data.applyPreflight.selected[0].selection_reason = attack;
  data.fetch.detail = attack;
  data.report.policy = { [attack]: attack };
  data.runtime = { latestMarkdown: attack };
  data.lastApply = { runAt: '2026-09-27T19:30:00Z', status: attack, execution: { pull_requests:
    ['javascript:alert(1)', 'data:text/html,bad', 'https://github.com.evil.test/a/b/pull/1', 'https://evil.test/a/b', 'https://user:pass@github.com/a/b/pull/1']
      .map(pr_url => ({ pr_url, release: attack, status: attack })) } };
  const model = tuning.buildModel(data);
  const html = tuning.renderSummary(model) + tuning.renderRow(model.rows[0], model) + tuning.renderDiagnostics(model);
  assert.doesNotMatch(html, /<img|href="(?:javascript|data):|href="https:\/\/(?:evil|github\.com\.evil|user:pass)/);
  assert.match(html, /&lt;img/);
  data.applyPreflight.selected[0].selection_reason = '__proto__';
  assert.equal(typeof tuning.buildModel(data).rows[0].reason, 'string');
});

function viewHarness() {
  const document = { activeElement: null };
  const decode = value => value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  function element(dataset = {}) {
    return { dataset, value: 'all', textContent: '', hidden: false, innerHTML: '', listeners: {}, attrs: {}, classList: { toggle() {} },
      addEventListener(event, fn) { this.listeners[event] = fn; },
      setAttribute(key, value) { this.attrs[key] = value; },
      focus() { document.activeElement = this; },
      fire(event) { this.listeners[event]?.({ target: this }); },
    };
  }
  const ids = Object.fromEntries(['tuningSummary', 'tuningRows', 'tuningCount', 'tuningEmpty', 'noteFilter', 'tuningAction',
    'searchInput', 'tuningDiagnostics', 'tuningRawReport', 'tuningRawExecution'].map(id => [id, element()]));
  ids.searchInput.value = '';
  let rows = [], markup = '';
  Object.defineProperty(ids.tuningRows, 'innerHTML', {
    get: () => markup,
    set(value) {
      markup = value;
      rows = [...value.matchAll(/<details class="tuning-row" data-tuning-key="([^"]+)"( open)?>/g)].map(match => {
        const row = element({ tuningKey: decode(match[1]) });
        row.open = Boolean(match[2]);
        row.summary = element();
        row.contains = value => value === row.summary;
        row.querySelector = () => row.summary;
        return row;
      });
    },
  });
  ids.tuningRows.querySelectorAll = () => rows;
  ids.tuningSummary.querySelector = () => null;
  const buttons = ['selected', 'deferred', 'unchanged', 'all'].map(view => element({ tuningView: view }));
  const root = { ownerDocument: document, querySelector: id => ids[id.slice(1)], querySelectorAll: () => buttons };
  return { root, ids, buttons, rows: () => rows, document };
}

test('filter and row-detail state survives refresh, empty/error responses, and recovery without stale rows', () => {
  const tuning = api();
  assert.equal(typeof tuning.createView, 'function');
  const h = viewHarness();
  const view = tuning.createView(h.root);
  const data = snapshot([workload({ notes: ['restart_guard'] }), workload({ release: 'quiet', workload: 'quiet', action: 'no-change' })]);
  view.render(data);
  assert.equal(view.preview, data.applyPreflight);
  assert.equal(h.rows().length, 1, 'default shows proposed changes');
  assert.equal(h.buttons[0].attrs['aria-pressed'], 'true');
  h.rows()[0].open = true;
  h.rows()[0].summary.focus();
  view.render(data);
  assert.equal(h.rows()[0].open, true);
  assert.equal(h.document.activeElement, h.rows()[0].summary);
  h.buttons[3].fire('click');
  assert.equal(h.rows().length, 2);
  h.ids.searchInput.value = 'reader'; h.ids.searchInput.fire('input');
  h.ids.noteFilter.value = 'restart_guard'; h.ids.noteFilter.fire('change');
  h.ids.tuningAction.value = 'upsize'; h.ids.tuningAction.fire('change');
  view.render(null);
  assert.equal(view.preview, null);
  assert.equal(h.rows().length, 0);
  assert.equal(h.ids.tuningEmpty.hidden, false);
  assert.match(h.ids.tuningEmpty.textContent, /unavailable/i);
  assert.equal(h.ids.noteFilter.value, 'restart_guard');
  assert.equal(h.ids.searchInput.value, 'reader');
  assert.equal(h.buttons[3].attrs['aria-pressed'], 'true');
  const empty = snapshot([]); empty.applyPreflight.selected = []; empty.applyPreflight.selectedCount = 0;
  view.render(empty);
  assert.equal(h.rows().length, 0);
  view.render(data);
  assert.equal(h.rows().length, 1);
  assert.equal(h.rows()[0].open, true);
  assert.equal(h.ids.tuningAction.value, 'upsize');
  assert.match(h.ids.noteFilter.innerHTML, /restart_guard/);
});

test('an empty view says whether nothing is proposed or nothing matches', () => {
  const tuning = api();
  assert.equal(typeof tuning.createView, 'function');
  const h = viewHarness();
  const data = snapshot(); data.applyPreflight.selected = []; data.applyPreflight.selectedCount = 0;
  tuning.createView(h.root).render(data);
  assert.equal(h.rows().length, 0);
  assert.equal(h.ids.tuningEmpty.hidden, false);
  assert.equal(h.ids.tuningEmpty.textContent, 'Nothing proposed');
  assert.equal(h.ids.tuningCount.textContent, '');
  h.buttons[3].fire('click');
  h.ids.searchInput.value = 'absent'; h.ids.searchInput.fire('input');
  assert.equal(h.ids.tuningEmpty.textContent, 'No matches');
  const two = snapshot([workload(), workload({ workload: 'quiet', release: 'quiet', action: 'no-change' })]);
  const other = viewHarness();
  const view = tuning.createView(other.root);
  other.buttons[3].fire('click');
  view.render(two);
  assert.equal(other.ids.tuningCount.textContent, '', 'the buttons already carry the totals');
  other.ids.searchInput.value = 'quiet'; other.ids.searchInput.fire('input');
  assert.equal(other.ids.tuningCount.textContent, '1 of 2');
});

test('dashboard refresh clears failed tuning even when an unrelated service API fails', async () => {
  const source = fs.readFileSync(__dirname + '/app.js', 'utf8');
  const functionSource = source.slice(source.indexOf('      async function loadDashboard('), source.indexOf('      refreshAllBtn.onclick'));
  const seen = [];
  const context = { activePage: 'tuning', dashboardState: { tuning: snapshot() },
    request: async () => { throw new Error('offline'); }, renderPlanner: value => seen.push(value), setLoadState() {} };
  context.exposureClient = require('./exposure-client.js').createExposureClient({ request: context.request });
  vm.createContext(context);
  vm.runInContext(functionSource, context);
  await context.loadDashboard({ silent: true });
  assert.deepEqual(seen, [null]);
  assert.equal(context.dashboardState.tuning, null);
});

test('the delivered page uses named pressed filters, progressive diagnostics, responsive rows, and versioned mounted assets', () => {
  const read = file => fs.readFileSync(__dirname + '/' + file, 'utf8');
  const html = read('index.html');
  const section = html.slice(html.indexOf('<section id="tuning"'), html.indexOf('<section id="jobs"'));
  assert.match(section, /data-tuning-view="selected"[^>]*aria-pressed="true"/);
  assert.doesNotMatch(section, /role="tablist"|plannerGrid|tuningFocusGrid|<table/);
  assert.match(section, /aria-label="Search tuning workloads"/);
  assert.match(section, /<details[^>]*>[\s\S]*<summary>Policy<\/summary>[\s\S]*id="tuningDiagnostics"/);
  assert.match(section, /api\/tuning\/latest.json/);
  assert.match(section, /api\/tuning\/latest.md/);
  assert.match(section, /api\/tuning\/metrics/);
  assert.ok(html.indexOf('/assets/tuning.js') < html.indexOf('/assets/app.js'));
  assert.match(read('server.js'), /"\/assets\/tuning.js"/);
  assert.match(read('server.js'), /tuning\\.js\|/);
  assert.match(read('kustomization.yaml'), /- tuning.js/);
  assert.match(read('helmrelease.yaml'), /path: \/app-files\s+readOnly: true/);
  assert.match(fs.readFileSync(__dirname + '/../../package.json', 'utf8'), /node --check apps\/exposure-control\/tuning.js/);
  const looks = read('looks.css');
  assert.match(looks, /@container tuning/);
  assert.match(looks, /\.tuning-row:not\(\[open\]\) > \.tuning-row-detail/);
  assert.match(looks, /\.tuning-identity \{ grid-column: 1 \/ -1;/, 'on a phone the name has the first line to itself');
  assert.doesNotMatch(read('styles.css'), /\.tuning-/, 'the look lives in one place');
});
