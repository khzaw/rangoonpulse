---
title: CPU Headroom Validation
summary: Git and CI capacity checks for resource edits, new workloads, and replica scaling without live admission enforcement.
status: active
owner: homelab
last_reviewed: 2026-12-12
---

# CPU Headroom Validation

Resource Advisor and the Git/CI preflight share the per-node reserve
`max(1000m, replacement CPU + 150m for a job)`. Manual resource changes and new
services must pass this check before pushing. Kubernetes API writes are not
intercepted: there is no validating webhook, admission listener, or admission TLS.
Resource Advisor retains its own proposal safety gate.

## Git and CI checks

```sh
make check-git-capacity BASE=origin/master
KUBECONFIG="$PWD/kubeconfig" make check-capacity FILE=/tmp/rendered-workloads.yaml
```

The Git check builds both revisions' Flux paths with Kustomize, substitutes shared
cluster settings, resolves Git-managed ConfigMap Helm values, and renders changed
Helm releases with their pinned chart versions. It compares actual workload CPU,
replicas, placement, and surge settings. Image-only and CPU-neutral changes do not
need spare reservation budget. Chart defaults are included; HelmRelease values
alone are not an acceptable substitute for rendering.
The inventory also includes the separately published Flux bootstrap controllers.
Optional ConfigMap values absent from Git use the HelmRelease's inline defaults,
as Transmission does in direct mode. CI cannot see runtime-owned overrides;
validate their capacity separately before switching modes or changing their resources.

CI compares a PR to its base, or a master push to its previous commit. Changed
workloads are checked together, so two services cannot independently spend the
same snapshot headroom. Unmerged or unfinished downsizes cannot pay for growth.
Inline Kustomize post-renderer patches and image substitutions are applied in order
before comparing workloads; Helm hooks remain unpatched, matching Flux. Other
post-renderers and chartRef fail validation. Whole-Secret `valuesFrom` entries
fail closed. Secret-backed `valuesFrom` entries with a simple dotted `targetPath`
are verified mechanically without reading Secrets by rendering the chart across
distinct sentinel values (plus unset and empty values where the chart allows them)
and requiring every rendered workload's capacity signature, replicas, surge, and
full pod spec (as well as any operator CR intent) to stay identical. Only
non-workload objects (such as Secrets) and pod metadata annotations (such as
config checksums) may vary; any Secret `targetPath` that influences workload or
operator capacity fails closed.
Operator CRs with resource fields may pass when their rendered objects are
identical apart from top-level metadata. A `Prometheus` or `Alertmanager` in
`monitoring.coreos.com/v1` may also change only its explicit `image` and `version`
when both revisions declare the main container's CPU request and every other
spec field is unchanged. A `Prometheus` or `Alertmanager` may also change only
the CPU limit of `spec.containers` override entries, such as the config
reloader, when every container with a CPU limit declares an explicit CPU request
in both revisions; a limit reserves no capacity, and the explicit request stops
Kubernetes from defaulting it to the new limit. Either kind may likewise change
only the value of the main container's memory limit
(`spec.resources.limits.memory`) when both revisions declare that limit and an
explicit memory request. Either kind may also change only `spec.storage`:
workload signatures do not model volumes either, and a claim-template change
makes the operator delete the StatefulSet before recreating it, so the rollout
has no surge. A local-path claim stays bound to its node, so check that an
existing claim is on the node the CR selects. In both kinds,
`spec.automountServiceAccountToken` is ignored because it only toggles the
token volume. Chart-version label changes are
ignored; resource identity (kind, namespace, and name) is still compared. New, removed, or renamed
operator objects and other API/spec changes, including replica, placement, or
resource-field removal, fail validation; add explicit rendering support before
changing those inputs. This allows image, chart metadata, override-container
CPU-limit, main memory-limit, and storage updates without bypassing checks on Prometheus
or Alertmanager CPU reservations. Check the
operator-generated StatefulSets and live capacity before rollout.

