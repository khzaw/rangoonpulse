const assert = require("node:assert/strict");
const { test } = require("node:test");

const Pulse = require("./pulse");

function series(values, labels = {}) {
  return { labels, values: values.map((value, index) => [index * 300, value]) };
}

test("metric values preserve zero and gaps without coercing missing or invalid data", () => {
  const input = series([0, null, 0.5, NaN, Infinity, -Infinity, "0", undefined, false]);

  assert.deepEqual(Pulse.values(input), [0, null, 0.5, null, null, null, null, null, null]);
  assert.equal(input.values[6][1], "0");
  assert.deepEqual(Pulse.values(undefined), []);
  assert.deepEqual(Pulse.values({}), []);
});

test("the shared cursor lines up missing samples, zeros and late starts by time", () => {
  const aligned = Pulse.alignSeries([
    { values: [[900, 4], [0, 0], [600, NaN]] },
    { values: [[300, 1], [600, 2], [900, null]] },
    undefined,
  ]);
  assert.deepEqual(aligned.times, [0, 300, 600, 900]);
  assert.deepEqual(aligned.histories, [[0, null, null, 4], [null, 1, 2, null], [null, null, null, null]]);
  assert.deepEqual(Pulse.alignSeries([undefined]), { times: [], histories: [[]] });
});

test("last returns the latest finite observation while distinguishing an observed zero from no data", () => {
  assert.equal(Pulse.last(series([0.5, 0, null, NaN])), 0);
  assert.equal(Pulse.last(series([null, NaN, Infinity])), null);
  assert.equal(Pulse.last(series([])), null);
  assert.equal(Pulse.last(undefined), null);
});

test("byLabel preserves each labeled series for node and PVC joins", () => {
  const primary = series([0], { node: "talos-primary", namespace: "default" });
  const utility = series([0.25], { node: "talos-utility", namespace: "monitoring" });
  const mapped = Pulse.byLabel({ series: [primary, utility] }, "node");

  assert.ok(mapped instanceof Map);
  assert.equal(mapped.get("talos-primary"), primary);
  assert.equal(mapped.get("talos-utility"), utility);
  assert.equal(mapped.get("missing"), undefined);
  assert.equal(Pulse.byLabel(undefined, "node").size, 0);
});

test("formatters retain real zero values and use nonbreaking unit spacing", () => {
  assert.equal(Pulse.fmt.pct(0), "0\u00a0%");
  assert.equal(Pulse.fmt.pct(0.125), "12.5\u00a0%");
  assert.equal(Pulse.fmt.watts(0), "0\u00a0W");
  assert.equal(Pulse.fmt.watts(42.25), "42.3\u00a0W");
  assert.equal(Pulse.fmt.sgd(0), "S$\u00a00.00");
  assert.equal(Pulse.fmt.sgd(12.5), "S$\u00a012.50");
  assert.equal(Pulse.fmt.bytes(0), "0\u00a0B");
  assert.equal(Pulse.fmt.bytes(1023), "1,023\u00a0B");
  assert.equal(Pulse.fmt.bytes(1024), "1\u00a0Ki");
  assert.equal(Pulse.fmt.bytes(1.5 * 1024 ** 2), "1.5\u00a0Mi");
  assert.equal(Pulse.fmt.bytes(1024 ** 3), "1\u00a0Gi");
  assert.equal(Pulse.fmt.bytes(2 * 1024 ** 4), "2\u00a0Ti");
  assert.equal(Pulse.fmt.cores(0), "0m");
  assert.equal(Pulse.fmt.cores(0.1734), "173m");
  assert.equal(Pulse.fmt.cores(0.9996), "1\u00a0cores");
  assert.equal(Pulse.fmt.cores(1.314), "1.31\u00a0cores");
});

test("formatters render unavailable data as unavailable rather than a fabricated zero", () => {
  for (const format of Object.values(Pulse.fmt)) {
    for (const value of [null, undefined, NaN, Infinity, -Infinity, "0"]) {
      assert.equal(format(value), "—");
    }
  }
});

test("a moment is described by the closest reading that is near enough to speak for it", () => {
  const input = { values: [[0, 1], [300, null], [600, 0], [4000, 9]] };
  assert.equal(Pulse.near(input, 320), 0);
  assert.equal(Pulse.near(input, 100), 1);
  assert.equal(Pulse.near(input, 2000), null);
  assert.equal(Pulse.near(undefined, 0), null);
});

