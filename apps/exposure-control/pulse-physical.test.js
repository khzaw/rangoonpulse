const assert = require("node:assert/strict");
const { test } = require("node:test");

const Pulse = require("./pulse");
const hour = 3600;
const day = 24 * hour;

function history(count, value = 40, step = hour, start = 0) {
  return { values: Array.from({ length: count }, (_, index) => [start + index * step, typeof value === "function" ? value(index) : value]) };
}

function node(overrides = {}) {
  return {
    name: "talos-primary", arch: "amd64", roles: ["control-plane", "worker"],
    ready: 1, cpu: 0.25, mem: 0.5, watts: 40, reqCpu: 0.75, reqMem: 0.9,
    pods: 51, kernel: "6.18.36", lowVoltage: 0,
    ...overrides,
  };
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${actual} to be approximately ${expected}`);
}

test("a machine tells an actual zero from a missing reading", () => {
  const html = Pulse.machine(node({ cpu: 0, mem: null, watts: 0, pods: 0 }));
  assert.match(html, /data-state="ready"/);
  assert.match(html, /<dt>CPU<\/dt><dd>0\u00a0%<\/dd>/);
  assert.match(html, /<dt>Memory<\/dt><dd>—<\/dd>/);
  assert.match(html, /<span>Control plane<\/span><span>0 pods<\/span><span>0\u00a0W<\/span>/);
  assert.doesNotMatch(html, /role="status"/);
});

test("requests above capacity keep their figure while the scale stops at its end", () => {
  const html = Pulse.machine(node({ reqCpu: 1.25, reqMem: 0, cpu: 1.2 }));
  assert.match(html, /<dd>120\u00a0%<\/dd>/);
  assert.match(html, /125\u00a0% requested/);
  assert.match(html, /style="--used:100%;--asked:100%"/);
  assert.match(html, /--asked:0%">0\u00a0% requested/);
  assert.doesNotMatch(html, /--(?:used|asked):1[2-9]\d/);
});

test("a machine that is down or unread shows no live figures", () => {
  for (const ready of [0, false, null, undefined]) {
    const html = Pulse.machine(node({ ready }));
    assert.match(html, /data-state="trouble"/);
    assert.equal((html.match(/<dd>—<\/dd>/g) || []).length, 2);
    assert.doesNotMatch(html, /requested|pods|\u00a0W/);
    assert.match(html, ready === 0 || ready === false ? /<strong role="status">Not ready/ : /<strong role="status">No reading/);
  }
});

test("low voltage is reported only by a Raspberry Pi that has it now", () => {
  for (const lowVoltage of [1, true]) assert.match(Pulse.machine(node({ arch: "arm64", roles: [], lowVoltage })), /Raspberry Pi.*<strong role="status">Low voltage/);
  for (const model of [node({ lowVoltage: 1 }), node({ arch: "arm64", lowVoltage: 0 }), node({ arch: "arm64", lowVoltage: null })]) {
    assert.doesNotMatch(Pulse.machine(model), /Low voltage/);
  }
});

test("machine names and versions are escaped", () => {
  const html = Pulse.machine(node({ name: 'node"><script>x</script>', kernel: '" onmouseover="x' }));
  assert.doesNotMatch(html, /<script>| onmouseover="/);
  assert.match(html, /node&quot;&gt;&lt;script&gt;x&lt;\/script&gt;/);
});

test("power uses separate timestamp-weighted daily and weekly windows", () => {
  const result = Pulse.power(history(169, (index) => index), 0.5);
  assert.equal(result.nowWatts, 168);
  assert.equal(result.mean24h, 156);
  assert.equal(result.mean7d, 84);
  close(result.kwh24h, 3.744);
  close(result.sgdPerDay, 1.872);
  close(result.sgd30d, 30.24);
  assert.equal(result.coverage24h.state, "complete");
  assert.equal(result.coverage7d.state, "complete");
  assert.equal(result.coverage7d.hours, 168);
});

test("irregular sample intervals are integrated by elapsed time rather than sample count", () => {
  const result = Pulse.power({ values: [[0, 0], [hour, 100], [2.5 * hour, 100], [4 * hour, 0]] }, 0.3);
  close(result.mean24h, 68.75);
  close(result.observedKwh24h, 0.275);
  assert.equal(result.coverage24h.hours, 4);
  assert.equal(result.coverage24h.state, "partial");
  assert.equal(result.kwh24h, null);
  assert.equal(result.sgdPerDay, null);
  assert.equal(result.sgd30d, null);
});

test("window integration interpolates readings at the exact 24 hour cutoff", () => {
  const result = Pulse.power(history(18, (index) => index * 1.5, 1.5 * hour), 1);
  close(result.mean24h, 13.5);
  close(result.kwh24h, 0.324);
  assert.equal(result.coverage24h.hours, 24);
});

test("range query rounding by less than one step still permits an estimated month", () => {
  const result = Pulse.power(history(297, 40, 2040), 0.3);
  assert.equal(result.coverage7d.state, "complete");
  assert.ok(result.coverage7d.ratio > 0.98 && result.coverage7d.ratio < 1);
  close(result.sgd30d, 8.64);
  close(result.kwh24h, 0.96);
});

test("explicit null samples and omitted intervals break coverage rather than bridging outages", () => {
  const explicit = history(169);
  explicit.values[160][1] = null;
  const missing = history(169);
  missing.values.splice(154, 8);
  for (const input of [explicit, missing]) {
    const result = Pulse.power(input, 0.3);
    assert.equal(result.coverage24h.state, "partial");
    assert.equal(result.coverage7d.state, "partial");
    assert.equal(result.kwh24h, null);
    assert.equal(result.sgdPerDay, null);
    assert.equal(result.sgd30d, null);
    assert.ok(result.observedKwh24h > 0);
  }
});

test("new or singleton histories report observed coverage without inventing a daily total", () => {
  for (const input of [history(1), history(2)]) {
    const result = Pulse.power(input, 0.3);
    assert.equal(result.nowWatts, 40);
    assert.equal(result.kwh24h, null);
    assert.equal(result.sgdPerDay, null);
    assert.equal(result.sgd30d, null);
  }
  const empty = Pulse.power(undefined, null);
  assert.equal(empty.nowWatts, null);
  assert.equal(empty.coverage24h.state, "unavailable");
  assert.equal(empty.observedKwh24h, null);
});

test("power preserves zero energy and zero tariff but never substitutes an unavailable tariff", () => {
  const zero = Pulse.power(history(169, 0), 0);
  assert.equal(zero.nowWatts, 0);
  assert.equal(zero.kwh24h, 0);
  assert.equal(zero.sgdPerDay, 0);
  assert.equal(zero.sgd30d, 0);
  for (const tariff of [null, undefined, NaN, Infinity, -0.3, "0.3"]) {
    const result = Pulse.power(history(169), tariff);
    close(result.kwh24h, 0.96);
    assert.equal(result.tariff, null);
    assert.equal(result.sgdPerDay, null);
    assert.equal(result.sgd30d, null);
  }
});

test("power sorts timestamps without mutating source data and retains invalid readings as gaps", () => {
  const input = { values: [[2 * hour, 0], [0, 40], [hour, NaN], [NaN, 80]] };
  const copy = structuredClone(input);
  const result = Pulse.power(input, 0.3);
  assert.deepEqual(input, copy);
  assert.equal(result.nowWatts, 0);
  assert.equal(result.coverage24h.state, "unavailable");
  assert.equal(result.mean24h, null);
});
