const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const appSource = readFileSync(require.resolve('./app.js'), 'utf8');
function functionsBetween(start, end) {
  return appSource.slice(appSource.indexOf(start), appSource.indexOf(end));
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
  return { promise, resolve, reject };
}

function fakeClock() {
  let now = 0;
  let sequence = 0;
  const timers = new Map();
  return {
    setTimeout(fn, delay) { const id = ++sequence; timers.set(id, { fn, at: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    advance(delay) {
      const target = now + delay;
      while (true) {
        const next = [...timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        now = next[1].at;
        timers.delete(next[0]);
        next[1].fn();
      }
      now = target;
    },
    get pending() { return timers.size; },
    now: () => now,
  };
}

function node(dataset = {}) {
  const classes = new Set();
  return {
    dataset, textContent: '', hidden: true, disabled: false,
    classList: {
      toggle(name, on) { if (on) classes.add(name); else classes.delete(name); },
      contains(name) { return classes.has(name); },
    },
    style: { removeProperty() {} },
  };
}

function harness(fetch) {
  const clock = fakeClock();
  const document = { body: node(), activeElement: null };
  document.activeElement = document.body;
  let cards = [];
  let html = '';
  const list = {
    get innerHTML() { return html; },
    set innerHTML(value) {
      html = value;
      cards = [...value.matchAll(/<article[^>]+data-site-id="([^"]+)"/g)].map((match) => {
        const card = node({ siteId: match[1] });
        card.button = node({ siteDeployRun: match[1] });
        card.button.firstElementChild = node();
        card.button.focus = () => { document.activeElement = card.button; };
        card.progress = node();
        card.querySelector = (selector) => selector === '.deploy-progress' ? card.progress : card.button;
        return card;
      });
    },
    querySelectorAll() { return cards; },
    querySelector(selector) {
      const siteId = selector.match(/data-site-deploy-run="([^"]+)"/)?.[1];
      const button = cards.find((card) => card.dataset.siteId === siteId)?.button;
      return button && (!selector.includes(':not(:disabled)') || !button.disabled) ? button : null;
    },
  };
  const sign = node();
  const context = {
    window: clock, document, fetch, URL,
    Date: class extends Date { static now() { return clock.now(); } },
    CSS: { escape: (value) => value },
    activePage: 'deploy',
    activitySequence: 0,
    requestActivities: new Map(),
    siteDeployOperations: new Map(),
    controlActivityEl: node(), controlActivityLabelEl: node(),
    siteDeployAllBtn: { ...node(), lastElementChild: node() }, siteDeployRefreshBtn: node(), siteDeployMsgEl: node(),
    siteDeploySummaryEl: node(), siteDeployListEl: list,
    siteDeploySignEl: Object.assign(sign, { style: { setProperty() {} }, querySelectorAll: () => sign.cells || [] }),
    paintLinks(region, markup) { region.innerHTML = markup; },
    dashboardState: {},
    fmtTime: (value) => value || 'n/a', fmtDateTime: (value) => value || 'n/a', fmtAgo: (value) => 'age:' + value.toISOString(),
    setBtnLoading(button, on) { button.disabled = on; },
    setSiteDeployMsg(message, error) { context.siteDeployMsgEl.textContent = message; context.siteDeployMsgEl.error = Boolean(error); },
  };
  vm.createContext(context);
  vm.runInContext([
    functionsBetween('      function describeRequestActivity(', '      function escapeHtml('),
    functionsBetween('      function escapeHtml(', '      function setBtnLoading('),
    functionsBetween('      function conditionLabel(', '      async function saveJobConfig('),
  ].join('\n'), context);
  return { context, clock, cards: () => cards };
}

const ok = (data = {}) => ({ ok: true, json: async () => data });
const targets = { items: [{ id: 'blog', title: 'Blog', ready: true }, { id: 'docs', title: 'Docs', ready: true }] };

test('a row says nothing when its image is current and names the next build when one waits', () => {
  const { context } = harness();
  const currentTag = '1797431314-ca1b84f370a070a0bd1f5435da8d8b4e386ed215';
  const latestTag = '1797497086-7f5fc23b248910c3cd00adee612c64b7ae1a268e';
  const item = { ...targets.items[0], currentTag, latestTag: currentTag };
  context.renderSiteDeployments({ items: [item] });
  const current = context.siteDeployListEl.innerHTML;
  assert.match(current, /ca1b84f/);
  assert.ok(current.includes(currentTag), 'the full tag stays in the tooltip');
  assert.ok(current.includes('age:2026-12-16T14:28:34.000Z'), 'the tag prefix is the build time');
  assert.doesNotMatch(current, /Matches|policy|deploy-next|is-waiting/i);
  assert.doesNotMatch(context.siteDeploySummaryEl.innerHTML, /waiting|error/);
  context.renderSiteDeployments({ items: [{ ...item, latestTag }, targets.items[1]] });
  assert.match(context.siteDeployListEl.innerHTML, /is-waiting.*deploy-next.*7f5fc23/s);
  assert.equal(context.siteDeployListEl.innerHTML.match(/is-waiting/g).length, 1, 'a site without tags is not waiting');
  assert.match(context.siteDeploySummaryEl.innerHTML, /^<span>2 ready<\/span>.*1 waiting/);
  context.renderSiteDeployments({ items: [{ ...item, latestTag: null }] });
  assert.doesNotMatch(context.siteDeployListEl.innerHTML, /is-waiting/, 'an unreadable policy is not an update');
});

test('the sign names each site by the part of its address that tells it apart, and links there', () => {
  const { context } = harness();
  const name = (url) => context.siteName({ id: 'x', title: 'Fallback', url });
  assert.equal(name('https://calendar.example.dev'), 'calendar');
  assert.equal(name('https://example.dev'), 'example.dev');
  assert.equal(name('https://lab.example.dev/docs/'), 'docs');
  assert.equal(name(''), 'Fallback', 'a site without an address shows its name');
  context.renderSiteDeployments({ items: [{ ...targets.items[0], url: 'https://example.dev/x/' }, targets.items[1], { id: 'evil', title: '<img src=x>', ready: true }] });
  const sign = context.siteDeploySignEl.innerHTML;
  assert.match(sign, /<a class="sign-cell" data-sign-site="blog" href="https:\/\/example\.dev\/x\/" target="_blank" rel="noreferrer" title="example\.dev\/x"><b>x<\/b><\/a>/);
  assert.equal(sign.match(/<a /g).length, 1);
  assert.doesNotMatch(sign, /<img/);
  const cards = context.siteDeployListEl.innerHTML;
  assert.doesNotMatch(cards, /<a |<img/, 'the sign is the only link to a site');
  assert.match(cards, /<h3 class="deploy-site">example\.dev\/<wbr>x<span class="sr-only"> ready<\/span><\/h3>/);
});

test('the sign keeps blank cells, puts the newest build in coral and turns a failing site off', () => {
  const { context } = harness();
  const site = (id, epoch, more) => ({ id, title: id, ready: true, currentTag: epoch ? epoch + '-ca1b84f370a070a0bd1f5435da8d8b4e386ed215' : '', ...more });
  const cells = (items) => context.signMarkup(items).split('class="sign-cell').slice(1);
  assert.equal(cells([]).length, 14, 'an empty sign is lit and blank while it loads');
  const eight = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id, index) => site(id, 1797000000 + index));
  assert.equal(cells(eight).length, 14);
  assert.equal(cells(eight).filter((cell) => cell.includes('data-sign-site')).length, 8);
  assert.equal(cells(eight.concat(eight)).length, 28, 'more sites add another panel');
  assert.deepEqual(cells([site('old', 1797000000), site('new', 1797000009)]).map((cell) => cell.startsWith(' is-new')), [false, false, false, true]);
  assert.equal(cells([site('undated')]).some((cell) => cell.startsWith(' is-new')), false, 'an undated build is never called the newest');
  const down = context.signMarkup([site('docs', 1797000000, { ready: false, helmReleaseReady: { status: 'False', reason: 'UpgradeFailed' } })]);
  assert.match(down, /sign-cell is-out.*<b>docs<\/b><span class="sr-only"> not ready<\/span>/, 'the state is written, not only shown');
  assert.doesNotMatch(down, /is-new/);
});