test("names drop what the machine added and keep what a person would say", () => {
  const nodes = ["talos-7nf-osf"];
  for (const [given, said] of [
    ["kube-prometheus-stack-grafana", "grafana"],
    ["prometheus-kube-prometheus-stack-prometheus", "prometheus"],
    ["kube-apiserver-talos-7nf-osf", "kube-apiserver"],
    ["jellyfin", "jellyfin"],
  ]) assert.equal(Pulse.workloadName(given, nodes), said);
  for (const [given, said] of [
    ["comicarr-7d9f8b6c5d-x2v9k", "comicarr"], ["calico-node-8xk2p", "calico-node"], ["media-postgres-0", "media-postgres"],
    ["kube-apiserver-talos-7nf-osf", "kube-apiserver"],
  ]) assert.equal(Pulse.podName(given, nodes), said);
  assert.equal(Pulse.claimName("media"), "media");
  assert.equal(Pulse.claimName("prometheus-kube-prometheus-stack-prometheus-db-prometheus-kube-prometheus-stack-prometheus-0"), "prometheus");
});

const cpu = (workload, values) => ({ labels: { namespace: "default", workload }, values });

test("a day of CPU reads busiest first, each line rising from its own quietest moment", () => {
  const { times, rows } = Pulse.workloads({ state: "live", step: 1200, series: [
    cpu("quiet", [[0, .01], [1200, .01], [2400, .03]]),
    cpu("busy", [[0, 1], [1200, 3], [2400, 2]]),
    cpu("idle", [[0, 0], [1200, 0], [2400, 0]]),
    cpu("late", [[2400, .5]]),
  ] });
  assert.deepEqual(times, [0, 1200, 2400]);
  assert.deepEqual(rows.map((row) => row.name), ["busy", "late", "quiet"]);
  const [busy, late, quiet] = rows.map((row) => row.points);
  assert.deepEqual(busy.map(([x, level]) => [x, Math.round(level * 1000)]), [[0, 0], [.5, 1000], [1, 500]]);
  assert.deepEqual(busy.map(([, , cores, time]) => [cores, time]), [[1, 0], [3, 1200], [2, 2400]], "figures stay exact");
  assert.ok(quiet[2][1] > .02 && quiet[2][1] < .5, "a small swing is lifted into view without rivalling the largest");
  assert.deepEqual(late.map(([, level, cores]) => [level, cores]), [[0, null], [0, null], [0, .5]], "a workload that was not running lies flat");
});

test("a moment without any sample breaks every line, and a failed query draws none", () => {
  const { rows: [row] } = Pulse.workloads({ state: "live", step: 1200, series: [cpu("app", [[0, 1], [1200, 2], [6000, 1], [7200, 3]])] });
  assert.deepEqual(row.points.map((point) => point[1] === null), [false, false, true, false, false]);
  assert.deepEqual(Pulse.workloads({ state: "degraded", series: [cpu("app", [[0, 1]])] }).rows, []);
  assert.deepEqual(Pulse.workloads(undefined).rows, []);
});

test("the busiest rows stand in the middle", () => {
  const order = Pulse.centred([1, 2, 3, 4, 5]);
  assert.deepEqual(order, [5, 3, 1, 2, 4]);
  assert.deepEqual(Pulse.centred([]), []);
});

test("a week of power is one line for each Singapore day, joined at midnight", () => {
  const start = Date.parse("2026-12-20T14:00:00Z") / 1000;
  const values = Array.from({ length: 7 }, (_, index) => [start + index * 3600, 40 + index * 10]);
  const [sunday, monday] = Pulse.days({ values });
  assert.deepEqual([sunday.name, sunday.key, monday.name, monday.key], ["Sun", "2026-12-20", "Mon", "2026-12-21"]);
  assert.deepEqual(sunday.points.at(-1).slice(0, 1).concat(sunday.points.at(-1)[3]), [1, null], "the shared midnight point is not a reading");
  assert.equal(monday.points[0][0], 0);
  assert.equal(sunday.points.at(-1)[1], monday.points[0][1]);
  const readings = [...sunday.points, ...monday.points].filter((point) => point[3] !== null);
  assert.deepEqual(readings.map((point) => [point[3], point[2]]), values);

  const gap = Pulse.days({ values: [...values.slice(3), [start + 9 * 3600, 50], [start + 10 * 3600, 60], [start + 11 * 3600, 60]] });
  assert.ok(gap[0].points.some((point) => point[1] === null), "an outage breaks the line");
  assert.deepEqual(Pulse.days(undefined), []);
  assert.equal(Pulse.days({ values: Array.from({ length: 240 }, (_, index) => [start + index * 3600, index % 5]) }).length, 7);
});

