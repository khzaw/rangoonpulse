const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createRestarts, RestartsError, QUERIES, quantity, cleanLog, describeContainer, POD_DASHBOARD } = require("./restarts.js");

const NOW = Date.parse("2026-12-31T06:00:00Z");
const at = (iso) => Date.parse(iso) / 1000;
const row = (metric, value) => ({ metric, value: [NOW / 1000, String(value)] });
const dns = { namespace: "flux-system", pod: "external-dns-69d9c9d6f4-hjfwm", container: "main" };
const sonarr = { namespace: "default", pod: "sonarr-7c9d8b6f5d-x2x9q", container: "app" };
const gone = { namespace: "default", pod: "bazarr-5d8c7b6a9f-qq2we", container: "app" };

// kube-state-metrics as Prometheus returns it for three containers: one that ran
// out of memory this hour, one that failed yesterday morning, one whose pod is gone.
function prometheus(overrides = {}) {
  const rows = {
    stopped: [row(sonarr, at("2026-12-31T05:40:00Z")), row(dns, at("2026-12-30T12:50:55Z")), row(gone, at("2026-12-31T02:00:00Z"))],
    day: [row(sonarr, 3), row(dns, 1), row(gone, 1)],
    hour: [row(sonarr, 1)],
    total: [row(sonarr, 7), row(dns, 1), row(gone, 2), row({ namespace: "kube-system", pod: "canal-lb6nt", container: "calico-node" }, 2)],
    reason: [row({ ...sonarr, reason: "OOMKilled" }, 1), row({ ...dns, reason: "Error" }, 1), row({ ...gone, reason: "Error" }, 1)],
    exit: [row(sonarr, 137), row(dns, 1), row(gone, 143)],
    ...overrides,
  };
  const queries = [];
  const query = async (expr) => {
    queries.push(expr);
    const name = Object.keys(QUERIES).find((key) => QUERIES[key] === expr);
    if (rows[name] instanceof Error) throw rows[name];
    return rows[name] || [];
  };
  return { query, queries };
}

const sonarrPod = {
  metadata: { name: sonarr.pod, ownerReferences: [{ kind: "ReplicaSet", name: "sonarr-7c9d8b6f5d", controller: true }] },
  spec: { nodeName: "talos-7nf-osf", containers: [{ name: "app", resources: { limits: { memory: "512Mi" }, requests: { memory: "256Mi" } } }] },
  status: { containerStatuses: [{
    name: "app", ready: true, restartCount: 7,
    state: { running: { startedAt: "2026-12-31T05:40:12Z" } },
    lastState: { terminated: { reason: "OOMKilled", exitCode: 137, startedAt: "2026-12-31T01:10:00Z", finishedAt: "2026-12-31T05:40:03Z" } },
  }] },
};
const dnsPod = {
  metadata: { name: dns.pod, ownerReferences: [{ kind: "ReplicaSet", name: "external-dns-69d9c9d6f4", controller: true }] },
  spec: { nodeName: "talos-7nf-osf", containers: [{ name: "main" }] },
  status: { containerStatuses: [{
    name: "main", ready: false, restartCount: 1,
    state: { waiting: { reason: "CrashLoopBackOff", message: "back-off 5m0s restarting failed container" } },
    lastState: { terminated: { reason: "Error", exitCode: 1, startedAt: "2026-12-25T11:47:20Z", finishedAt: "2026-12-30T12:50:55Z", message: "failed to sync: unauthorized\n" } },
  }] },
};

function restartsWith({ rows, pods = { [sonarr.pod]: sonarrPod, [dns.pod]: dnsPod }, logs = {}, clock } = {}) {
  const source = prometheus(rows);
  const kubePaths = [];
  const logPaths = [];
  const service = createRestarts({
    query: source.query,
    kubeGetJson: async (path) => {
      kubePaths.push(path);
      const name = path.split("/").at(-1);
      return pods[name] ?? null;
    },
    kubeRequest: async (path) => {
      logPaths.push(path);
      const name = path.split("/pods/")[1].split("/")[0];
      return logs[name] || { statusCode: 400, body: "previous terminated container not found" };
    },
    grafanaUrl: "https://grafana.example.test/",
    now: clock || (() => NOW),
  });
  return { service, queries: source.queries, kubePaths, logPaths };
}

