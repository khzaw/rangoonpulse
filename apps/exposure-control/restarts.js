// What restarted in the last day, how each run ended and what it is doing now.
// kube-state-metrics names the containers and counts their restarts, so the list
// agrees with the Overview figure. The Kubernetes API adds what Prometheus does
// not keep: the run's end, its message, the pod's present state and the log of
// the run that stopped. Only containers on the current list can have a log read.
const WINDOW_SECONDS = 24 * 3600;
const MAX_ENTRIES = 40;
const MAX_PODS = 20;
const LOG_LINES = 80;
const LOG_BYTES = 32 * 1024;
const LOG_LINE_CHARS = 500;
const MESSAGE_CHARS = 400;
// Memory before an out-of-memory stop: three hours up to it and ten minutes
// after, each point the most used in its two minutes, so a peak between
// scrapes is not lost.
const MEMORY_BEFORE_MS = 3 * 3600_000;
const MEMORY_AFTER_MS = 10 * 60_000;
const MEMORY_STEP_S = 120;
const MAX_TRACES = 6;
// kube-prometheus-stack's "Kubernetes / Compute Resources / Pod": memory against
// its limit and CPU throttling, the two usual reasons for a restart.
const POD_DASHBOARD = "6581e46e4e5c7ba40a07646395ef7b23";
// The Workloads dashboard's table of every container that restarted.
const WORKLOADS_DASHBOARD = "node-capacity-overview";
const RESTARTS_PANEL = 14;

const NAME = /^[a-z0-9](?:[-a-z0-9.]{0,251}[a-z0-9])?$/;
const by = "by(namespace,pod,container)";
const restartsIn = (range) => "round(sum " + by + "(increase(kube_pod_container_status_restarts_total[" + range + "]))) > 0";
const QUERIES = Object.freeze({
  stopped: "max " + by + "(kube_pod_container_status_last_terminated_timestamp) > time() - " + WINDOW_SECONDS,
  day: restartsIn("24h"),
  hour: restartsIn("1h"),
  total: "max " + by + "(kube_pod_container_status_restarts_total) > 0",
  reason: "max by(namespace,pod,container,reason)(kube_pod_container_status_last_terminated_reason) == 1",
  exit: "max " + by + "(kube_pod_container_status_last_terminated_exitcode)",
});

class RestartsError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const keyOf = ({ namespace, pod, container }) => namespace + "/" + pod + "/" + container;
const validName = (value) => typeof value === "string" && value.length <= 253 && NAME.test(value);
const validTarget = (target) => Boolean(target) && validName(target.namespace) && validName(target.pod) && validName(target.container);
const sampleValue = (row) => {
  const value = Number(row?.value?.[1]);
  return Number.isFinite(value) ? value : null;
};
const isoMs = (value) => {
  const ms = Date.parse(value || "");
  return Number.isFinite(ms) ? ms : null;
};
const text = (value, limit) => {
  const clean = String(value || "").replace(/\s+/g, " ").trim();
  return clean.length > limit ? clean.slice(0, limit - 1) + "…" : clean;
};