test("hours are named every six, with midnight given its weekday", () => {
  const noon = Date.parse("2026-12-21T12:00:00Z") / 1000;
  const ticks = Pulse.hourTicks(noon, noon + 86400);
  assert.deepEqual(ticks.map((tick) => tick.label), ["Tue", "06:00", "12:00", "18:00"]);
  assert.equal(ticks[0].x, 4 / 24);
  assert.deepEqual(Pulse.hourTicks(undefined, undefined), []);
});

const hill = (key, levels) => ({ key, name: key, points: levels.map((level, index) => [index / (levels.length - 1), level, level, index * 100]) });

test("ridge lines stay inside their drawing, and each hides what stands behind it", () => {
  const view = Pulse.ridge([hill("back", [0, 1, 0]), hill("front", [0, .2, 0])], { width: 300, height: 100 });
  assert.equal(view.lines[1].base, 98);
  assert.ok(view.lines.every((line) => line.spots.every(([x, y]) => x >= 0 && x <= 300 && y >= 0 && y <= 100)));
  assert.ok(view.svg.indexOf('class="ridge-mask"') < view.svg.indexOf('class="ridge-line"'));
  assert.equal((view.svg.match(/class="ridge-line"/g) || []).length, 2);
  assert.deepEqual(view.peak, { line: 0, column: 1 });
  assert.doesNotMatch(view.svg, /NaN|undefined|Infinity/);
});

