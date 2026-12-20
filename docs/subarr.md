---
title: Subarr
summary: Private subtitle management, SQLite and media storage, and dashboard integration.
status: active
owner: homelab
last_reviewed: 2026-12-20
---

# Subarr

Subarr manages subtitles at `subarr.khzaw.dev` over the LAN or Tailscale.

## Source And Runtime

- app: `apps/subarr/`
- Flux: `flux/kustomizations/subarr.yaml`
- service: `subarr.default.svc.cluster.local:9922`
- health: `/api/health`
- state: 2Gi `local-path` PVC at `/data`, including SQLite
- media: shared `media` PVC at `/media`

The local SQLite state makes Subarr node-affined and has no repository-defined automated backup.

## Integration

Dynacat owns the Arr Stack link, health monitor, and upstream release widget.

Subarr is not in Resource Advisor's auto-apply map.

## Verification

```bash
flux get kustomization subarr -n flux-system
kubectl get hr,pod,pvc,svc,ingress -n default | grep subarr
curl -I https://subarr.khzaw.dev/api/health
```