// Memory quantities as Kubernetes writes them: 256Mi, 1G, 1e9, 134217728.
const UNITS = { Ki: 2 ** 10, Mi: 2 ** 20, Gi: 2 ** 30, Ti: 2 ** 40, Pi: 2 ** 50, Ei: 2 ** 60, k: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18, m: 1e-3, "": 1 };
function quantity(value) {
  const match = /^([+]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(Ki|Mi|Gi|Ti|Pi|Ei|k|M|G|T|P|E|m)?$/.exec(String(value ?? "").trim());
  if (!match) return null;
  const bytes = Number(match[1]) * UNITS[match[2] || ""];
  return Number.isFinite(bytes) ? Math.round(bytes) : null;
}

// A ReplicaSet is named after its Deployment plus a template hash. A static pod
// is owned by its node, which is no name for the workload.
function workloadOf(pod) {
  const owner = (pod.metadata?.ownerReferences || []).find((ref) => ref.controller) || pod.metadata?.ownerReferences?.[0];
  if (!owner?.name || owner.kind === "Node") return null;
  return owner.kind === "ReplicaSet" ? owner.name.replace(/-[a-z0-9]{6,10}$/, "") : owner.name;
}

function presentState(status) {
  if (!status) return { state: "unknown" };
  const { running, waiting, terminated } = status.state || {};
  if (running) return { state: "running", since: isoMs(running.startedAt), ready: Boolean(status.ready) };
  if (waiting) return { state: "waiting", reason: text(waiting.reason, 80) || null, detail: text(waiting.message, MESSAGE_CHARS) || null };
  if (terminated) return { state: "terminated", reason: text(terminated.reason, 80) || null };
  return { state: "unknown" };
}

// What the Kubernetes API knows of one container that Prometheus listed.
function describeContainer(pod, container) {
  const status = (pod.status?.containerStatuses || []).find((item) => item.name === container);
  const spec = (pod.spec?.containers || []).find((item) => item.name === container);
  const last = status?.lastState?.terminated || null;
  return {
    workload: workloadOf(pod),
    node: pod.spec?.nodeName || null,
    now: presentState(status),
    restartsTotal: Number.isInteger(status?.restartCount) ? status.restartCount : null,
    memoryLimit: quantity(spec?.resources?.limits?.memory),
    memoryRequest: quantity(spec?.resources?.requests?.memory),
    last: last ? {
      reason: text(last.reason, 80) || null,
      exitCode: Number.isInteger(last.exitCode) ? last.exitCode : null,
      signal: Number.isInteger(last.signal) ? last.signal : null,
      startedAt: isoMs(last.startedAt),
      stoppedAt: isoMs(last.finishedAt),
      message: text(last.message, MESSAGE_CHARS) || null,
    } : null,
  };
}

// Logs keep their words: colour codes and other control characters go, long
// lines are cut, and only the last lines are kept.
function cleanLog(body) {
  const lines = String(body || "")
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[@-_]/g, "")
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .split("\n");
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  const kept = lines.slice(-LOG_LINES).map((line) => line.length > LOG_LINE_CHARS ? line.slice(0, LOG_LINE_CHARS - 1) + "…" : line);
  // The API stops at the tail it was asked for, so a full tail means more before it.
  return { lines: kept, cut: lines.length >= LOG_LINES };
}

// The container's working set around its stop, on a fixed grid: point i is the
// most used in the two minutes before from + i * step. Each run of the container
// is its own cAdvisor series, so the run that stopped and the one that took its
// place stay apart: `values` holds runs that ended by the stop, `after` the runs
// still going, and the peak is the stopped run's own. Names are already
// validated, so they sit in the selector as they are.
async function memoryAround(entry, at, queryRange) {
  const start = Math.floor((entry.stoppedAt - MEMORY_BEFORE_MS) / 1000 / MEMORY_STEP_S) * MEMORY_STEP_S;
  const end = Math.floor(Math.min(at, entry.stoppedAt + MEMORY_AFTER_MS) / 1000);
  const length = Math.floor((end - start) / MEMORY_STEP_S) + 1;
  const stop = Math.ceil((entry.stoppedAt / 1000 - start) / MEMORY_STEP_S);
  const selector = 'container_memory_working_set_bytes{job="kubelet",metrics_path="/metrics/cadvisor",namespace="' + entry.namespace + '",pod="' + entry.pod + '",container="' + entry.container + '"}';
  const rows = await queryRange("max by(id)(max_over_time(" + selector + "[" + MEMORY_STEP_S + "s]))", start, end, MEMORY_STEP_S);
  const runs = rows.map((row) => {
    const values = Array.from({ length }, () => null);
    for (const [time, raw] of row.values || []) {
      const index = Math.round((time - start) / MEMORY_STEP_S);
      const value = Number(raw);
      if (index >= 0 && index < length && Number.isFinite(value) && value >= 0) values[index] = Math.round(value);
    }
    return { values, last: values.findLastIndex((value) => value !== null) };
  }).filter((run) => run.last >= 0);
  const merge = (group) => Array.from({ length }, (_, index) => group.reduce((most, run) => run.values[index] !== null && (most === null || run.values[index] > most) ? run.values[index] : most, null));
  const ended = runs.filter((run) => run.last <= stop);
  const stopped = ended.reduce((latest, run) => !latest || run.last > latest.last ? run : latest, null);
  if (!stopped) return null;
  const peak = stopped.values.reduce((best, value, index) => value !== null && (best === -1 || value > stopped.values[best]) ? index : best, -1);
  const after = merge(runs.filter((run) => run.last > stop));
  return {
    from: start * 1000, step: MEMORY_STEP_S * 1000,
    values: merge(ended), ...(after.some((value) => value !== null) ? { after } : {}),
    peak: stopped.values[peak], peakAt: (start + peak * MEMORY_STEP_S) * 1000,
  };
}

