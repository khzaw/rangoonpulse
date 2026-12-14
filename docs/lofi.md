---
title: lofi radio
summary: Permanently public static player for a lofi stream, its Tunnel route, image promotion, minimal resources, and no-share exception.
status: active
owner: homelab
last_reviewed: 2026-12-15
---

# lofi radio

lofi radio is a single-page player for a 24/7 lofi YouTube live stream, served at
**https://lofi.ericaknight.me**. It is a Vite/React build from
[`khzaw/lofi.radio.fm`](https://github.com/khzaw/lofi.radio.fm). The browser plays the
stream directly from YouTube; the cluster only serves static files. There is no
backend, database, or persistent state.

## Access boundary

- Permanently public: Cloudflare edge, then the Cloudflare Tunnel straight to
  `http://lofi.default.svc.cluster.local:8080`. The path bypasses MetalLB,
  ingress-nginx, and exposure-control.
- The Tunnel route lives in `infrastructure/public-edge/helmrelease.yaml`, before the
  catch-all `http_status:404`. The proxied DNS alias is the `lofi-cname` ExternalName
  Service in `infrastructure/public-edge/share-hosts-cname.yaml`, owned by ExternalDNS
  in the `ericaknight.me` zone.
- There is no private Ingress or cert-manager certificate. Browsers see Cloudflare's
  edge certificate; see [edge TLS](./public-edge-and-exposure-control.md#edge-tls).
- No-share exception: lofi has no `apps/exposure-control/services.json` entry and no
  `share-` host. Its canonical hostname is intentionally public, so a disabled
  temporary share would add nothing. This matches the other
  [permanent-public sites](./public-edge-and-exposure-control.md#permanent-public-sites).

## Runtime and GitOps

- Manifests: `apps/lofi/`
- Flux Kustomization: `flux/kustomizations/lofi.yaml`, depending on `public-edge` and
  `image-automation`
- HelmRelease, Deployment, and Service: `lofi` in namespace `default`, chart `app-template`
- Image: `ghcr.io/khzaw/lofi-radio-fm`, multi-architecture (`amd64`, `arm64`), based on
  `nginxinc/nginx-unprivileged`
- Runtime: NGINX on port `8080`; liveness and readiness probes call `GET /healthz`
- Security: UID/GID `101`, read-only root filesystem, dropped capabilities,
  RuntimeDefault seccomp, and no service-account token. `/tmp` and `/var/cache/nginx`
  are bounded `emptyDir` volumes.
- Placement: `${UTILITY_NODE_NAME}` (`talos-uua-g6r`, ARM64), keeping the primary node
  free. The Tunnel runs one replica on each node, so either replica can reach the pod.
- Registry access: pods and the Flux ImageRepository use the existing
  `ghcr-pull-secret` in their namespaces.

## Resources and replicas

One replica with a `Recreate` strategy and no HPA. The pod serves a few hundred
kilobytes of static files, which Cloudflare caches at the edge, so a second replica
would only add reserved capacity. A rollout has a few seconds of downtime, as with
the other public static sites.

| | CPU | Memory |
| --- | --- | --- |
| Request | `5m` | `16Mi` |
| Limit | `50m` | `32Mi` |

The requests match the smallest in the repository. NGINX idles at about 9 MiB RSS.
The Docs site runs the same base image on the same node, and its 14-day peak working
set is under 12 MiB at about 1m CPU. The `32Mi` limit leaves more than twice that peak.
The `50m` CPU limit covers on-the-fly gzip of the JavaScript bundle; hashed assets
under `/assets/` are immutable and cached by browsers and Cloudflare.

Resource Advisor reports `default/Deployment/lofi`, container `main`, and its
`APP_TEMPLATE_RELEASE_FILE_MAP` entry puts the release in the default apply allowlist.
No autoscaler competes with request changes. At this size, every 25% step is below the
apply planner's growth floor (25m CPU or 128Mi memory), so the advisor's small upsize
advice toward its 25m/64Mi minimum stays in the Tuning view and opens no PR. If the
[container OOM alert](./container-oom-alert.md) fires, raise the memory limit in Git.

## Image updates

The source repository's GitHub Actions workflow builds and pushes
`ghcr.io/khzaw/lofi-radio-fm:<unix-ts>-<40-hex sha>` on every push to `main`.

- Flux image automation: `infrastructure/image-automation/lofi-*` scans every six hours,
  selects the newest timestamp tag, and commits it to the `$imagepolicy` setter in
  `apps/lofi/helmrelease.yaml`.
- Renovate: an image-only package rule disables `ghcr.io/khzaw/lofi-radio-fm`; Renovate
  still tracks the `app-template` chart.
- Control Panel: the Deployments page lists lofi radio with its policy, Git, and running
  tags. `IMAGE_UPDATE_EXCLUDED_WORKLOADS` keeps the self-built image out of the Updates
  image list, as for the other image-automated sites; the chart row remains.

Promote a new image immediately with `make deploy-lofi` or the Deployments page. Roll
back by reverting the tag in Git, following [static-site rollback](./static-site-deployment.md#rollback).

## Monitoring

- Gatus: `lofi radio` in **Public sites** checks `https://lofi.ericaknight.me/` for
  HTTP 200 every two minutes, through Cloudflare and the Tunnel.
- Dynacat: a Home bookmark under Services, Watch & Read, and a Health monitor in the
  Apps tab that checks `http://lofi.default.svc.cluster.local:8080/healthz`.
- No release watcher: the source repository publishes images, not GitHub releases.

## Secrets

Application credentials: none. The site has no login, API key, or database. The only
Secret it uses is the shared `ghcr-pull-secret` in `default` (pod image pulls) and
`flux-system` (registry scans); see the [secrets inventory](./secrets-inventory.md).
There is no cert-manager TLS Secret because Cloudflare terminates TLS.

## Verification

```bash
flux get kustomization lofi -n flux-system
flux get helmrelease lofi -n default
flux get image repository lofi -n flux-system
flux get image policy lofi -n flux-system
flux get image update lofi -n flux-system
kubectl rollout status deployment/lofi -n default --timeout=180s
kubectl get deployment lofi -n default -o jsonpath='{.spec.template.spec.containers[0].image}{"\n"}'
kubectl get endpoints lofi -n default
dig @1.1.1.1 +short lofi.ericaknight.me
curl -I --max-time 20 https://lofi.ericaknight.me/
curl -fsS --max-time 20 https://lofi.ericaknight.me/ | grep -o '<title>[^<]*</title>'
```

Open the page and start playback; a 200 response does not prove the YouTube embed loads.