test("the restart list names each container, newest first, with how its run ended and what it does now", async () => {
  const { service, kubePaths } = restartsWith();
  const snapshot = await service.snapshot();
  assert.equal(snapshot.state, "live");
  assert.equal(snapshot.restarts1h, 1);
  assert.equal(snapshot.restarts24h, 5);
  assert.deepEqual(snapshot.entries.map((entry) => entry.pod), [sonarr.pod, gone.pod, dns.pod]);
  assert.equal(snapshot.more, 0);
  assert.equal(snapshot.grafana, "https://grafana.example.test/d/node-capacity-overview?viewPanel=panel-14&from=now-24h&to=now");

  const [oom, replaced, failing] = snapshot.entries;
  assert.equal(oom.workload, "sonarr");
  assert.equal(oom.node, "talos-7nf-osf");
  assert.equal(oom.reason, "OOMKilled");
  assert.equal(oom.exitCode, 137);
  assert.equal(oom.memoryLimit, 512 * 2 ** 20);
  assert.equal(oom.memoryRequest, 256 * 2 ** 20);
  assert.equal(oom.restarts1h, 1);
  assert.equal(oom.restarts24h, 3);
  assert.equal(oom.restartsTotal, 7);
  // The API's own end of the run is more exact than the scrape that saw it.
  assert.equal(oom.stoppedAt, Date.parse("2026-12-31T05:40:03Z"));
  assert.equal(oom.startedAt, Date.parse("2026-12-31T01:10:00Z"));
  assert.deepEqual(oom.now, { state: "running", since: Date.parse("2026-12-31T05:40:12Z"), ready: true });

  assert.deepEqual(replaced.now, { state: "gone" });
  assert.equal(replaced.reason, "Error");
  assert.equal(replaced.exitCode, 143);
  assert.equal(replaced.restartsTotal, 2);

  assert.equal(failing.message, "failed to sync: unauthorized");
  assert.deepEqual(failing.now, { state: "waiting", reason: "CrashLoopBackOff", detail: "back-off 5m0s restarting failed container" });

  // The pod's own dashboard opens three hours before the run ended and stops at now.
  const link = new URL(oom.grafana);
  assert.equal(link.origin + link.pathname, "https://grafana.example.test/d/" + POD_DASHBOARD);
  assert.equal(link.searchParams.get("var-namespace"), "default");
  assert.equal(link.searchParams.get("var-pod"), sonarr.pod);
  assert.equal(Number(link.searchParams.get("from")), oom.stoppedAt - 3 * 3600_000);
  assert.equal(Number(link.searchParams.get("to")), NOW);
  assert.equal(Number(new URL(failing.grafana).searchParams.get("to")), failing.stoppedAt + 3600_000);

  // Only pods on the list are read, one request each; the canal pod restarted long ago.
  assert.deepEqual(kubePaths.sort(), [gone.pod, dns.pod, sonarr.pod].map((pod) => "/api/v1/namespaces/" + (pod === dns.pod ? "flux-system" : "default") + "/pods/" + pod).sort());
});

test("a stop inside the window counts as a restart even when the counter hides it", async () => {
  const { service } = restartsWith({ rows: { day: [], hour: [] } });
  const snapshot = await service.snapshot();
  assert.deepEqual(snapshot.entries.map((entry) => entry.restarts24h), [1, 1, 1]);
  assert.equal(snapshot.restarts1h, 0);
});

test("without the Kubernetes API the list still stands on Prometheus", async () => {
  const source = prometheus();
  const service = createRestarts({
    query: source.query,
    kubeGetJson: async () => { throw new Error("kubernetes api unavailable"); },
    kubeRequest: async () => { throw new Error("kubernetes api unavailable"); },
    now: () => NOW,
  });
  const snapshot = await service.snapshot();
  assert.equal(snapshot.state, "live");
  assert.equal(snapshot.entries.length, 3);
  assert.equal(snapshot.entries[0].reason, "OOMKilled");
  assert.equal(snapshot.entries[0].now, undefined);
  assert.equal(snapshot.entries[0].grafana, null);
  assert.equal(snapshot.grafana, null);
});