function createRestarts({ query, queryRange, kubeGetJson, kubeRequest, grafanaUrl = "", now = Date.now, ttlMs = 30_000 }) {
  const grafana = String(grafanaUrl || "").replace(/\/+$/, "");
  let cached = null;
  let cachedAt = 0;
  let pending = null;
  const logs = new Map();

  // The pod's own dashboard, from three hours before the run ended until an hour after it.
  function podDashboard(entry, at) {
    if (!grafana) return null;
    const params = new URLSearchParams({ "var-namespace": entry.namespace, "var-pod": entry.pod });
    if (entry.stoppedAt) {
      params.set("from", String(entry.stoppedAt - 3 * 3600_000));
      params.set("to", String(Math.min(at, entry.stoppedAt + 3600_000)));
    } else {
      params.set("from", "now-24h");
      params.set("to", "now");
    }
    return grafana + "/d/" + POD_DASHBOARD + "?" + params;
  }
  const overview = () => grafana ? grafana + "/d/" + WORKLOADS_DASHBOARD + "?viewPanel=panel-" + RESTARTS_PANEL + "&from=now-24h&to=now" : null;

  async function listed() {
    const rows = {};
    await Promise.all(Object.entries(QUERIES).map(async ([name, expr]) => { rows[name] = await query(expr); }));
    const entries = new Map();
    const ensure = (metric) => {
      if (!validTarget(metric)) return null;
      const key = keyOf(metric);
      if (!entries.has(key)) entries.set(key, { namespace: metric.namespace, pod: metric.pod, container: metric.container, restarts1h: 0, restarts24h: 0, stoppedAt: null });
      return entries.get(key);
    };
    const known = (metric) => validTarget(metric) ? entries.get(keyOf(metric)) : null;
    for (const row of rows.stopped || []) {
      const value = sampleValue(row);
      const entry = ensure(row.metric);
      if (entry && value) entry.stoppedAt = Math.round(value * 1000);
    }
    for (const row of rows.day || []) {
      const entry = ensure(row.metric);
      if (entry) entry.restarts24h = sampleValue(row) || 0;
    }
    for (const row of rows.hour || []) {
      const entry = ensure(row.metric);
      if (entry) entry.restarts1h = sampleValue(row) || 0;
    }
    for (const row of rows.total || []) {
      const entry = known(row.metric);
      if (entry) entry.restartsTotal = sampleValue(row);
    }
    for (const row of rows.reason || []) {
      const entry = known(row.metric);
      if (entry && typeof row.metric.reason === "string") entry.reason = text(row.metric.reason, 80);
    }
    for (const row of rows.exit || []) {
      const entry = known(row.metric);
      const value = sampleValue(row);
      if (entry && Number.isInteger(value)) entry.exitCode = value;
    }
    // A container that stopped inside the window restarted at least once in it,
    // even where the counter's first sample hides the increase.
    for (const entry of entries.values()) {
      entry.restarts24h = Math.max(entry.restarts24h, entry.restarts1h, entry.stoppedAt ? 1 : 0);
    }
    return [...entries.values()];
  }

  async function detail(entries) {
    const pods = [...new Set(entries.map((entry) => entry.namespace + "/" + entry.pod))].slice(0, MAX_PODS);
    const found = new Map();
    await Promise.all(pods.map(async (key) => {
      const [namespace, pod] = key.split("/");
      try {
        found.set(key, await kubeGetJson("/api/v1/namespaces/" + namespace + "/pods/" + pod));
      } catch {
        // The list still stands on Prometheus alone.
      }
    }));
    for (const entry of entries) {
      const key = entry.namespace + "/" + entry.pod;
      if (!found.has(key)) continue;
      const pod = found.get(key);
      if (pod === null) {
        entry.now = { state: "gone" };
        continue;
      }
      const seen = describeContainer(pod, entry.container);
      entry.workload = seen.workload;
      entry.node = seen.node;
      entry.now = seen.now;
      entry.memoryLimit = seen.memoryLimit;
      entry.memoryRequest = seen.memoryRequest;
      if (seen.restartsTotal !== null) entry.restartsTotal = seen.restartsTotal;
      if (seen.last) {
        entry.reason = seen.last.reason || entry.reason;
        if (seen.last.exitCode !== null) entry.exitCode = seen.last.exitCode;
        entry.signal = seen.last.signal;
        entry.startedAt = seen.last.startedAt;
        entry.stoppedAt = seen.last.stoppedAt || entry.stoppedAt;
        entry.message = seen.last.message;
      }
    }
  }

  async function read() {
    const at = now();
    let entries;
    try {
      entries = await listed();
    } catch (error) {
      return { state: "unavailable", at: new Date(at).toISOString(), detail: text(error.message, 160) || "Prometheus unavailable", restarts1h: null, restarts24h: null, entries: [], more: 0, grafana: overview() };
    }
    entries.sort((a, b) => (b.stoppedAt || 0) - (a.stoppedAt || 0) || b.restarts24h - a.restarts24h || keyOf(a).localeCompare(keyOf(b)));
    const shown = entries.slice(0, MAX_ENTRIES);
    await detail(shown);
    for (const entry of shown) entry.grafana = podDashboard(entry, at);
    if (queryRange) {
      await Promise.all(shown.filter((entry) => entry.reason === "OOMKilled" && entry.stoppedAt).slice(0, MAX_TRACES).map(async (entry) => {
        try {
          const memory = await memoryAround(entry, at, queryRange);
          if (memory) entry.memory = memory;
        } catch {
          // The row stands without its memory.
        }
      }));
    }
    return {
      state: "live",
      at: new Date(at).toISOString(),
      restarts1h: entries.reduce((sum, entry) => sum + entry.restarts1h, 0),
      restarts24h: entries.reduce((sum, entry) => sum + entry.restarts24h, 0),
      entries: shown,
      more: entries.length - shown.length,
      grafana: overview(),
    };
  }

  async function snapshot({ force = false } = {}) {
    if (!force && cached && now() - cachedAt < ttlMs) return cached;
    if (!pending) {
      pending = read().then((value) => {
        cached = value;
        cachedAt = now();
        return value;
      }).finally(() => { pending = null; });
    }
    return pending;
  }

  // The log of the run that stopped: the container's previous instance.
  async function log(target) {
    if (!validTarget(target)) throw new RestartsError(400, "namespace, pod and container are required");
    const key = keyOf(target);
    const hit = logs.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.value;
    const entry = (await snapshot()).entries.find((item) => keyOf(item) === key);
    if (!entry) throw new RestartsError(404, "Not a container that restarted in the last 24 hours");
    let value;
    if (entry.now?.state === "gone") {
      value = { state: "gone", detail: "The pod has been replaced, and its logs with it." };
    } else {
      const params = new URLSearchParams({ container: target.container, previous: "true", tailLines: String(LOG_LINES), limitBytes: String(LOG_BYTES) });
      const res = await kubeRequest("/api/v1/namespaces/" + target.namespace + "/pods/" + target.pod + "/log?" + params);
      if (res.statusCode === 200) value = { state: "live", ...cleanLog(res.body) };
      else if (res.statusCode === 400 || res.statusCode === 404) value = { state: "gone", detail: "The run that stopped left no log." };
      else throw new RestartsError(502, "Log unavailable (" + res.statusCode + ")");
    }
    if (logs.size >= 32) logs.delete(logs.keys().next().value);
    logs.set(key, { at: now(), value });
    return value;
  }

  return { snapshot, log };
}

module.exports = { createRestarts, RestartsError, QUERIES, quantity, cleanLog, describeContainer, memoryAround, POD_DASHBOARD, RESTARTS_PANEL };
