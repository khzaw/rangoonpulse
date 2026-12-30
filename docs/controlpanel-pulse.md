---
title: Control Panel Pulse
summary: Read-only CPU, node, restart, power, storage, and pod telemetry in the operator cockpit.
status: active
owner: homelab
last_reviewed: 2026-12-31
---

# Control Panel Pulse

The `pulse` page at `https://controlpanel.khzaw.dev/#pulse` provides read-only
cluster telemetry within the existing operator cockpit. It uses the same private
access boundary and ConfigMap asset delivery.

## Data boundary

`GET /api/metrics?names=node_cpu,node_mem,cluster_watts,restarts_1h&range=24h`
accepts named queries only. Browser-supplied PromQL and unknown parameters are
rejected. Each query has a 30-second cache, shared in-flight requests, a four-second
upstream deadline, and at most 300 samples per series. Upstream concurrency is
bounded across requests. The response budget is 150,000 bytes; an oversized
metric receives an explicit degraded state instead of silently truncated data.

The page refreshes every 60 seconds only while visible and selected, and refreshes
when reopened. Metrics load independently of control actions. Missing readings
render as unavailable; a failed refresh does not present old readings as live.

Overview reads seven of the same named queries (`node_cpu`, `node_mem`,
`cluster_watts`, `homelab_watts`, `restarts_1h`, `node_role`, `node_ready`) for
its four readings, plus the month-to-date power cost below. CPU and memory lead
with the control plane and show the Raspberry Pi beside it.
Overview reuses a live result for 30 seconds unless manually refreshed. Both
pages share an in-flight request for these reads so switching pages cannot
overwrite a newer sample. Other pages do not poll metrics.

## CPU by workload

The first drawing has one line for each of the busiest workloads over 24 hours:
80 of them, or 44 where the plot is under 460 pixels tall. The busiest stand in
the middle. A line rises from that workload's own quietest moment, and small
swings are drawn larger than life so that they show at all, so heights compare
moments of one workload and not workloads with each other. The figure beside the
cursor is exact.

`workload_cpu` sums container CPU by namespace and workload, with pod suffixes
cut from the name. Samples are 20-minute means, and the 80 workloads are the
busiest over the whole day. A workload with no sample while others have one was
not running, so its line lies flat. A moment without any sample breaks every
line. Until the first reading arrives, or when there is none, every line is flat.

Hover, touch or drag to read one workload at one moment; the four readings beside
the drawing then show the same moment. Left and Right move in time, Up and Down
move between workloads, Page Up and Page Down move two hours, and Home and End
jump to either end. Escape restores the current readings.

Power readings use the existing canonical power recording rules: CPU-derived
estimates for Kubernetes nodes and fresh software-reported `macmon` system power
for Iris, plus the TrueNAS chassis/CPU/disk model. They are cost estimates, not
calibrated wall-meter measurements. Iris
history before the sensor rollout retains its earlier CPU model; stale sensor
samples contribute no Iris watts or cost, without a CPU/idle fallback.

## Overview playback

Playback is the fourth Overview column, beside updates, public access and
tuning. Active streams keep their relative order as Jellyfin sends updates.
New streams appear at the bottom, including additional devices on the same
account. The server keeps session and device identifiers private.
Posters retain their original colors in both themes.
Episodes use the series poster and premiere year, with the episode title and
season/episode number beneath. The elapsed clock advances once per second
between live position reports and stops when paused. Hover for client and
playback method. An idle server and an unavailable feed have distinct states.

While Overview is visible, the browser opens an EventSource at
`/api/jellyfin/now-playing/events`. The response disables proxy buffering.
All viewers share one server-side Jellyfin WebSocket subscription to
`SessionsStart` at a one-second interval. The last viewer leaving closes it.
`GET /api/jellyfin/now-playing` serves the snapshot used on entry and as a
fallback while the socket reconnects or stops reporting. The snapshot expires
after one second. Only display fields reach the browser. Poster requests are
limited to the latest sessions and use Jellyfin's anonymous primary images.

The Control Panel sends the `JELLYFIN_API_KEY` entry of `homepage-widget-secrets`
in the MediaBrowser authorization header for sessions and series metadata.
Playback routes are private, read-only and reject query parameters. Playback
has no effect on the system checks.

## Overview power

