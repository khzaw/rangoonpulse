const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(require.resolve('./app.js'), 'utf8');
const page = source.slice(source.indexOf('      const secretPath ='), source.indexOf('      async function refreshServicesOnly('));
const PEM = '-----BEGIN-----\r\n  abc\n-----END-----\n';

function classes() {
  const names = new Set();
  return { add: (name) => names.add(name), remove: (name) => names.delete(name), contains: (name) => names.has(name), toggle: (name, on) => (on ? names.add(name) : names.delete(name)) };
}

function setup(more = {}) {
  const messages = [];
  const errors = [];
  const timers = [];
  const plain = () => ({ textContent: '', value: '', disabled: false, classList: classes() });
  const context = vm.createContext({
    dashboardState: { selectedSecret: null, secrets: { configured: true, items: [], namespaces: ['default'] } },
    mutationInFlight: 0,
    window: { setTimeout: (fn) => timers.push(fn), Looks: { cipher: (_seed, length) => '#'.repeat(length) } },
    document: {},
    navigator: { clipboard: { writeText: async () => {} } },
    getComputedStyle: () => ({ fontSize: '15px' }),
    fx: { decrypt: async () => true, fieldError: (field, message) => errors.push([field, message]) },
    escapeHtml: (value) => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;'),
    setSecretsMsg: (...args) => messages.push(args),
    setBtnLoading(button, on) { button.disabled = on; },
    confirm: () => assert.fail('nothing here should reach the prompt'),
    request: () => assert.fail('nothing here should be written'),
    secretsListEl: { lines: [], groups: [], querySelectorAll(selector) { return selector === '.cf-line' ? this.lines : this.groups; } },
    secretKeyRowsEl: { children: [] }, secretPanelEl: plain(), secretsSummaryEl: plain(), secretsSearchInputEl: plain(),
    secretSaveBtn: plain(), secretsRefreshBtn: plain(), newSecretNameEl: plain(), newSecretNamespaceEl: plain(),
    ...more,
  });
  const state = vm.runInContext(page + 'secretRowState', context);

  function row(key, typed) {
    const reveal = { textContent: 'Show', label: 'Show ' + key, getAttribute() { return this.label; }, setAttribute(_name, value) { this.label = value; } };
    const copy = { textContent: 'Copy', disabled: false, classList: classes(), closest: () => node };
    const parts = { '.secret-key-name': { value: key || '' }, '.secret-reveal-btn': reveal, '.secret-copy-btn': copy };
    const cover = { textContent: '', parentElement: { clientWidth: 270 } };
    const field = { value: '', hidden: true };
    const node = {
      isConnected: true, dataset: { value: 'hidden' }, classList: classes(), name: parts['.secret-key-name'], reveal, copy, cover, field,
      querySelector: (selector) => (selector === '.cf-value' ? { children: [cover, field] } : parts[selector]),
    };
    state.set(node, { key, typed });
    context.secretKeyRowsEl.children.push(node);
    return node;
  }
  function open(stringData, rest) {
    const keys = Object.keys(stringData);
    context.dashboardState.selectedSecret = { namespace: 'default', name: 'demo', type: 'Opaque', keys, stringData, ready: Promise.resolve(), ...rest };
    return keys.map((key) => row(key));
  }
  return { context, messages, errors, timers, row, open };
}

