---
title: Documentation Site
summary: Starlight documentation portal built from docs/ and served at rangoonpulse.khzaw.dev/docs/.
status: active
owner: homelab
last_reviewed: 2026-12-20
---

# Documentation Site

The public [documentation site](https://rangoonpulse.khzaw.dev/docs/) serves
the Markdown guides in `docs/` without authentication. It shares its hostname
with the private [Dynacat dashboard](./dashboards-dynacat.md).

## Source And Sync Pipeline

`docs/` remains the single source of truth for GitHub browsing, agent sessions, and `make check-docs`. `docs-site/` renders it without moving or restructuring any file in `docs/`:

- `docs-site/scripts/sync-docs.mjs`: reads tracked Markdown and diagram images from `docs/`, maps existing `title`, `summary`, and `last_reviewed` frontmatter (plus Git commit dates when available), rewrites local doc and repository links, copies diagram images into the build output, and generates `src/generated/sidebar.json` from the section order in [`docs/README.md`](./README.md).
- `docs-site/astro.config.mjs`: configures Astro + Starlight with `base: "/docs"`, Pagefind full-text search, rangoonpulse styling (`docs-site/src/styles/rangoonpulse.css`), and `starlight-links-validator` to fail builds on broken internal links or anchors.
- `docs-site/Dockerfile` and `docs-site/nginx.conf`: builds the static bundle once on `$BUILDPLATFORM` and packages it into a multi-architecture `nginxinc/nginx-unprivileged` image serving `/docs/`, `/healthz`, and a `/` to `/docs/` redirect.

Local development and build commands:

```bash
make docs-dev    # live sync from docs/ + Astro dev server
make docs-build  # sync docs/, build dist/, and validate internal links
```

## GitOps, Ingress, And Image Promotion

- Application manifests: `apps/docs/helmrelease.yaml` and `apps/docs/kustomization.yaml`
- Flux Kustomization: `flux/kustomizations/docs.yaml` (depends on `ingress-nginx` and `dynacat`)
- CI image workflow: `.github/workflows/docs-site.yaml` builds on pull requests and publishes `ghcr.io/khzaw/rangoonpulse-docs:<unix_ts>-<sha>` on pushes to `master` touching `docs/**` or `docs-site/**`
- Flux image automation: `infrastructure/image-automation/docs-*` scans GHCR every hour and commits tag updates back to `apps/docs/helmrelease.yaml`
- Renovate (`renovate.json`): tracks the `app-template` chart and `docs-site/Dockerfile` base images while leaving `ghcr.io/khzaw/rangoonpulse-docs` to Flux image automation

To promote a newly built docs image immediately:

```bash
make deploy-docs
```

The same deployment action is available at `controlpanel.khzaw.dev/#deploy`.

### Shared Hostname Contract

| Resolver | Destination | Accessible paths |
|---|---|---|
| Public DNS, including cluster DNS | Cloudflare Tunnel | `/docs` redirects to `/docs/`. The docs, assets and search index load under that prefix. Other paths return 404. |
| LAN or Tailscale using AdGuard | Private ingress VIP | `/docs` and its descendants go to the docs Service. Dynacat serves `/` and `/api/*`. |

`public-edge/rangoonpulse-cname` owns the proxied ExternalDNS record.
The [Tunnel rule](./public-edge-and-exposure-control.md#permanent-public-sites)
targets the static Service directly. Keep assets under `/docs/` and never
point the Tunnel at the shared private ingress.

Both private Ingresses use `dynacat-tls`, managed by `apps/dynacat`.
Keep ExternalDNS annotations off both Ingresses and cert-manager annotations
off the docs Ingress. [AdGuard](./adguard-dns-stack-overview.md) handles the
private DNS answer. A browser using public DNS gets the public view even on LAN.

## Exposure, Resources, And Credentials

- **Public access**: the docs path is permanent and independent of temporary share state.
- **Placement and scaling**: pinned to `${UTILITY_NODE_NAME}` with `RollingUpdate` (`maxSurge: 1`, `maxUnavailable: 0`), `readOnlyRootFilesystem: true`, bounded `emptyDir` mounts at `/tmp` and `/var/cache/nginx`, requests `25m` CPU / `64Mi` memory, and limits `100m` CPU / `128Mi` memory. One static nginx replica serves both paths without an HPA.
- **Resource Advisor**: registered in `APP_TEMPLATE_RELEASE_FILE_MAP` in `infrastructure/resource-advisor/advisor.py`.
- **Application credentials**: none. The app serves static documentation from a public GHCR image.
- **Managed TLS metadata**: reuses cert-manager Certificate `dynacat-tls` (`default` namespace, `letsencrypt-prod` issuer, owned by `apps/dynacat/certificate.yaml`).

## Verification

```bash
flux get kustomization docs -n flux-system
kubectl get helmrelease docs -n default
kubectl rollout status deployment/docs -n default --timeout=180s
host=rangoonpulse.khzaw.dev
edge=$(dig @1.1.1.1 +short "$host" A | head -1)
private=$(dig @10.0.0.233 +short "$host" A | head -1)
# Expect 200, 404, 404 on the public edge and three 200s on private ingress.
for ip in "$edge" "$private"; do
  for path in /docs/ / /api/healthz; do
    curl -sS --resolve "$host:443:$ip" -o /dev/null \
      -w '%{remote_ip} %{url_effective} %{http_code}\n' "https://$host$path"
  done
done
```