test('a ready card says nothing about its state; anything else is written out', () => {
  const { context } = harness();
  const failing = { id: 'docs', title: 'Docs', ready: false, kustomizationReady: { status: 'True' }, helmReleaseReady: { status: 'False', reason: 'UpgradeFailed' } };
  context.renderSiteDeployments({ items: [targets.items[0]] });
  assert.doesNotMatch(context.siteDeployListEl.innerHTML, /<p class="deploy-note">/);
  context.renderSiteDeployments({ items: [failing] });
  assert.match(context.siteDeployListEl.innerHTML, /not ready.*<p class="deploy-note">Helm UpgradeFailed</s);
  assert.doesNotMatch(context.siteDeployListEl.innerHTML, /Flux ready/);
  assert.match(context.siteDeploySummaryEl.innerHTML, /^<span>0\/1 ready</);
  context.renderSiteDeployments({ items: [{ ...targets.items[0], errors: ['policy <missing>'] }] });
  assert.match(context.siteDeployListEl.innerHTML, /<p class="deploy-note">policy &lt;missing&gt;</);
  assert.match(context.siteDeploySummaryEl.innerHTML, /1 error</);
});

test('quick requests never show as busy and clear their delayed callbacks', async () => {
  const pending = deferred();
  const { context, clock } = harness(() => pending.promise);
  const response = context.request('/api/services', 'GET');
  clock.advance(1999);
  assert.equal(context.controlActivityEl.hidden, true);
  pending.resolve(ok());
  await response;
  clock.advance(5000);
  assert.equal(context.controlActivityEl.hidden, true);
  assert.equal(context.requestActivities.size, 0);
  assert.equal(clock.pending, 0);
});