Overview's Power reading leads with the Singapore calendar month's estimated
homelab electricity cost so far. The current `homelab_watts` draw sits opposite
its label. Cost and draw both cover the Kubernetes nodes, Iris and TrueNAS. The
Power reading beside Pulse's first drawing is Kubernetes-only `cluster_watts`.

`GET /api/power-month-to-date` adds two parts. The first is the saved
[monthly ledger](#monthly-electricity-cost) total for the current month. The
second integrates raw `homelab:node_estimated_cost_sgd_per_hour` samples after
that row's checkpoint, using the collector's `SGD/hour * 120 / 3600` rule, so
the figure does not jump when a weekly collection lands. Prometheus keeps only
14 days, so it cannot provide a whole month alone. Without a current-month row,
the live part starts at Singapore midnight on the first day.

The response reports combined sample coverage. Coverage under 95 percent marks
the reading `partial`. The backend caches the figure for 60 seconds, clears it
when a new ledger snapshot arrives, and rejects query parameters. It returns
unavailable, never a stale or live-only total, when the ledger snapshot cannot
be read or when no live samples have arrived for more than three evaluations.

## Nodes and power

Node identity joins `node_info`, `node_hardware`, and `node_role` on `node`;
architecture is not present in kube-state-metrics' `kube_node_info`. CPU and
memory scales show current whole-host usage as tall strokes and scheduler
requests as shorter ones. Requests above capacity keep their figure while the
scale stops at its end. Readiness and Raspberry Pi low voltage remain independent
live signals, and a machine that is down shows no live figures.

The machine readings cover Kubernetes nodes only. The power/cost section uses `homelab_watts` (`homelab:estimated_power_watts`) to include Iris and
TrueNAS without adding either external host to Kubernetes readiness or pod inventory.
Power history is sampled over seven days. Energy uses timestamp-weighted
integration; cost uses the configured tariff, and the 30-day projection uses
the seven-day mean. The current homelab watt reading uses the finer 24-hour query,
independently of the seven-day history. The week is drawn as one line for each of
the last seven Singapore days on one scale; it reads by pointer, touch and keys
like the first drawing.
Missing tariffs or insufficient history leave cost blank. The new combined series is not backfilled: daily energy/cost needs a
full day of history and the 30-day projection needs seven days.
Days and hours always use Asia/Singapore, independent of the browser's timezone.

## Monthly electricity cost

The power section also shows the durable homelab-wide monthly cost ledger as
stacks of lines, each line worth the same round sum. A month that is still open,
or has under 98 percent of its samples, is drawn in the quieter ink and says so.
Values, keyboard-focusable readings, and the last collection date after eight
days without one prevent old or incomplete totals from appearing live. The latest
24 months scroll sideways where they do not fit. Empty and unavailable states
remain distinct from a genuine zero.

`GET /api/power-cost-ledger` reads a tiny runtime ConfigMap snapshot, cached for
five minutes with shared in-flight reads. Browser query parameters are rejected.
The weekly collector publishes it after committing to PostgreSQL through the
fixed authenticated POST route; its shared token is never returned or stored in
the snapshot. The API validates months, finite nonnegative totals, coverage, and
Singapore collection boundaries. No SQL or database credential reaches the browser,
and Pulse does not poll PostgreSQL. The daily and monthly figures above the week
remain independent short-range estimates; the stacks show saved samples only. Iris joins
at 16:30 SGT on 28 October 2026; earlier totals remain cluster-only, with their
costs and coverage unchanged.

See [power estimation](./power-estimation-dashboard.md#durable-monthly-homelab-totals)
for weekly/month-start collection, transactional checkpoints, restart durability,
backup coverage, and recovery limits.

## Storage

PVC inventory (`pvc_class`) controls membership. Usage joins by namespace and
claim; missing usage never becomes zero. Every volume is one upright line, fullest
first, over a dashed line at 80 percent, and is listed by name below. Pointing at
either one marks the other. Unmeasured volumes have a dash at the baseline and
report their requested capacity instead.

The [shared storage rules](./homelab-operations-dashboards.md#storage-measurements)
prefer kubelet readings, use fresh local walks for local-path budgets, and fill
NAS gaps with fresh dataset readings matched by bound PV. Red starts at 80
percent, the Storage dashboard's warning threshold.
Time-to-full is a least-squares trend from timestamped samples, requiring at least
12 readings spanning 24 hours. New or flat-history volumes have no projection.
Projections under 30 days are shown, in red. `pvc_util_7d` returns every volume at
three-hour steps, rounded to four places, so that the whole inventory fits the
response budget.

## Restarts

The Restarts section under Machines lists every container whose last run ended
in the past 24 hours, newest first. Each row gives the time it stopped, the
workload, namespace and container, how the run ended (out of memory with its
limit, the exit code or a named reason, and how long it ran), the restarts in
24 hours and in the last hour, and what the container is doing now. Red marks a
restart in the last hour, an out-of-memory kill, a crash loop or a container that
is not ready. An out-of-memory row gives the run's peak memory against its
limit. Opening a row shows the termination message, the pod and node, and the
last 80 lines logged by the run that stopped, with lines that report a failure
in red. An out-of-memory row also draws the container's memory over the three
hours before the stop and ten minutes after it: the run that stopped and any
earlier runs in ink, the run that replaced it quieter, the limit dashed and the
stop as a red rule. Every row links to Grafana's Kubernetes / Compute Resources / Pod
dashboard, from three hours before the stop. The section's own link opens the
[Workloads restart table](./node-capacity-dashboard.md#restarts).

Overview's Restarts figure opens `#restarts`, which lands on this section, and
names the workloads that restarted in the last hour. Pulse's restart reading
scrolls to it, and selecting a pod with a restart mark opens that pod's row.

`GET /api/restarts` takes no parameters. It joins six fixed instant queries over
kube-state-metrics (last termination time, reason and exit code, restarts in 24
hours and in one hour, and lifetime restarts) with one Kubernetes API read for
each listed pod, at most 20, for its present state, owner, memory limit and the
exact end of the last run. Without the Kubernetes API the list stands on
Prometheus alone, and a pod that has gone reads as replaced. For at most six
out-of-memory rows it adds one range query over cAdvisor's
`container_memory_working_set_bytes`, at two-minute steps, each the most used in
those two minutes, so a peak between scrapes is not lost. The query keeps each
container instance (`id`) apart, so the peak is the stopped run's own and not
the next run's start, which shares the stop's two minutes. A failed memory read
leaves the row without it. At most 40 rows are returned, and the result is
cached for 30 seconds.

`GET /api/restarts/log?namespace=&pod=&container=` returns the container's
previous log, cleaned of control characters, for containers on that list only.
It reads at most 80 lines and 32 KiB through the existing cluster-wide
`pods/log` permission. A replaced pod, or a run whose log the kubelet no longer
holds, reads as gone rather than failed.

## Pods

Under each machine every pod is one upright line, as tall as the memory it uses,
largest first. All machines share one scale, set by the largest pod. The part of a
line above the pod's memory request is red, and a red dash under the baseline
marks a restart within 24 hours; selecting that pod opens its restart row. A dash at the baseline is a pod without a
reading. Completed pods with no matching phase series display an unknown phase
rather than Running.

Container memory selects the kubelet cAdvisor scrape explicitly to avoid double
counting the resource endpoint. Inventory is authoritative and joins are keyed by
namespace and pod. Missing usage remains unmeasured. Hover, touch or the arrow keys
read a pod's memory, request, restarts and phase. A refresh keeps the reading that
is up.

## Delivery and validation

Models and drawings live in `apps/exposure-control/pulse.js`, and the restart
list's server side in `restarts.js`; pointer, touch and
key reading (`survey`) and figure transitions come from `fx.js`, and the page's
look is block 2 of `looks.css`. All are registered in the Kustomize
ConfigMap, server asset map/versioning, and deferred HTML scripts. There are no
added runtime dependencies or build steps.

```bash
npm run check
kubectl kustomize apps/exposure-control | kubectl apply --dry-run=client -f -
flux reconcile kustomization exposure-control -n flux-system --with-source
kubectl rollout status deployment/exposure-control -n default --timeout=180s
curl -fsS 'https://controlpanel.khzaw.dev/api/metrics?names=cluster_watts,tariff&range=24h'
```

Verify the Pulse page in light and dark themes, at desktop and 380-pixel widths.
The lower drawings grow as they are scrolled into view where the browser supports
scroll-driven animation; a full-page capture therefore shows them flat.
Navigating to any page other than Pulse or Overview must stop periodic metric
requests. Keep deployment and commits scoped to exposure-control; other cluster
work may be concurrent.
