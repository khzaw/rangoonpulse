---
title: Dependency Updates
summary: Current Renovate, Flux image automation, ownership boundaries, cadence, and verification.
status: active
owner: homelab
last_reviewed: 2026-12-25
---

# Dependency Updates

## Renovate

- configuration: `renovate.json` (discovered automatically by the workflow without passing a duplicate global `configurationFile`)
- workflow: `.github/workflows/renovate.yaml`
- execution: GitHub Actions daily at 08:23 Singapore time (00:23 UTC)
- PR concurrency and hourly creation limits: seven

Renovate proposes chart, image, GitHub Actions, and other dependency updates unless package or path rules delegate ownership or pin a dependency. Flux checks Git and reconciles the cluster on its own schedule.

The native [Flux manager](https://docs.renovatebot.com/modules/manager/flux/#flux-system-manifests-support) tracks `fluxcd/flux2` as one distribution through `flux/flux-system/controllers/gotk-components.yaml`. It regenerates all six controllers and their CRDs together. The Git sync manifest is excluded. Review and merge the PR manually, then follow the [controller rollout procedure](./flux-web-ui.md#controller-upgrades). The Flux Operator UI chart has its own HelmRelease.

For urgent updates or to pick up queued dependencies after PR slots open, select **Run Renovate** in the Control Panel or run the workflow manually in GitHub Actions. Only `fluxcd/flux2` has an additional restriction. Renovate creates or refreshes its branch from 08:00 until 14:00 Singapore time on the first of each month, including on manual runs.

The `flux` manager tracks both Helm charts and inline `HelmRelease` values; `helm-values` is scoped to standalone `*values.yaml` files (such as `apps/actualbudget/values.yaml`) so `HelmRelease` files are not scanned twice. The two AdGuard releases use file-specific branches matching `flux` and `helm-values` because they are separate rollout units. Self-built image tags, including the static sites, `interview-prep`, `retirement`, and the docs site, are disabled by an image-only `packageRules` entry because Flux image automation owns their promotion. Do not use `ignorePaths` for these apps: it also hides their `app-template` chart and any public sidecars from Renovate.

### Control Panel Updates

[Control Panel Updates](https://controlpanel.khzaw.dev/#updates) merges the image report, the chart report, Renovate status, and the Activity feed. [`update-policy.js`](../apps/exposure-control/update-policy.js) decides who moves each available update and [`updates-view.js`](../apps/exposure-control/updates-view.js) lays them out, with the state beside the name:

1. **`Review PR #n`**: every open Renovate PR has a line, including one for something that is not a workload, such as a GitHub Action. One PR is one line however many workloads it moves.
2. **Moving**: `Merged, rolling out` (after an hour, `Merged … ago, still not live`), `PR queued` behind the PR limit, `PR scheduled`, `Renovate is running`, or `PR comes with the next run` for a release first seen after the last run.
3. **No PR**, with the reason:
   - `Git only says <tag>`: the tag names no version, so Renovate has nothing to compare. Pin a full version.
   - `Renovate skips it`: Renovate has run since the release and proposed nothing. Look for the `renovate.json` rule or default that filters it; `npx renovate --platform=local --dry-run=lookup` with `LOG_LEVEL=debug` names the filter.
   - `Renovate can't see it`: the package is missing from the Dependency Dashboard's detected dependencies.
   - `PR closed, not merged`: recreate it from the Dependency Dashboard.

The update count is the number of lines, and it is the same count in the navigation and on Overview. **Held** sits below, outside that count: images a parent chart or operator sets, and tags Renovate keeps on a release line. They need no action.

The registry and chart reports are cached for 12 hours and refreshed in the background. Each response is corrected against the running pods and deployed Helm revisions, so an update leaves the page once it is live. A failed lookup is retried on its own after 5 minutes and then at doubling intervals until the next full check, so a registry that limits requests (`429`) is not pressed. A workload that moved to an image the report has not seen is looked up within a few minutes. Open PRs come from GitHub with a one-minute cache. When GitHub does not answer, the last PR list stands and the bar gives its age (`3 open PRs 12m ago`); with no list to fall back on, a row says `GitHub didn't answer` rather than claiming there is no PR.

A PR is matched to a workload by the package its title names. A shared word, such as `immich`, counts only when the version agrees too. Keep Renovate's default PR titles, or update `parseTitle` with them.

Only the part of a version that changed is highlighted. A floating tag whose digest moved (`latest`, `pg16`) is a new build: the tag stays plain and its new digest is highlighted.

Landed lists by day what Renovate and Flux image automation changed in the Activity window, each name once a day at the version it ended on, with a name that is still rolling out marked. A merged Renovate PR is recognised by its commit message, because the commit carries the name of whoever merged it. Unchecked groups rows whose registry or chart lookup failed by reason; they carry no update verdict. Tracked is the index of every image and chart at its current version.

## Versioning Constraints

- `kube-prometheus-stack` uses the [upstream OCI chart](https://github.com/prometheus-community/helm-charts/tree/main/charts/kube-prometheus-stack#usage)
  through the `prometheus-community-oci` HelmRepository. Renovate tracks registry
  tags and updates the exact version in the HelmRelease. When the pin changes,
  Flux fetches that version directly from GHCR. The generated HelmChart keeps
  its 24h interval. Blackbox Exporter uses the separate `prometheus-community`
  HTTP index, which refreshes daily.

  Before a monitoring upgrade, verify the operator and config-reloader image indexes support both `linux/amd64` and `linux/arm64`, review chart/CRD changes, check the new chart's rules and dashboards against the metric filters in `docs/prometheus-storage.md`, and verify the generated Prometheus and Alertmanager workloads as well as Helm readiness. Preserve placement and resource reservations unless separately validated.
- LinuxServer build suffixes must remain orderable. Jellyfin accepts stable two- or three-component app versions, numeric Ubuntu base versions, and LinuxServer rebuild numbers; base transitions are reviewable updates rather than compatibility locks.
- Jackett tracks `linuxserver/docker-jackett` packaging releases through an inline custom-manager hint, converting their tags to the image's three-component app version. Packaging releases follow the multiarch image push; upstream `Jackett/Jackett` releases can precede publication and must not drive deployments. Its Docker datasource is disabled because the registry's large history makes lookup incomplete.
- Tunarr tracks stable three-component numeric tags (`^\d+\.\d+\.\d+$`) via regex versioning so Renovate handles the `1.x` to CalVer (`2026.x.x`) transition without matching architecture or development tags. The rule sets `maxMajorIncrement: 0`, because Renovate otherwise drops any update more than 500 majors ahead without reporting it.
- Pin images to a tag that names a version. Renovate cannot propose anything for `latest` or `pg16`, and a fresh pull can move them unreviewed. Immich's pgvector tag also names its Debian base (`-bookworm`), because a new base can change the collation its indexes were built with.
- Keep the intentionally pinned Flaresolverr image exception and the separate AdGuard rollout branches. Check `renovate.json` and inline hints before changing a tag representation or release source.

## Flux Image Automation

Source: `infrastructure/image-automation/`.

Current independently owned flows:

- Blog
- MMCal
- Erica Knight
- lofi radio
- neoburglish
- Interview Prep
- Retirement
- Rangoon Mapper
- Docs

Each app has its own ImageRepository, ImagePolicy, and ImageUpdateAutomation writer. Docs scans and writes every hour, Interview Prep currently scans and writes every three hours, and the other seven use six hours.

There is no shared `image-update-automation.yaml`. Inspect the per-app objects.

### Scanner Storage And Upgrades

The image reflector uses Flux artifact storage by default. Controller and CRD ownership is documented in [Flux controller maintenance](./flux-web-ui.md#flux-controller-manifest). The `/data` emptyDir is a derived tag cache, not application storage. A restart or backend switch rebuilds it by rescanning the registries; neither action changes the declared one/three/six-hour intervals or per-app writer ownership.

Before a cache-rebuilding upgrade, capture the nine selected policy image references, scan results, Git image tags, and original suspension states. Temporarily suspend the owning `image-automation` Kustomization first, then each ImageUpdateAutomation, and verify no writer reconciliation is still running. Leave repository/policy reconciliation enabled so the new scanner can rebuild. This prevents registry discoveries during the rebuild from immediately promoting application images.

Use `flux suspend`, which records the suspension under Flux CLI field ownership. Ordinary `kubectl patch` ownership can be removed by the parent Kustomization's server-side apply, silently resuming both the child Kustomization and its writers. After confirming the namespace contains exactly the nine expected writers:

```bash
flux suspend kustomization image-automation -n flux-system
flux suspend image update --all -n flux-system
flux reconcile kustomization flux-system -n flux-system
kubectl get kustomization image-automation -n flux-system -o jsonpath='{.spec.suspend}{"\n"}'
kubectl get imageupdateautomations -n flux-system -o custom-columns=NAME:.metadata.name,SUSPENDED:.spec.suspend
```

Require the child and all nine writers to remain suspended after this parent reconciliation and immediately before applying the scanner change. Restore with `flux resume` only for objects that were originally active.

Require fresh successful scans for all nine repositories and Ready policies after rollout. Compare their selected tags with the captured references and Git before restoring writers; investigate any change rather than treating a successful scan as proof of an unchanged promotion. Restore only suspensions introduced by the maintenance, reconcile each restored writer, and require Ready/up-to-date conditions. Restore and reconcile the owning Kustomization too. Check the intervals, update paths, and Git branch/commit settings remain unchanged.

Measure scanner CPU with `rate(container_cpu_usage_seconds_total{namespace="flux-system",container="manager",pod=~"image-reflector-controller-.*",metrics_path="/metrics/cadvisor"}[15m])` after startup and rescanning settle. Compare equally sized baseline and post-upgrade windows on the same node. Do not sum the duplicate `/metrics/resource` series into this measurement, or translate reduced CPU time into measured electricity savings.

## Ownership Decision

Before changing a version, determine whether it is controlled by:

- Renovate
- Flux image automation
- a Helm chart version
- a manual image pin or compatibility exception
- a generated controller manifest

Do not make two systems own the same field.

## Verification

```bash
flux get image repository -A
flux get image policy -A
flux get image update -A
kubectl kustomize flux >/tmp/rangoonpulse-flux-rendered.yaml
```

After image automation runs, fetch and fast-forward `master` before reporting because the controller may have committed the selected tag remotely.