test('each request waits two seconds, mutations take priority, and errors end the wait', async () => {
  const reads = [deferred(), deferred()];
  const mutation = deferred();
  const { context, clock } = harness((path) => path.endsWith('/run') ? mutation.promise : reads.shift().promise);
  const firstRead = reads[0];
  const secondRead = reads[1];
  const background = context.request('/api/services', 'GET');
  clock.advance(2000);
  assert.equal(context.controlActivityEl.hidden, false);
  assert.equal(context.controlActivityLabelEl.textContent, 'Syncing control plane');

  const deployment = context.request('/api/site-deployments/blog/run', 'POST', {});
  assert.equal(context.controlActivityEl.hidden, true, 'a young mutation suppresses background activity until its own delay');
  clock.advance(2000);
  assert.equal(context.controlActivityLabelEl.textContent, 'Reconciling deployment');
  const moreBackground = context.request('/api/image-updates', 'GET');
  clock.advance(2000);
  assert.equal(context.controlActivityLabelEl.textContent, 'Reconciling deployment');
  mutation.reject(new Error('network failed'));
  await assert.rejects(deployment, /network failed/);
  assert.equal(context.controlActivityLabelEl.textContent, 'Loading update report');
  firstRead.resolve(ok());
  secondRead.resolve(ok());
  await Promise.all([background, moreBackground]);
  assert.equal(context.controlActivityEl.hidden, true);
  assert.equal(clock.pending, 0);
});

test('a selected deployment keeps its delayed beam and disabled control across refreshed cards', () => {
  const { context, clock, cards } = harness();
  context.renderSiteDeployments(targets);
  const operation = context.beginSiteDeployment('blog');
  assert.ok(operation);
  assert.equal(context.beginSiteDeployment('blog'), null);
  assert.equal(context.beginSiteDeployment('*'), null);
  assert.equal(cards()[0].button.disabled, true);
  assert.equal(cards()[1].button.disabled, false);
  clock.advance(2999);
  assert.equal(cards()[0].classList.contains('is-beaming'), false);
  const oldCard = cards()[0];
  context.renderSiteDeployments(targets);
  assert.notEqual(cards()[0], oldCard);
  assert.equal(cards()[0].button.disabled, true);
  clock.advance(1);
  assert.equal(cards()[0].classList.contains('is-beaming'), true);
  assert.equal(cards()[1].classList.contains('is-beaming'), false);
  context.finishSiteDeployment(operation, false, 'Requested');
  assert.equal(cards()[0].classList.contains('is-beaming'), false);
  assert.equal(cards()[0].classList.contains('is-deploying'), false);
  assert.equal(cards()[0].button.disabled, false);
  assert.equal(cards()[0].progress.textContent, 'Requested');
  assert.equal(context.siteDeployAllBtn.disabled, false);
});