test('a row starts without its value, and every action says which key it is for', () => {
  const { context } = setup();
  const html = context.secretRowHtml('A"<q');
  for (const action of ['Copy', 'Show', 'Remove', 'Value of']) assert.ok(html.includes('aria-label="' + action + ' A&quot;&lt;q"'), action);
  assert.match(html, /<span class="cf-cover" aria-hidden="true">#+<\/span><textarea class="secret-key-value"[^>]* hidden[^>]*><\/textarea>/);
  assert.doesNotMatch(html, /<q/);
});

test('a value is in the page only while it is shown', async () => {
  const { context, open } = setup();
  const [row] = open({ CERT: PEM });
  await context.showSecretValue(row, true);
  assert.equal(row.field.value, PEM);
  assert.equal(row.field.hidden, false);
  assert.equal(row.reveal.label, 'Hide CERT');
  await context.showSecretValue(row, false);
  assert.equal(row.field.value, '');
  assert.equal(row.field.hidden, true);
  assert.match(row.cover.textContent, /^#+$/);
  assert.equal(row.reveal.label, 'Show CERT');
});

test('a value that could not be read is not shown', async () => {
  const { context, open } = setup();
  const [row] = open({ TOKEN: '' }, { ready: Promise.reject(new Error('unavailable')) });
  await context.showSecretValue(row, true);
  assert.equal(row.dataset.value, 'hidden');
  assert.equal(row.reveal.label, 'Show TOKEN');
});

test('a key that cannot be committed is marked before the prompt, without repeating what was typed', async () => {
  const wrong = [
    [['bad key', 'hunter2'], /^Use only letters/],
    [['TOKEN', 'hunter2'], /^Used twice/],
    [['', 'hunter2'], /^Name this value/],
  ];
  for (const [[name, value], message] of wrong) {
    const { context, errors, open, row } = setup();
    open({ TOKEN: 'kept' });
    const added = row(null, value);
    added.name.value = name;
    await context.commitSecret();
    assert.equal(errors.length, 1);
    assert.equal(errors[0][0], added.name);
    assert.match(errors[0][1], message);
    assert.doesNotMatch(errors[0][1], /bad key|hunter2/);
  }
});

test('a commit sends exactly what was loaded or typed, and nothing that was removed', async () => {
  const sent = [];
  const { context, messages, open, row } = setup({ confirm: () => true, request: async (...args) => { sent.push(args); throw new Error('Git is away'); } });
  const [cert, token, gone] = open({ CERT: PEM, TOKEN: 'old', GONE: 'x' });
  context.syncSecret();
  assert.equal(context.secretSaveBtn.disabled, true, 'there is nothing to commit yet');
  vm.runInContext('secretRowState', context).get(token).typed = ' new\n';
  gone.classList.add('is-removing');
  row(null, '');
  context.syncSecret();
  assert.equal(context.secretSaveBtn.disabled, false);
  assert.deepEqual([cert, token].map((entry) => entry.classList.contains('is-changed')), [false, true]);
  await context.commitSecret();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [['/api/secrets/default/demo', 'PUT', { type: 'Opaque', stringData: { CERT: PEM, TOKEN: ' new\n' } }]]);
  assert.deepEqual(messages.at(-1), ['Git is away', true]);
  assert.equal(context.secretSaveBtn.disabled, false, 'a failed commit can be tried again');
  assert.equal(context.dashboardState.selectedSecret.name, 'demo');
});

test('a new secret needs a valid name that is not taken', async () => {
  for (const [name, message] of [['', 'Enter a name.'], ['Bad_Name', 'Use only lowercase letters, numbers and hyphens.'], ['taken', 'Already exists.']]) {
    const { context, errors, open } = setup();
    open({}, { draft: true, name: '', namespace: '' });
    context.secretsListEl.lines = [{ dataset: { secretNamespace: 'default', secretName: 'taken' } }];
    context.newSecretNamespaceEl.value = 'default';
    context.newSecretNameEl.value = name;
    await context.commitSecret();
    assert.deepEqual(errors, [[context.newSecretNameEl, message]]);
  }
});

test('Find needs every word, counts what is left and writes the matching keys into their line', () => {
  const { context } = setup();
  const items = [
    { namespace: 'default', name: 'books-secret', keys: ['DB_PASSWORD', 'OIDC_CLIENT'] },
    { namespace: 'default', name: 'films-secret', keys: ['API_TOKEN'] },
    { namespace: 'network', name: 'tunnel', keys: ['TOKEN'] },
  ];
  const lines = items.map((item) => {
    const keys = { textContent: '' };
    return { dataset: { secretNamespace: item.namespace, secretName: item.name }, hidden: false, classList: classes(), getAttribute: () => 'false', querySelector: () => keys, keys };
  });
  context.secretsListEl.lines = lines;
  Object.assign(context.dashboardState.secrets, { items });
  const find = (text) => {
    context.secretsSearchInputEl.value = text;
    context.findSecrets();
    return [context.secretsSummaryEl.textContent, ...lines.filter((line) => !line.hidden).map((line) => line.keys.textContent.trim())];
  };
  assert.deepEqual(find(''), ['3 secrets', 'DB_PASSWORD OIDC_CLIENT', 'API_TOKEN', 'TOKEN']);
  assert.deepEqual(find('token'), ['2 of 3', 'API_TOKEN', 'TOKEN']);
  assert.deepEqual(find('Default PASS'), ['1 of 3', 'DB_PASSWORD']);
  assert.deepEqual(find('network films'), ['0 of 3']);
});

test('copy takes the exact value without showing it, then resets', async () => {
  let copied;
  const { context, open, timers } = setup({ navigator: { clipboard: { writeText: async (value) => { copied = value; } } } });
  const [row] = open({ CERT: PEM });
  await context.copySecretValue(row.copy);
  assert.equal(copied, PEM);
  assert.equal(row.dataset.value, 'hidden');
  assert.equal(row.field.value, '');
  assert.equal(row.copy.textContent, 'Copied');
  assert.equal(context.secretsSummaryEl.textContent, 'Copied');
  assert.equal(row.copy.disabled, true);
  timers[0]();
  assert.equal(row.copy.textContent, 'Copy');
  assert.equal(row.copy.disabled, false);
  assert.equal(row.copy.classList.contains('is-copied'), false);
});

test('a blocked or missing clipboard offers a way round without repeating the value or the error', async () => {
  for (const clipboard of [{ writeText: async () => { throw new Error('sensitive error'); } }, undefined]) {
    const { context, messages, open } = setup({ navigator: { clipboard } });
    const [row] = open({ TOKEN: 'hunter2' });
    await context.copySecretValue(row.copy);
    assert.equal(row.copy.disabled, false);
    assert.equal(row.copy.textContent, 'Copy');
    assert.equal(messages[0][1], true);
    assert.match(messages[0][0], /Allow clipboard access/i);
    assert.doesNotMatch(messages[0][0], /sensitive error|hunter2/);
  }
});
