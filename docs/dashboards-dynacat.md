---
title: Dynacat Dashboard
summary: Private dashboard, streaming updates, widget credentials, cache behavior, and verification.
status: active
owner: homelab
last_reviewed: 2026-12-20
---

# Dashboard: Dynacat

Dynacat is the dashboard and service hub at **https://rangoonpulse.khzaw.dev**.
LAN and Tailscale clients must use [AdGuard DNS](./lan-access.md#dns) to reach
the private ingress VIP. Public DNS leads to Cloudflare, which serves only
[the documentation](./docs-site.md) and returns 404 for dashboard pages and APIs.
Keep ExternalDNS annotations off both Ingresses.

## GitOps sources

- `apps/dynacat/helmrelease.yaml`: runtime, inline `dynacat.yml`, and CSS.
- `apps/dynacat/certificate.yaml`: canonical TLS certificate, issued independently of ingress for safe cutovers.
- `flux/kustomizations/dynacat.yaml`: Flux wiring and shared-setting substitution.
- `default/homepage-widget-secrets`: existing encrypted API keys, consumed with `envFrom`.
- `default/dynacat-github`: SOPS-managed GitHub token for authenticated release lookups;
  its `token` key is injected as `GITHUB_RELEASES_TOKEN`.

The dashboard runs on the ARM64 utility node, `talos-uua-g6r`, with the multiarch image pinned in its HelmRelease.

## Pages

- **Home** (`d h`): search with service/monitor lookup and bangs, the cluster pulse strip, clocks, a Sonarr/Radarr
  release calendar, weather, Daily Focus, the week's episodes, reading cards, tabbed Reddit, grouped service links,
  Hacker News/Lobsters/Emacs/Apple feeds, Now Playing, markets and FX, node stats, library counters, and recent
  `khzaw/rangoonpulse` activity.
- **Health** (`d o`): the pulse strip; per-node stats; power and monthly cost by device; the latest speedtest;
  soonest certificate expiries; every Gatus endpoint as a matrix grouped like Gatus, with failures listed first;
  firing Prometheus alerts; Flux readiness by kind; PVC usage; top pods by CPU and memory; 24-hour restarts;
  tabbed service monitors; Iris readiness; Sonarr, Radarr, and Prowlarr health issues; and upstream releases.
- **Media** (`d m`): a media pulse strip (streams, library counts, missing episodes, queue state, requests,
  wanted subtitles, Usenet, and the media and downloads volumes), Now Playing, active torrents, the Sonarr and Radarr
  download queue with progress, recently added items, two-week airing and 90-day movie poster grids, recent imports,
  Seerr requests, wanted episodes, wanted subtitles, media volume usage, Prowlarr indexers, and the media stack
  monitors.
- **Feeds** (`d f`): Lobsters by tag, recent videos from homelab, Emacs, and engineering channels, tabbed RSS
  (engineering, cloud native, homelab, Emacs, Apple, tech news), and each subreddit's top posts of the week.

## Live updates and widget behavior

- All pages use Dynacat dynamic updates. Explicit `update-interval` values match widget cache durations;
  Now Playing refreshes every 15 seconds while visible.
- Monitor widgets show recent check history: up to 15 samples, bounded to one hour, held in memory.
- Home includes **Daily Focus**, a small to-do list with five visible items before expansion. It uses browser
  localStorage at the canonical origin, so each browser/device has its own list. Clearing site data removes it.
- The pulse strip is one custom API widget backed by a single Prometheus query: each KPI is a `label_replace`
  series with a distinct `k` label, combined with `or` and read in the template with gjson queries such as
  `data.result.#(metric.k=="cpu").value.1`. Health reuses the same widget through the `homelab-pulse` YAML anchor.
- Reddit widgets use Dynacat's native signed-out flow; no Reddit app credential is configured. Reddit rate-limits
  per IP, so keep Home's subreddit widgets at a 30-minute cache and Feeds' weekly top lists at six hours. A widget
  keeps its last posts while rate-limited.
- RSS fetches time out after five seconds. Prefer an author's own feed over an aggregator that is slow to respond;
  Planet Emacslife regularly exceeds the limit.
- The theme stays monochrome except for state: green for healthy, amber for warnings, red for failures.
  `positive-color` sets the green for check dots, monitor and indexer icons, and monitor history, and also colors
  market gains and available calendar releases. Use a plain `rp-dot` for rows that carry no health state.
  `user.css` holds the density overrides and the small `rp-*` classes the custom API templates use.
- Dynacat prefers locally installed Berkeley Mono or Berkeley Mono Variable. Other clients load
  Berkeley Mono SemiCondensed (400 and 500) through two exact `/fonts/` paths on the private
  ingress. These paths use the in-cluster `blog` Service. Keep the paths and `@font-face` URLs
  aligned with the blog image. Dynacat's bundled JetBrains Mono covers font load failures.

Dynacat streams changes through `/api/sse/updates`. The ingress disables response buffering and uses one-hour
read/send timeouts so an idle stream remains open. Hidden browser tabs pause or throttle updates.

## Runtime and storage

Config is mounted read-only at `/app/config/dynacat.yml`; CSS assets are mounted read-only at `/app/assets`.
`ENABLE_EDITOR=false` disables the browser editor and its write APIs. Changes belong in Git.
Helm includes config checksums in the pod template, so changed ConfigMaps roll the workload even though the
config file is mounted using `subPath`.

Dynacat creates its image cache at startup. Its default location under `/app` is not writable by UID 1000.
Set `server.cache-dir: /tmp/dynacat-cache` and mount a bounded `emptyDir` at `/tmp`, with `fsGroup: 1000`.
The cache is disposable; no PVC or SQLite database is needed for the current widgets.

Only the cluster pod CIDR is trusted for forwarded proxy headers. Keep that aligned with ingress-nginx placement.
The process uses a read-only root filesystem, drops capabilities, and has no mounted Kubernetes service-account token.

## Widget conventions

For server-side monitor checks and custom API requests, use cluster-local service URLs whenever possible.
Keep the clickable user-facing links on the corresponding HTTPS hostname. This avoids unnecessary ingress and DNS
round trips and measures the service path directly.

When adding a service, update its Home bookmark group, its tab in the Health monitor group, and the upstream
release watcher when available. Gatus endpoints appear in the Health checks matrix automatically.
The operator cockpit remains `controlpanel.khzaw.dev`; `resource-advisor-exporter` remains a separate monitored backend.

The Releases widget uses `token: $${GITHUB_RELEASES_TOKEN}` in Git so Flux preserves the
runtime environment reference. Keep the credential in `default/dynacat-github`, never in
the ConfigMap. Its purpose is to read public repository releases; the widget does not
need repository write access.

If every release lookup fails, inspect GitHub authentication and rate-limit errors before diagnosing individual repository names. After credential changes, roll the deployment and verify rendered entries as well as logs.

The custom API templates use Go template braces. Preserve the Helm wrapper when embedding them:

```yaml
template: |
  {{`...Dynacat template here...`}}
```

Never place a literal `$` directly before a template action (for example `S${{ ... }}`): Flux post-build
substitution reads `${...}` as a variable and the Kustomization fails. Write the currency after the value instead.

Secret references must remain `$${SOME_API_KEY}` in the HelmRelease. Flux turns them into `${SOME_API_KEY}` for
Dynacat to expand from the shared Secret. Do not substitute real API keys into Git or validation output.

Existing integrations include Gatus's `/api/v1/endpoints/statuses?page=1&pageSize=1` endpoint and Jellyfin's `/Sessions`
endpoint for Now Playing. These remain custom API widgets.

A widget credential can fail independently of dashboard health. Verify the shared Jellyfin key against the actual `/Sessions`, `/Items/Counts`, and `/Users` operations; renew it through the encrypted-secret workflow when needed.
Jellyfin 12.4 rejects `api_key` query authentication: custom API widgets send
`Authorization: MediaBrowser Token="..."` instead. Jellyfin image endpoints are anonymous.

Never write a credential into a literal `<img src>`. Dynacat rewrites custom API image sources to its cache, but it
copies the original URL into a `data-fallback-src` attribute that reaches the browser. Pass any authenticated image
URL through `secureImageURL` instead, for example
`secureImageURL (printf "http://sonarr.default.svc.cluster.local:8989/api/v3/mediacover/%d/poster-250.jpg?apikey=%s" ...)`.
It returns a relative cache path, so the URL and its key stay server-side. Sonarr and Radarr `/MediaCover` paths
redirect to login even with `?apikey=`; use the `/api/v3/mediacover/` form. Public image URLs, such as TMDB
posters, may stay as literal sources. A literal source on a private host loads only when that host is one the widget
already requests.

## Retirement Safety

Generated objects can survive removal of GitOps resources. Before deleting orphan TLS Secrets or DNS ownership TXT records, verify exact ownership and lack of current consumers. Check authoritative DNS after the ExternalDNS sync and allow for propagation.

## Verification

Before push, render the Flux substitutions, Helm chart, and embedded dashboard YAML. Validate the resulting config
with the pinned Dynacat version using dummy API keys. After push:

```bash
flux reconcile kustomization dynacat -n flux-system --with-source
flux get kustomizations -n flux-system | rg dynacat
kubectl get helmrelease dynacat -n default
kubectl rollout status deployment/dynacat -n default --timeout=180s
curl -fsS https://rangoonpulse.khzaw.dev/api/healthz
curl -I https://rangoonpulse.khzaw.dev/
```

Also open Home, Health, Media, and Feeds in the browser and inspect the live event stream. The health endpoint alone is
insufficient: Dynacat can also expose it during its first-run setup screen. Verify actual configured pages and widgets.
For font changes, check the rendered fonts in browser developer tools on a client without Berkeley Mono installed.
Both WOFF2 requests should succeed on the dashboard origin.

Upstream references: [3.0.0 release](https://github.com/Panonim/dynacat/releases/tag/3.0.0),
[dynamic updates](https://github.com/Panonim/dynacat/blob/3.0.0/docs/docs/dynamic-updates.md),
[configuration](https://github.com/Panonim/dynacat/blob/3.0.0/docs/docs/configuration.md), and
[editor switch](https://github.com/Panonim/dynacat/blob/3.0.0/docs/docs/docker-options.md#enable_editor).