test('deploy all uses one beam, blocks conflicting operations, and clears on failure', () => {
  const { context, clock, cards } = harness();
  context.renderSiteDeployments(targets);
  const operation = context.beginSiteDeployment('*');
  assert.equal(context.beginSiteDeployment('blog'), null);
  assert.equal(context.beginSiteDeployment('*'), null);
  assert.equal(cards().every((card) => card.button.disabled), true);
  clock.advance(3000);
  assert.equal(context.siteDeployMsgEl.classList.contains('is-beaming'), true);
  assert.equal(cards().some((card) => card.classList.contains('is-beaming')), false);
  context.finishSiteDeployment(operation, true, 'request failed');
  assert.equal(context.siteDeployMsgEl.classList.contains('is-beaming'), false);
  assert.equal(context.siteDeployAllBtn.disabled, false);
  assert.equal(cards().every((card) => !card.button.disabled), true);
  assert.equal(clock.pending, 0);
});

test('request completion stops deployment animation before the inventory refresh completes', async () => {
  const post = deferred();
  const get = deferred();
  const { context, clock, cards } = harness((path, options) => options.method === 'POST' ? post.promise : get.promise);
  context.renderSiteDeployments(targets);
  const deployment = context.runSiteDeployment('blog', cards()[0].button);
  clock.advance(3000);
  assert.equal(cards()[0].classList.contains('is-beaming'), true);
  post.resolve(ok({ steps: [{ handled: true }, { handled: false }] }));
  // Flush the POST's fetch and JSON continuations, leaving inventory fetch unresolved.
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(cards()[0].classList.contains('is-deploying'), false);
  assert.equal(cards()[0].progress.textContent, 'Requested · 1/2 controllers');
  assert.equal(context.siteDeployMsgEl.textContent, '', 'one site reports in its own row only');
  get.resolve(ok(targets));
  await deployment;
  assert.equal(cards()[0].progress.textContent, 'Requested · 1/2 controllers');
  assert.equal(cards()[0].button.disabled, false);
  clock.advance(5000);
  assert.equal(clock.pending, 0);
});

const waitingForFlux = {
  ...targets.items[0], ready: false, currentTag: 'ca1b84f', latestTag: '0cdb8e5',
  kustomizationReady: { status: 'False', reason: 'DependencyNotReady' },
  helmReleaseReady: { status: 'True' },
};
const upgraded = {
  ...waitingForFlux, ready: true, currentTag: waitingForFlux.latestTag,
  kustomizationReady: { status: 'True' },
};
const tick = async (clock) => {
  clock.advance(10000);
  await new Promise((resolve) => setImmediate(resolve));
};

test('one request follows the dependency retry and Helm rollout to the selected build', async () => {
  const reads = [
    waitingForFlux,
    { ...waitingForFlux, ready: true, kustomizationReady: { status: 'True' } },
    { ...upgraded, ready: false, helmReleaseReady: { status: 'Unknown', reason: 'Progressing' } },
    upgraded,
  ];
  let posts = 0;
  const { context, clock, cards } = harness((path, options) => {
    if (options.method === 'POST') {
      posts++;
      return ok({ deployment: waitingForFlux, steps: [{ handled: true }] });
    }
    return ok({ items: [reads.shift(), targets.items[1]] });
  });
  context.renderSiteDeployments(targets);
  await context.runSiteDeployment('blog', cards()[0].button);
  assert.doesNotMatch(context.siteDeployListEl.innerHTML, /DependencyNotReady/);
  assert.match(cards()[0].progress.textContent, /Waiting for Flux/);
  assert.equal(cards()[0].button.disabled, true);
  assert.equal(cards()[1].button.disabled, false);
  assert.equal(context.siteDeployAllBtn.disabled, true);
  await tick(clock);
  assert.equal(cards()[0].button.disabled, true, 'the old tag can still be ready');
  await tick(clock);
  assert.match(cards()[0].progress.textContent, /Rolling out/);
  await tick(clock);
  assert.equal(cards()[0].progress.textContent, 'Ready');
  assert.equal(cards()[0].button.disabled, false);
  assert.doesNotMatch(context.siteDeployListEl.innerHTML, /ca1b84f/);
  assert.equal(posts, 1);
  assert.equal(clock.pending, 0);
});