test("a failed Prometheus read says so and still offers Grafana", async () => {
  const { service } = restartsWith({ rows: { day: new Error("prometheus request failed (503)") } });
  const snapshot = await service.snapshot();
  assert.equal(snapshot.state, "unavailable");
  assert.equal(snapshot.detail, "prometheus request failed (503)");
  assert.deepEqual(snapshot.entries, []);
  assert.equal(snapshot.restarts1h, null);
  assert.match(snapshot.grafana, /viewPanel=panel-14/);
});

test("the list is read once for every viewer within its cache time", async () => {
  let clock = NOW;
  const { service, queries } = restartsWith({ clock: () => clock });
  const [first, second] = await Promise.all([service.snapshot(), service.snapshot()]);
  assert.equal(first, second);
  assert.equal(queries.length, Object.keys(QUERIES).length);
  clock += 29_000;
  await service.snapshot();
  assert.equal(queries.length, Object.keys(QUERIES).length);
  clock += 2_000;
  await service.snapshot();
  assert.equal(queries.length, 2 * Object.keys(QUERIES).length);
});

test("a log is read only for a listed container, from its previous run, without colour codes", async () => {
  const body = "\u001b[32mINFO\u001b[0m starting\r\nheap limit reached\u0007\n" + Array.from({ length: 100 }, (_, index) => "line " + index).join("\n") + "\n\n";
  const { service, logPaths } = restartsWith({ logs: { [sonarr.pod]: { statusCode: 200, body } } });

  await assert.rejects(service.log({ ...sonarr, pod: "../secrets" }), (error) => error instanceof RestartsError && error.status === 400);
  await assert.rejects(service.log({ ...sonarr, container: "" }), (error) => error.status === 400);
  await assert.rejects(service.log({ namespace: "kube-system", pod: "canal-lb6nt", container: "calico-node" }), (error) => error.status === 404);
  assert.equal(logPaths.length, 0);

  const log = await service.log(sonarr);
  assert.equal(log.state, "live");
  assert.equal(log.lines.length, 80);
  assert.equal(log.cut, true);
  assert.equal(log.lines.at(-1), "line 99");
  const path = new URL(logPaths[0], "https://kube.test");
  assert.equal(path.pathname, "/api/v1/namespaces/default/pods/" + sonarr.pod + "/log");
  assert.deepEqual(Object.fromEntries(path.searchParams), { container: "app", previous: "true", tailLines: "80", limitBytes: "32768" });

  await service.log(sonarr);
  assert.equal(logPaths.length, 1, "a log is cached with the list");

  assert.deepEqual(cleanLog("\u001b[32mINFO\u001b[0m starting\r\nheap limit reached\u0007\n\tat main\n\n").lines, ["INFO starting", "heap limit reached", "\tat main"]);
  assert.equal(cleanLog("x".repeat(900)).lines[0].length, 500);
});

test("a replaced pod or a run without a kept log reads as gone, not as an error", async () => {
  const { service, logPaths } = restartsWith();
  assert.deepEqual(await service.log(gone), { state: "gone", detail: "The pod has been replaced, and its logs with it." });
  assert.equal(logPaths.length, 0);
  assert.deepEqual(await service.log(dns), { state: "gone", detail: "The run that stopped left no log." });

  const failing = restartsWith({ logs: { [dns.pod]: { statusCode: 500, body: "" } } }).service;
  await assert.rejects(failing.log(dns), (error) => error.status === 502);
});

test("memory quantities and owners read as Kubernetes writes them", () => {
  assert.equal(quantity("256Mi"), 268435456);
  assert.equal(quantity("1G"), 1e9);
  assert.equal(quantity("1.5Gi"), 1610612736);
  assert.equal(quantity("134217728"), 134217728);
  assert.equal(quantity("1e3"), 1000);
  assert.equal(quantity(""), null);
  assert.equal(quantity("lots"), null);

  const staticPod = { metadata: { ownerReferences: [{ kind: "Node", name: "talos-7nf-osf", controller: true }] }, spec: {}, status: {} };
  assert.equal(describeContainer(staticPod, "kube-scheduler").workload, null);
  const daemon = { metadata: { ownerReferences: [{ kind: "DaemonSet", name: "canal", controller: true }] }, spec: {}, status: {} };
  assert.equal(describeContainer(daemon, "calico-node").workload, "canal");
  assert.deepEqual(describeContainer(daemon, "calico-node").now, { state: "unknown" });
});

