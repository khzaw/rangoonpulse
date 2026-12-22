---
title: neoburglish
summary: Permanently public page for typing Burmese in Latin letters, its Tunnel route, image promotion, and resource limits.
status: active
owner: homelab
last_reviewed: 2026-12-22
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

- The page's Content Security Policy allows scripts and connections from its own origin
  only. A script that Cloudflare adds to the page is blocked by the browser.
- `model.bin.gz` is served as `application/gzip` without `Content-Encoding`. The page
  accepts it packed or unpacked.
- File names stay the same between versions, so every file is sent with
  `Cache-Control: no-cache` and browsers check for a newer one. A new version needs no
  Cloudflare purge.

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

A first visit loads about 1.9 MB, of which `model.bin.gz` is 1.6 MB. The server idles at
about 12 MiB RSS and compresses text and `engine.wasm` on each request, which is where
its memory goes. With these limits, 30 simultaneous first visits peaked at 65 MiB.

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
curl -sI --max-time 20 https://neoburglish.khzaw.dev/model.bin.gz | grep -i '^content-'
```

Open the page and type `nay kaung lar`; the result is `နေကောင်းလား`. A 200 response does
not prove that the engine and its model load.
