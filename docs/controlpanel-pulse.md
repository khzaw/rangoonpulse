---
title: Control Panel Pulse
summary: Read-only node, power, storage, and placement telemetry in the operator cockpit.
status: active
owner: homelab
last_reviewed: 2026-12-21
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

The four 24-hour plots share a cursor. Hover, touch or drag any plot to read
all four at one timestamp. Arrow keys move one sample, Page Up and Page Down
move about an hour, and Home and End jump to either end. Escape restores the
current readings. Missing timestamps leave gaps in the affected plots.

Power readings use the existing canonical power recording rules: CPU-derived
estimates for Kubernetes nodes and fresh software-reported `macmon` system power
for Iris, plus the TrueNAS chassis/CPU/disk model. They are cost estimates, not
calibrated wall-meter measurements. Iris
history before the sensor rollout retains its earlier CPU model; stale sensor
samples contribute no Iris watts or cost, without a CPU/idle fallback.

## Overview playback

Playback is the fourth Overview column, beside updates, public access and
tuning. Posters retain their original colors in both themes.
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
its label. Overview plots each reading's last 24 hours as hourly means on a zero
baseline, with the current hour highlighted; hover to read any hour. CPU and
memory fill their column at 100%. Cost and draw both cover the
Kubernetes nodes, Iris and TrueNAS. Pulse's top strip keeps its Kubernetes-only
`cluster_watts` plot.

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
memory bars show current whole-host usage with a tick for scheduler requests.
Readiness and Raspberry Pi low voltage remain independent live signals.
Select a machine to toggle between its case and its schematic.

The machine readings and top power plot cover Kubernetes nodes only. The power/cost
section uses `homelab_watts` (`homelab:estimated_power_watts`) to include Iris and
TrueNAS without adding either external host to Kubernetes readiness or pod inventory.
Power history is sampled over seven days. Energy uses timestamp-weighted
integration; cost uses the configured tariff, and the 30-day projection uses
the seven-day mean. The current homelab watt reading uses the finer 24-hour query,
independently of the seven-day history. Hovering, tapping or using the arrow
keys on the seven-day plot reads the sampled time and watts at that point.
Missing tariffs or insufficient history leave cost blank. The new combined series is not backfilled: daily energy/cost needs a
full day of history and the 30-day projection needs seven days.
Midnight ticks always use Asia/Singapore, independent of the browser's timezone.

## Monthly electricity cost

The power section also shows the durable homelab-wide monthly cost ledger, using
Pulse's existing monochrome IBM Plex typography, hairlines, and halftone bars.
Solid bars are finalized with complete coverage; dotted bars indicate an open or
partial month. Values, keyboard-focusable readings, last collection time, and an
eight-day overdue state prevent old or incomplete totals from appearing live.
The latest 24 months fit a horizontally scrollable chart on mobile; no chart
library, motion loop, or new runtime dependency is added. Empty and unavailable
states remain distinct from a genuine zero.

`GET /api/power-cost-ledger` reads a tiny runtime ConfigMap snapshot, cached for
five minutes with shared in-flight reads. Browser query parameters are rejected.
The weekly collector publishes it after committing to PostgreSQL through the
fixed authenticated POST route; its shared token is never returned or stored in
the snapshot. The API validates months, finite nonnegative totals, coverage, and
Singapore collection boundaries. No SQL or database credential reaches the browser,
and Pulse does not poll PostgreSQL. The metric ticker still shows its independent
short-range estimates/projection; monthly bars show saved samples only. Iris joins
at 16:30 SGT on 28 October 2026; earlier totals remain cluster-only, with their
costs and coverage unchanged.

See [power estimation](./power-estimation-dashboard.md#durable-monthly-homelab-totals)
for weekly/month-start collection, transactional checkpoints, restart durability,
backup coverage, and recovery limits.

## Storage

PVC inventory (`pvc_class`) controls membership. Usage joins by namespace and
claim; missing usage never becomes zero. Requested capacity is shown separately
for unmeasured volumes. TrueNAS storage-class variants share the network-volume
group, and each group initially shows its 16 fullest claims.

The [shared storage rules](./homelab-operations-dashboards.md#storage-measurements)
prefer kubelet readings, use fresh local walks for local-path budgets, and fill
NAS gaps with fresh dataset readings matched by bound PV. Warning and danger
thresholds match the Storage dashboard at 80 and 90 percent.
Time-to-full is a least-squares trend from timestamped samples, requiring at least
12 readings spanning 24 hours. New or flat-history volumes have no projection.
Only projections under 30 days are shown; under seven days uses danger styling.

## Placement

The map groups pods by node and namespace. Area reflects requested memory with a
32 Mi display floor. Dot density reflects usage relative to requests; red outlines
indicate usage above requests, and squares indicate restarts within 24 hours.
Checkered cells indicate a non-running or unavailable phase. Completed pods with
no matching phase series therefore display an unknown phase rather than Running.

Container memory selects the kubelet cAdvisor scrape explicitly to avoid double
counting the resource endpoint. Inventory is authoritative and joins are keyed by
namespace and pod. Missing usage remains unmeasured. Namespace headers and padding
adapt to small rectangles so every pod remains represented without changing weights.

Hover, touch, or keyboard focus exposes the complete pod reading below the map.
Select a namespace heading (Enter/Space with a keyboard) to fold it; state is local
to the page session. A genuine increase in the rounded restart count causes a
single brief flash; reduced motion disables it. Refresh preserves focused cells.

## Delivery and validation

Client primitives live in `apps/exposure-control/pulse.js`; the hover readout and
figure transitions come from `fx.js`. Both are registered in the Kustomize
ConfigMap, server asset map/versioning, and deferred HTML scripts. There are no
added runtime dependencies or build steps.

```bash
npm run check
kubectl kustomize apps/exposure-control | kubectl apply --dry-run=client -f -
flux reconcile kustomization exposure-control -n flux-system --with-source
kubectl rollout status deployment/exposure-control -n default --timeout=180s
curl -fsS 'https://controlpanel.khzaw.dev/api/metrics?names=cluster_watts,tariff&range=24h'
```

Verify the Pulse page in light and dark themes, at desktop and 400-pixel widths.
Navigating to any page other than Pulse or Overview must stop periodic metric
requests. Keep deployment and commits scoped to exposure-control; other cluster
work may be concurrent.