test("a break in a line is a gap in the drawing and cannot be read", () => {
  const row = hill("app", [0, 1, .5, .5]);
  row.points.splice(2, 0, [.5, null, null, null]);
  const { svg, step } = Pulse.ridge([row], { width: 100, height: 100 });
  assert.equal((svg.match(/class="ridge-line" d="([^"]+)"/)[1].match(/M/g) || []).length, 2);
  assert.deepEqual(step({ line: 0, column: 1 }, { column: 1 }), { line: 0, column: 3 });
  assert.deepEqual(step({ line: 0, column: 1 }, { column: Infinity }), { line: 0, column: 4 });
});

test("the pointer reads the visible line closest to it", () => {
  const view = Pulse.ridge([hill("back", [0, 0, 0]), hill("front", [0, 0, 0])], { width: 200, height: 100 });
  const [back, front] = view.lines.map((line) => line.base / 100);
  assert.deepEqual(view.at(.5, back + .01), { line: 0, column: 1 });
  assert.deepEqual(view.at(.98, front - .01), { line: 1, column: 2 });
  assert.deepEqual(view.step({ line: 0, column: 2 }, { line: 5 }), { line: 1, column: 2 });
  assert.equal(Pulse.ridge([hill("flat", [null, null])], { width: 10, height: 10 }).at(.5, .5), null);
});

test("upright lines are named where names fit, and redden only above their request", () => {
  const items = [
    { name: "over<b>", level: 1, mark: .6 }, { name: "under", level: .8, mark: .9 }, { name: "close", level: .78 },
    { name: "beyond", level: .5, mark: 3 }, { name: "small", level: .01, tone: "restarted" }, { name: "silent", level: null },
  ];
  const view = Pulse.spectrum(items);
  assert.equal((view.svg.match(/class="spectrum-line"/g) || []).length, 5);
  assert.equal((view.svg.match(/class="spectrum-none"/g) || []).length, 1);
  assert.equal((view.svg.match(/class="spectrum-over"/g) || []).length, 1);
  assert.equal((view.svg.match(/class="spectrum-mark"/g) || []).length, 2, "a request above the scale has no mark");
  assert.equal((view.svg.match(/class="spectrum-note"/g) || []).length, 1);
  assert.deepEqual([...view.svg.matchAll(/<span[^>]*>([^<]+)<\/span>/g)].map((match) => match[1]), ["over&lt;b&gt;", "under", "beyond"]);
  assert.deepEqual(view.at(.99), { line: 0, column: 5 });
  assert.deepEqual(view.step({ line: 0, column: 5 }, { column: 1 }), { line: 0, column: 5 });
  assert.equal(Pulse.spectrum([]).peak, null);
  assert.equal(Pulse.spectrum([]).at(.5), null);
});

test("months of cost are counted in lines of one round sum and say what is missing", () => {
  const month = (month, costSgd, more = {}) => ({ month, costSgd, final: true, coveragePercent: 100, collectedUntil: "2026-12-20T16:10:00.000Z", ...more });
  const now = Date.parse("2026-12-22T12:00:00Z");
  const html = Pulse.months({ state: "recorded", months: [month("2026-10", 2.5273, { coveragePercent: 28.7 }), month("2026-11", 15.898), month("2026-12", 10.7015, { final: false, coveragePercent: 99.3 })] }, now);
  assert.deepEqual([...html.matchAll(/--lines:(\d+)/g)].map((match) => Number(match[1])), [5, 32, 21]);
  assert.match(html, /Each line is S\$\u00a00\.50/);
  assert.match(html, /Oct<br>29% recorded/);
  assert.match(html, /<span>Nov<\/span>/);
  assert.match(html, /<span>Dec so far<\/span>/);
  assert.match(Pulse.months({ months: [month("2026-11", 15.9)] }, now + 10 * 86400000), /data-overdue>Last collected 21 Dec/);
  assert.match(Pulse.months({ state: "unavailable", months: [month("2026-11", 1)] }), /unavailable/);
  assert.match(Pulse.months({ months: [month("2026-13", 1), month("2026-11", -1), month("<b>", 1)] }), /No months/);
});

test("fetch requests named metrics and range with a bounded abort signal", async (t) => {
  const payload = {
    at: "2026-09-15T10:00:00.000Z",
    metrics: {
      node_cpu: { state: "live", series: [series([0])] },
      cluster_watts: { state: "live", series: [series([0])] },
      pvc_util_7d: { state: "degraded", series: [] },
    },
  };
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input, options) => {
    calls.push({ url: new URL(input, "https://controlpanel.example"), options });
    return { ok: true, json: async () => payload };
  });

  assert.equal(await Pulse.fetch(["node_cpu", "cluster_watts"]), payload);
  assert.equal(calls[0].url.pathname, "/api/metrics");
  assert.equal(calls[0].url.searchParams.get("names"), "node_cpu,cluster_watts");
  assert.equal(calls[0].url.searchParams.get("range"), "24h");
  assert.ok(calls[0].options.signal instanceof AbortSignal);
  assert.equal(calls[0].options.signal.aborted, false);

  await Pulse.fetch(["pvc_util_7d"], "7d");
  assert.equal(calls[1].url.searchParams.get("range"), "7d");
});

test("fetch rejects failed HTTP responses and preserves network failures", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => ({ ok: false, status: 503 }));
  await assert.rejects(Pulse.fetch(["cluster_watts"]), /Metrics unavailable \(503\)/);

  const networkError = new Error("network unavailable");
  fetch.mock.mockImplementation(async () => { throw networkError; });
  await assert.rejects(Pulse.fetch(["cluster_watts"]), (error) => error === networkError);
});

test("fetch rejects malformed snapshots instead of displaying false live status", async (t) => {
  const at = "2026-09-15T10:00:00.000Z";
  const metrics = { cluster_watts: { state: "live", series: [] } };
  const fetch = t.mock.method(globalThis, "fetch");

  for (const payload of [null, {}, { metrics }, { at: "invalid", metrics }, { at }, { at, metrics: {} }, { at, metrics: { cluster_watts: {} } }]) {
    fetch.mock.mockImplementation(async () => ({ ok: true, json: async () => payload }));
    await assert.rejects(Pulse.fetch(["cluster_watts"]), /Invalid metrics response/);
  }
});

