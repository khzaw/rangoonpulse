const assert = require("node:assert/strict");
const { test } = require("node:test");
const Pulse = require("./pulse");

function series(namespace, pod, value, labels = {}) {
  return { labels: { namespace, pod, ...labels }, values: [[123, value]] };
}
const metric = (...rows) => ({ state: "live", series: rows });

test("pod inventory excludes orphan telemetry and unassigned pods", () => {
  const rows = Pulse.joinPods({
    pod_info: metric(series("default", "live", 1, { node: "primary" }), series("default", "pending", 1, { node: "" })),
    pod_mem_usage: metric(series("default", "live", 100), series("default", "retired", 200)),
    pod_mem_request: metric(series("default", "live", 200)),
    pod_restarts_24h: metric(series("default", "live", 0)),
    pod_phase: metric(series("default", "live", 1, { phase: "Running" })),
  });
  assert.deepEqual(rows, [{ key: "default|live", name: "live", namespace: "default", node: "primary", request: 200, usage: 100, ratio: 0.5, restarts: 0, phase: "Running" }]);
  assert.deepEqual(Pulse.joinPods({ pod_mem_usage: metric(series("default", "retired", 200)) }), []);
});

test("pod joins use namespace and never add duplicate exporter observations", () => {
  const rows = Pulse.joinPods({
    pod_info: metric(series("one", "app", 1, { node: "primary" }), series("two", "app", 1, { node: "utility" }), series("one", "app", 1, { node: "primary" })),
    pod_mem_request: metric(series("one", "app", 100), series("one", "app", 100), series("two", "app", 200)),
    pod_mem_usage: metric(series("one", "app", 25), series("one", "app", 25), series("two", "app", 50)),
    pod_restarts_24h: metric(series("one", "app", 1), series("one", "app", 1)),
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].request, 100);
  assert.equal(rows[0].usage, 25);
  assert.equal(rows[0].restarts, 1);
  assert.equal(rows[1].request, 200);
  assert.equal(rows[1].usage, 50);
});

test("pod joins preserve real zero and missing usage, request, restart and phase data", () => {
  const rows = Pulse.joinPods({
    pod_info: metric(series("default", "zero", 1, { node: "primary" }), series("default", "unknown", 1, { node: "primary" })),
    pod_mem_request: metric(series("default", "zero", 0)),
    pod_mem_usage: metric(series("default", "zero", 0)),
    pod_restarts_24h: metric(series("default", "zero", 0)),
    pod_phase: metric(series("default", "unknown", 0, { phase: "Running" })),
  });
  assert.equal(rows[0].request, 0);
  assert.equal(rows[0].usage, 0);
  assert.equal(rows[0].restarts, 0);
  assert.equal(rows[0].ratio, null);
  assert.equal(rows[1].request, null);
  assert.equal(rows[1].usage, null);
  assert.equal(rows[1].ratio, null);
  assert.equal(rows[1].restarts, null);
  assert.equal(rows[1].phase, "unknown");
});

test("degraded pod metrics and invalid negative observations never appear live", () => {
  const [row] = Pulse.joinPods({
    pod_info: metric(series("default", "app", 1, { node: "primary" })),
    pod_mem_request: metric(series("default", "app", -1)),
    pod_mem_usage: { state: "degraded", series: [series("default", "app", 80)] },
    pod_restarts_24h: metric(series("default", "app", NaN)),
    pod_phase: { state: "degraded", series: [series("default", "app", 1, { phase: "Running" })] },
  });
  assert.equal(row.request, null);
  assert.equal(row.usage, null);
  assert.equal(row.restarts, null);
  assert.equal(row.phase, "unknown");
});
