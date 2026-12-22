---
title: Travel Center
summary: Current control-panel travel readiness probes, source files, limitations, and verification.
status: active
owner: homelab
last_reviewed: 2026-12-23
---

# Travel Center

The Travel tab at `controlpanel.khzaw.dev/#travel` summarizes remote-readiness signals. The API is `GET /api/travel`.

## Source Of Truth

- target configuration: `apps/exposure-control/travel.json`
- backend: `apps/exposure-control/server.js`
- frontend: `renderTravel` in `apps/exposure-control/app.js`, `gates` in `looks.js`, and block 9 of `looks.css`
- RBAC/runtime: `apps/exposure-control/rbac.yaml` and `helmrelease.yaml`

## What It Checks

The backend probes configured private/public endpoints, reads Tailscale Connector status, reports Transmission routing state, and summarizes temporary shares.

The configured target list is authoritative in `travel.json`; do not duplicate it into this doc.

Current limitation: the Connector itself advertises `${IRIS_VIP}/32`, but the Travel expected-route list does not include that route. Travel readiness can therefore be green without proving the Iris/Athena dedicated edge route. Check the Connector directly when those hosts matter.

## Reading The Page

The page is an airport sign over numbered gates, sized to fit one screen. The sign has four plates: the private path, the exit node, the Transmission route, and the number of public shares. The route plate switches between Direct and VPN after a confirmation. Close all appears when something is public; it closes temporary shares and leaves agent hosts on. The path plate counts the targets that answered when some did not, and its tooltip gives the advertised routes and the Connector.

Every target in `travel.json` is a gate, numbered in one run across the bundles. The number keys `1` to `9` open the first nine. A plate or gate that fails turns red and says why: a gate shows the unexpected HTTP status or the connection error. The page leaves out the API's `notes`: the `info` ones never change, and the sign already shows what the `warn` ones report.

## Verification

URL fragments are browser-side and are not sent in HTTP requests. `curl ...#travel` only tests the root page. Probe the API instead:

```bash
curl -s https://controlpanel.khzaw.dev/api/travel | jq
kubectl get connector homelab-subnet-router -o yaml
kubectl get pods -n tailscale -o wide
```

For remote acceptance, test from an actual tailnet client rather than only from inside the cluster.

If private access and NFS fail after Tailscale changes, verify the Connector routes and keep TrueNAS Tailscale Accept Routes disabled.