test("a restart reads as how the run ended, how long it ran and what the container does now", () => {
  const hour = 3600_000;
  const at = Date.parse("2026-12-31T06:00:00Z");
  assert.deepEqual(Pulse.stopped({ reason: "OOMKilled", exitCode: 137, memoryLimit: 512 * 2 ** 20, startedAt: at - 5 * hour, stoppedAt: at }),
    { why: "Out of memory", detail: "limit 512\u00a0Mi · ran 5\u00a0h", tone: "high" });
  assert.deepEqual(Pulse.stopped({ reason: "Error", exitCode: 137 }), { why: "Killed", detail: "exit 137", tone: "" });
  assert.deepEqual(Pulse.stopped({ reason: "Error", exitCode: 143 }), { why: "Stopped", detail: "exit 143", tone: "" });
  assert.deepEqual(Pulse.stopped({ reason: "Error", exitCode: 1, startedAt: at - 3 * 24 * hour, stoppedAt: at }), { why: "Failed", detail: "exit 1 · ran 3\u00a0d", tone: "" });
  assert.deepEqual(Pulse.stopped({ reason: "Completed", exitCode: 0 }), { why: "Exited cleanly", detail: "exit 0", tone: "" });
  assert.deepEqual(Pulse.stopped({ reason: "ContainerCannotRun", exitCode: 128 }), { why: "Container cannot run", detail: "exit 128", tone: "" });
  assert.deepEqual(Pulse.stopped({}), { why: "Stopped", detail: "", tone: "" });

  assert.deepEqual(Pulse.standing({ state: "running", since: at - 40 * 60_000, ready: true }, at), { text: "Running", detail: "up 40\u00a0min", tone: "" });
  assert.deepEqual(Pulse.standing({ state: "running", since: at - 30_000, ready: false }, at), { text: "Not ready", detail: "up under a minute", tone: "high" });
  assert.deepEqual(Pulse.standing({ state: "waiting", reason: "CrashLoopBackOff" }, at), { text: "Crash loop", detail: "waiting to retry", tone: "high" });
  assert.deepEqual(Pulse.standing({ state: "waiting", reason: "ImagePullBackOff" }, at), { text: "Image pull back off", detail: "", tone: "high" });
  assert.deepEqual(Pulse.standing({ state: "gone" }, at), { text: "Replaced", detail: "pod is gone", tone: "" });
  assert.deepEqual(Pulse.standing(undefined, at), { text: "—", detail: "", tone: "" });
  assert.equal(Pulse.span(-1), "");
  assert.equal(Pulse.span(47 * hour), "47\u00a0h");
});

test("memory before an out-of-memory stop is drawn against its limit, with the peak and the stop marked", () => {
  const mi = 2 ** 20;
  const memory = { from: 0, step: 120_000, values: [200 * mi, 300 * mi, null, 500 * mi, 509 * mi, null], after: [null, null, null, null, 90 * mi, 92 * mi], peak: 509 * mi, peakAt: 480_000 };
  const svg = Pulse.memoryTrace(memory, { limit: 512 * mi, stoppedAt: 470_000, time: (ms) => "t" + ms / 1000 });
  assert.match(Pulse.stopped({ reason: "OOMKilled", memoryLimit: 512 * mi, memory }).detail, /^peaked 509\u00a0Mi of 512\u00a0Mi$/);
  assert.match(svg, /aria-label="Memory over the three hours before it stopped: peaked 509\u00a0Mi of a 512\u00a0Mi limit"/);
  // A gap breaks the line; the next run is its own quieter line.
  assert.match(svg, /<path class="trace-line" d="M0 [\d.]+L20 [\d.]+M60 [\d.]+L80 [\d.]+"\/>/);
  assert.match(svg, /<path class="trace-after" d="M80 [\d.]+L100 [\d.]+"\/>/);
  assert.match(svg, /class="trace-limit" style="bottom:92.6%"/);
  assert.match(svg, /class="trace-stop" style="left:78.3%"/);
  assert.match(svg, /class="trace-time is-stop" style="left:78.3%">t470</);
  assert.match(svg, /class="trace-peak" style="left:80%;bottom:92.1%">509\u00a0Mi</);
  assert.equal(Pulse.memoryTrace({ from: 0, step: 1, values: [1], peak: 1 }), "");
  assert.equal(Pulse.memoryTrace(undefined), "");
});