test("an out-of-memory row carries its memory before the stop, apart from the run that replaced it", async () => {
  const stop = Date.parse("2026-12-31T05:40:03Z") / 1000;
  const calls = [];
  // Two runs as cAdvisor reports them: the one that stopped climbs to its limit,
  // the next starts small after the stop. Prometheus aligns points to the step.
  const queryRange = async (expr, start, end, step) => {
    calls.push({ expr, start, end, step });
    const grid = (from, to, value) => {
      const points = [];
      for (let time = start; time <= end; time += step) if (time >= from && time <= to) points.push([time, String(value(time))]);
      return points;
    };
    return [
      // Its last scrape falls in the two minutes that end after the stop.
      { metric: { id: "/kubepods/pod1/old" }, values: grid(start, stop + 119, (time) => Math.round(200e6 + (time - start) / (stop - start) * 330e6)) },
      { metric: { id: "/kubepods/pod1/new" }, values: grid(stop, end, () => 90e6) },
    ];
  };
  const source = prometheus();
  const service = createRestarts({
    query: source.query, queryRange,
    kubeGetJson: async (path) => path.endsWith(sonarr.pod) ? sonarrPod : null,
    kubeRequest: async () => ({ statusCode: 404 }),
    now: () => NOW,
  });
  const [oom, ...rest] = (await service.snapshot()).entries;
  assert.equal(calls.length, 1, "only out-of-memory rows read memory");
  assert.ok(rest.every((entry) => entry.memory === undefined));
  assert.equal(calls[0].expr, 'max by(id)(max_over_time(container_memory_working_set_bytes{job="kubelet",metrics_path="/metrics/cadvisor",namespace="default",pod="' + sonarr.pod + '",container="app"}[120s]))');
  assert.equal(calls[0].step, 120);
  assert.equal(calls[0].start % 120, 0);
  assert.ok(calls[0].start <= stop - 3 * 3600 && calls[0].start > stop - 3 * 3600 - 120);
  assert.equal(calls[0].end, stop + 600, "the window ends ten minutes after the stop");

  const { memory } = oom;
  assert.equal(memory.step, 120_000);
  assert.equal(memory.from, calls[0].start * 1000);
  assert.equal(memory.values.length, memory.after.length);
  const stopIndex = Math.ceil((stop - calls[0].start) / 120);
  assert.equal(memory.values.findLastIndex((value) => value !== null), stopIndex);
  assert.equal(memory.after.findIndex((value) => value !== null), stopIndex);
  // The peak is the stopped run's, not the next run's start in the same two minutes.
  assert.equal(memory.peak, Math.max(...memory.values.filter((value) => value !== null)));
  assert.ok(memory.peak > 500e6);
  assert.ok(memory.peakAt <= (stop + 120) * 1000);
});

test("a failed or empty memory read leaves the row without memory", async () => {
  for (const queryRange of [async () => { throw new Error("prometheus request failed (503)"); }, async () => []]) {
    const source = prometheus();
    const service = createRestarts({ query: source.query, queryRange, kubeGetJson: async () => null, kubeRequest: async () => ({ statusCode: 404 }), now: () => NOW });
    const snapshot = await service.snapshot();
    assert.equal(snapshot.state, "live");
    assert.equal(snapshot.entries[0].reason, "OOMKilled");
    assert.equal(snapshot.entries[0].memory, undefined);
  }
});

test("memory around a stop that has just happened ends at now", async () => {
  const stoppedAt = NOW - 60_000;
  let window;
  const memory = await require("./restarts.js").memoryAround({ ...sonarr, stoppedAt }, NOW, async (expr, start, end, step) => {
    window = { start, end, step };
    return [{ metric: { id: "a" }, values: [[start, "1"], [Math.floor(stoppedAt / 1000 / step) * step, "5"]] }];
  });
  assert.equal(window.end, NOW / 1000);
  assert.equal(memory.peak, 5);
  assert.equal(memory.after, undefined, "no next run, no second line");
});
