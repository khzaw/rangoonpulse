---
title: neoburglish
summary: Permanently public page for typing Burmese in Latin letters, its Tunnel route, image promotion, and resource limits.
status: active
owner: homelab
last_reviewed: 2026-12-30
---

# neoburglish

neoburglish is a page for typing Burmese in Latin letters, served at
**https://neoburglish.khzaw.dev**. It is built from
[`khzaw/neoburglish-web`](https://github.com/khzaw/neoburglish-web). The engine runs in
the visitor's browser as WebAssembly, so typed text stays on their device and the
cluster only serves static files. There is no backend, database, login, or persistent
state.

## Access boundary

- Permanently public: Cloudflare edge, then the Cloudflare Tunnel straight to
  `http://neoburglish.default.svc.cluster.local:8080`. The path bypasses MetalLB,
  ingress-nginx, and exposure-control. LAN and Tailscale clients use the same path.
- The Tunnel route lives in `infrastructure/public-edge/helmrelease.yaml`, before the
  catch-all `http_status:404`. The proxied DNS alias is the `neoburglish-cname`
  ExternalName Service in `infrastructure/public-edge/share-hosts-cname.yaml`, owned by
  ExternalDNS in the `khzaw.dev` zone.
- There is no private Ingress or cert-manager certificate. Browsers see Cloudflare's
  edge certificate; see [edge TLS](./public-edge-and-exposure-control.md#edge-tls).
- Like the other [permanent-public sites](./public-edge-and-exposure-control.md#permanent-public-sites),
  neoburglish has no Exposure Control entry or `share-` host.

## Delivery constraints

- `sws.toml` in the source repository sends every file with
  `Cache-Control: private, no-cache`. Keep `private` because Cloudflare can otherwise
  give files a four-hour browser lifetime and pair a new engine with an old model.
- Only HTML omits `no-transform` so Cloudflare can add the zone's Web Analytics
  beacon to the converter and typing guide. The service worker requests both pages
  with `Accept: text/html` so returning visits get the same script. The Content
  Security Policy permits the beacon from `static.cloudflareinsights.com` and
  limits reporting to the site's own origin.
- Cloudflare stores none of the files, so a new version needs no purge and every first
  visit loads about 1.9 MB from the cluster through the Tunnel. `model.bin.gz` is 1.6 MB
  of that. The CPU limit of the
  [cloudflared replicas](../infrastructure/public-edge/helmrelease.yaml) sets how fast it
  arrives.
- `model.bin.gz` is served as `application/gzip` without `Content-Encoding`. The page
  accepts it packed or unpacked.

## Runtime and GitOps

- Manifests: `apps/neoburglish/`
- Flux Kustomization: `flux/kustomizations/neoburglish.yaml`, depending on `public-edge`
  and `image-automation`
- HelmRelease, Deployment, and Service: `neoburglish` in namespace `default`, chart
  `app-template`
- Image: `ghcr.io/khzaw/neoburglish`, `amd64` only, based on
  `joseluisq/static-web-server`. It is public, so neither the pod nor the Flux
  ImageRepository uses a pull secret.
- Runtime: Static Web Server on port `8080`; liveness and readiness probes call
  `GET /health`
- Security: UID/GID `1000`, read-only root filesystem, dropped capabilities,
  RuntimeDefault seccomp, and no service-account token
- Placement: `${PRIMARY_NODE_NAME}`, the cluster's `amd64` node

## Resources and replicas

One replica with a `Recreate` strategy and no HPA. A rollout has a few seconds of
downtime, as with the other public static sites.

| | CPU | Memory |
| --- | --- | --- |
| Request | `5m` | `24Mi` |
| Limit | `100m` | `96Mi` |

The image holds a Brotli and a gzip copy of each text file and of `engine.wasm`, made
when it is built, and the server only picks one. Keep `SERVER_COMPRESSION=false`:
compressing `engine.wasm` for each visitor takes over 96Mi with eight simultaneous first
visits and gets the container killed. With the prepared copies, 30 simultaneous first
visits peak at 32 MiB.

Resource Advisor reports `default/Deployment/neoburglish`, container `main`, and its
`APP_TEMPLATE_RELEASE_FILE_MAP` entry puts the release in the default apply allowlist.
No autoscaler competes with request changes. If the
[container OOM alert](./container-oom-alert.md) fires, raise the memory limit in Git.

## Image updates

The source repository's GitHub Actions workflow builds and pushes
`ghcr.io/khzaw/neoburglish:<unix-ts>-<40-hex sha>` on every push to `master`.

- Flux image automation: `infrastructure/image-automation/neoburglish-*` scans every six
  hours, selects the newest timestamp tag, and commits it to the `$imagepolicy` setter in
  `apps/neoburglish/helmrelease.yaml`.
- Renovate: an image-only package rule disables `ghcr.io/khzaw/neoburglish`; Renovate
  still tracks the `app-template` chart.
- Control Panel: the Deployments page lists neoburglish with its policy, Git, and running
  tags. `IMAGE_UPDATE_EXCLUDED_WORKLOADS` keeps the self-built image out of the Updates
  image list, as for the other image-automated sites; the chart row remains.

Promote a new image immediately with `make deploy-neoburglish` or the Deployments page.
Roll back by reverting the tag in Git, following
[static-site rollback](./static-site-deployment.md#rollback).

## Monitoring

- In Cloudflare Web Analytics, filter the `khzaw.dev` site by hostname
  `neoburglish.khzaw.dev` for visits, page views and performance. Browsers that
  block the beacon can still use the converter.
- Gatus: `neoburglish` in **Public sites** checks `https://neoburglish.khzaw.dev/` for
  HTTP 200 every two minutes, through Cloudflare and the Tunnel.
- Dynacat: a Home bookmark under Services, Personal, and a Health monitor in the Apps
  tab that checks `http://neoburglish.default.svc.cluster.local:8080/health`.
- No release watcher: the source repository publishes images, not GitHub releases.

## Secrets

Application credentials: none. The page has no login, API key, or database, and its image
is public. There is no cert-manager TLS Secret because Cloudflare terminates TLS.

## Verification

```bash
flux get kustomization neoburglish -n flux-system
flux get helmrelease neoburglish -n default
flux get image repository neoburglish -n flux-system
flux get image policy neoburglish -n flux-system
flux get image update neoburglish -n flux-system
kubectl rollout status deployment/neoburglish -n default --timeout=180s
kubectl get deployment neoburglish -n default -o jsonpath='{.spec.template.spec.containers[0].image}{"\n"}'
dig @1.1.1.1 +short neoburglish.khzaw.dev
curl -I --max-time 20 https://neoburglish.khzaw.dev/
curl -fsS --max-time 20 https://neoburglish.khzaw.dev/robots.txt
curl -fsS --max-time 20 https://neoburglish.khzaw.dev/sitemap.xml
curl -sI --max-time 20 https://neoburglish.khzaw.dev/model.bin.gz | grep -iE '^(content-|cache-control)'
```

Type `nay kaung lar` and check that the result is `နေကောင်းလား`. In a browser that
allows analytics, check the Network panel for a successful POST to `/cdn-cgi/rum`
on a first visit and after reloading.