Tailscale default-tailnet subnet-router Connectors are projected from the
official `tailscale-operator` chart's upstream release tag (`v<version>` in
`tailscale/tailscale`) whenever the operator `HelmRelease`, a `Connector`, or a
`ProxyClass` changes. The validator parses that release's embedded
`deploy/manifests/proxy.yaml` skeleton (capturing default containers, init
containers, resources, and pod-level scheduling/overhead) and verifies that
`cmd/k8s-operator/sts.go` still applies `ProxyClass` scheduling and resource
overlays without mutating container lists or capacity fields elsewhere. Unrelated
operator updates pass automatically; upstream changes to Connector container
construction or resource semantics, non-official chart repositories, or operator
image tag/digest overrides fail closed until re-audited. Before delivery, compare a
full generated StatefulSet render with the projection and run the live preflight;
after delivery, verify the actual generated resources and node placement.
Snapshot Connector parent labels map projected workloads to existing StatefulSets
so updates do not count the same router twice. Older snapshots without these
labels must be refreshed before modifying an existing Connector.

## Snapshot publication

`monitoring/resource-advisor-capacity-snapshot` runs every 15 minutes. It reads
nodes, pods, Deployments, StatefulSets, DaemonSets, ReplicaSets, and Jobs through
the existing Resource Advisor service account. It publishes only allowlisted CPU
requests, placement, replica/rollout settings, identities, and lifecycle state to
`capacity-snapshot.json` on the dedicated `capacity-state` Git branch. Effective
CPU already includes init containers, restartable sidecars, limit-defaulted
requests, Pod-level requests, and overhead. Environment, images, volumes,
application configuration, and credentials are excluded.
StatefulSet labels are restricted to the three Tailscale parent-resource identity
fields needed to recognize operator-generated Connector workloads.

The publisher reuses `monitoring/resource-advisor-github` (contents write); CI
reads the public branch without cluster or GitHub write credentials. The branch
is runtime state, is outside Flux's master source, and does not trigger master CI.
It must never be merged into master. Each publication creates a parentless commit
with only the snapshot file and force-updates `capacity-state`, keeping its reachable
history to one commit rather than accumulating 96 commits per day. GitHub may retain
unreachable objects temporarily; immediate physical storage reclamation is not
guaranteed. Force updates must remain permitted on this runtime-state branch (not
on `master`). A rejected update fails the job and leaves the previous snapshot intact.
The Control Panel Jobs view exposes the publisher's schedule, last result, and manual
run action. Finished snapshot Jobs use `restartPolicy: Never` and expire after 45
minutes (`ttlSecondsAfterFinished: 2700`) so failed pod logs remain inspectable without
accumulating stale runs, and the cluster's `KubeJobFailed` rule ignores CronJob failures
once a newer scheduled run succeeds.

Snapshots older than 30 minutes fail capacity-changing CI checks. No-change
builds do not require a snapshot. To refresh immediately:

```sh
kubectl create job -n monitoring --from=cronjob/resource-advisor-capacity-snapshot resource-advisor-capacity-refresh
kubectl logs -n monitoring job/resource-advisor-capacity-refresh
```

Use `--snapshot <file>` with `scripts/check_git_capacity.py` for an offline test.
The local rendered-manifest preflight reads the cluster directly and does not
publish or change any workload.

## Scope and limits

The validator covers Deployments, StatefulSets, DaemonSets, ReplicaSets, Pods,
Jobs and CronJobs. It respects node selectors and required node affinity; growth
without fixed placement must fit every eligible node. Live pod reservations and
controller intent are both counted. Deployment surge can increase the reserve.
Jobs can use the 150m job allowance while retaining rollout space.

This is a preflight against a point-in-time snapshot. Separate concurrent PRs,
direct API writes, autoscalers, and changes after CI can consume capacity later.
Rerun the live preflight before delivery and validate an HPA's intended maximum
replicas explicitly. CI failure is a repository check, not a Kubernetes admission
policy or a substitute for branch protection. A direct master push can reach Flux
before CI finishes. Check live placement, rollout, and alerts after reconciliation.

There is no live admission break-glass procedure. Script ConfigMaps retain content hashes so policy changes automatically roll the exporter and update subsequent Jobs.