test('deploy all follows pending sites together and stops on a real Helm error', async () => {
  const items = [waitingForFlux, { ...waitingForFlux, id: 'docs' }];
  let reads = 0;
  const { context, clock, cards } = harness((path, options) => {
    if (options.method === 'POST') return ok({ items, results: [] });
    reads++;
    return ok({ items: reads === 1 ? items : [
      { ...upgraded, ready: false, helmReleaseReady: { status: 'False', reason: 'UpgradeFailed' } },
      { ...upgraded, id: 'docs' },
    ] });
  });
  context.renderSiteDeployments(targets);
  await context.runAllSiteDeployments(context.siteDeployAllBtn);
  assert.ok(cards().every((card) => card.button.disabled));
  await tick(clock);
  assert.equal(reads, 2);
  assert.match(context.siteDeployListEl.innerHTML, /Helm UpgradeFailed/);
  assert.notEqual(cards()[0].progress.textContent, 'Ready');
  assert.equal(cards()[1].progress.textContent, 'Ready');
  assert.equal(context.siteDeployAllBtn.disabled, false);
  assert.equal(clock.pending, 0);
});

test('waiting has a limit and a manual refresh can still confirm the rollout', async () => {
  let item = waitingForFlux;
  const { context, clock, cards } = harness((path, options) => options.method === 'POST'
    ? ok({ deployment: item }) : ok({ items: [item] }));
  context.renderSiteDeployments(targets);
  await context.runSiteDeployment('blog', cards()[0].button);
  clock.advance(300000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(clock.pending, 0);
  assert.equal(cards()[0].button.disabled, false);
  assert.match(cards()[0].progress.textContent, /Refresh/);
  item = upgraded;
  await context.loadSiteDeployments({ force: true });
  assert.doesNotMatch(cards()[0].progress.textContent, /Refresh/);
});

test('opening during a retry follows Flux only while visible and ignores stale snapshots', async () => {
  const old = deferred();
  let reads = 0;
  const { context, clock, cards } = harness(() => ++reads === 1 ? old.promise : ok({ items: [upgraded] }));
  context.renderSiteDeployments({ items: [waitingForFlux] });
  assert.match(cards()[0].progress.textContent, /Waiting for Flux/);
  context.document.hidden = true;
  await tick(clock);
  assert.equal(reads, 0);
  context.document.hidden = false;
  const previous = context.loadSiteDeployments();
  await context.loadSiteDeployments({ force: true });
  old.resolve(ok({ items: [waitingForFlux] }));
  await previous;
  assert.equal(cards()[0].button.disabled, false);
  assert.equal(cards()[0].progress.textContent, '');
  assert.equal(clock.pending, 0);
});

test('a failed status read releases the button without calling the deploy a failure', async () => {
  const { context, clock, cards } = harness((path, options) => options.method === 'POST'
    ? ok({ deployment: waitingForFlux }) : Promise.reject(new Error('offline')));
  context.renderSiteDeployments(targets);
  await context.runSiteDeployment('blog', cards()[0].button);
  assert.equal(cards()[0].button.disabled, false);
  assert.match(cards()[0].progress.textContent, /Status unavailable/);
  assert.equal(clock.pending, 0);
});

test('failed deploy requests stop delayed animation and permit retry', async () => {
  const post = deferred();
  const { context, clock, cards } = harness(() => post.promise);
  context.renderSiteDeployments(targets);
  const deployment = context.runSiteDeployment('blog', cards()[0].button);
  post.reject(new Error('Flux unavailable'));
  await deployment;
  clock.advance(5000);
  assert.equal(cards()[0].progress.textContent, 'Failed · Flux unavailable');
  assert.equal(cards()[0].progress.classList.contains('is-error'), true);
  assert.equal(cards()[0].button.disabled, false);
  assert.equal(context.siteDeployAllBtn.disabled, false);
  assert.equal(context.controlActivityEl.hidden, true);
  assert.equal(clock.pending, 0);
  assert.ok(context.beginSiteDeployment('blog'));
});

test('promoted tags split into build time and short commit; other tags print as they are', () => {
  const { context } = harness();
  const build = context.imageBuild('1790411919-5eed42690a443133a9fada7375b9a3c8a85194c4');
  assert.equal(build.id, '5eed426');
  assert.equal(build.builtAt.getTime(), 1790411919000);
  assert.deepEqual({ ...context.imageBuild('v1.2.3') }, { id: 'v1.2.3', builtAt: null });
  assert.deepEqual({ ...context.imageBuild(null) }, { id: 'n/a', builtAt: null });
  assert.equal(context.acknowledgment([{ handled: true }, { handled: true }]), 'Requested');
});

for (const outcome of ['success', 'failure']) {
  test('an earlier refresh ' + outcome + ' cannot overwrite a pending deploy-all message', async () => {
    const get = deferred();
    const post = deferred();
    const { context, clock, cards } = harness((path, options) => options.method === 'POST' ? post.promise : get.promise);
    context.renderSiteDeployments(targets);
    const refresh = context.loadSiteDeployments({ force: true });
    const deployment = context.runAllSiteDeployments(context.siteDeployAllBtn);
    const pendingMessage = context.siteDeployMsgEl.textContent;
    clock.advance(3000);
    if (outcome === 'success') get.resolve(ok(targets));
    else get.reject(new Error('snapshot unavailable'));
    await refresh;
    assert.equal(context.siteDeployMsgEl.textContent, pendingMessage);
    assert.equal(context.siteDeployMsgEl.error, false);
    assert.equal(context.siteDeployMsgEl.classList.contains('is-beaming'), true);
    assert.equal(cards().every((card) => card.button.disabled), true);
    assert.equal(context.siteDeployRefreshBtn.disabled, false);
    if (outcome === 'failure') assert.equal(context.siteDeploySummaryEl.textContent, 'Unavailable');
    post.reject(new Error('deployment stopped'));
    await deployment;
    clock.advance(5000);
    assert.equal(context.siteDeployMsgEl.classList.contains('is-beaming'), false);
    assert.equal(clock.pending, 0);
  });
}

test('concurrent targets share one beam, handing it back when the newest request finishes', () => {
  const { context, clock, cards } = harness();
  context.renderSiteDeployments(targets);
  const first = context.beginSiteDeployment('blog');
  clock.advance(3000);
  const second = context.beginSiteDeployment('docs');
  assert.equal(cards().filter((card) => card.classList.contains('is-beaming')).length, 1);
  clock.advance(3000);
  assert.equal(cards()[0].classList.contains('is-beaming'), false);
  assert.equal(cards()[1].classList.contains('is-beaming'), true);
  assert.equal(cards().every((card) => card.progress.textContent === 'Reconciling…'), true);
  context.finishSiteDeployment(second, false);
  assert.equal(cards()[0].classList.contains('is-beaming'), true);
  assert.equal(cards()[1].classList.contains('is-beaming'), false);
  context.finishSiteDeployment(first, false);
  assert.equal(cards().some((card) => card.classList.contains('is-beaming')), false);
  assert.equal(clock.pending, 0);
});

test('a retried target becomes the newest beam candidate', () => {
  const { context, clock, cards } = harness();
  context.renderSiteDeployments(targets);
  const first = context.beginSiteDeployment('blog');
  const second = context.beginSiteDeployment('docs');
  clock.advance(3000);
  context.finishSiteDeployment(first, true);
  const retry = context.beginSiteDeployment('blog');
  clock.advance(3000);
  assert.equal(cards()[0].classList.contains('is-beaming'), true);
  assert.equal(cards()[1].classList.contains('is-beaming'), false);
  context.finishSiteDeployment(retry, false);
  assert.equal(cards()[1].classList.contains('is-beaming'), true);
  context.finishSiteDeployment(second, false);
  assert.equal(clock.pending, 0);
});
