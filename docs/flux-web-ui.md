---
title: Flux Operator Web UI
summary: Current private and temporary-share access, source ownership, controller-manifest caveat, and verification.
status: active
owner: homelab
last_reviewed: 2026-12-19
---

# Flux Operator Web UI

`fluxui.khzaw.dev` exposes the ControlPlane Flux Operator UI for Flux sources, Kustomizations, HelmReleases, and controller status.

## Source Of Truth

- Helm source: `flux/repositories/controlplaneio-fluxcd.yaml`
- release: `infrastructure/flux-operator/helmrelease.yaml`
- Flux: `flux/kustomizations/flux-operator.yaml`
- dashboard link: `apps/dynacat/helmrelease.yaml`

Chart versions are authoritative in the HelmRelease.

## Access

The canonical hostname uses the private ingress path and is intended for LAN or Tailscale clients. It has no temporary share; see the [private-only list](./public-edge-and-exposure-control.md#temporary-shares).

## Flux Controller Manifest

`flux/flux-system/gotk-components.yaml` contains the six controllers, CRDs and
shared resources from Flux `v2.10.2`. The image reflector uses the default Flux
artifact storage backend for its tag cache on the `/data` emptyDir. Replacing its
pod triggers a registry rescan.

The root Kustomization reconciles `./flux` and omits the nested `flux/flux-system/`
directory. Publishing a new controller manifest therefore requires a separate
operator apply. The Flux Operator provides the UI. There is no FluxInstance
managing controller versions.

Controller CPU requests are explicit in the generated manifest: `20m` for source,
Kustomize, and Helm; `10m` for notification and image automation; and `50m` for
the image reflector. All retain their `1000m` CPU burst limits and existing memory
settings. Preserve these requests when regenerating the manifest. Resource
changes use the published-manifest operator workflow below; apply and verify one
controller Deployment at a time.

### Regeneration

Regenerate the distribution with the matching Flux CLI and both image components.

```bash
flux install --version=v2.10.2 \
  --components-extra=image-reflector-controller,image-automation-controller \
  --export > /tmp/flux-base.yaml
```

Restore the CPU requests above and the header link to this guide before
replacing the tracked manifest. Compare the render with both Git and live state.

### Controller upgrades

1. Check the target release notes, Kubernetes compatibility, [controller version skew](https://fluxcd.io/flux/releases/#supported-releases) and image support for both node architectures.
2. Check manifests with `flux migrate -f <path> --dry-run`. Run `flux migrate` on the cluster and verify every Flux CRD's `status.storedVersions` against the new schemas before removing any API version.
3. Regenerate the manifest, inspect the rendered diff, run [capacity checks](./cpu-headroom-validation.md) and a server-side dry run, then run `make validate-all`.
4. Publish the reviewed changes. Before replacing the scanner pod, [pause the image automation Kustomization and its eight writers](./dependency-updates-renovate-and-flux-image-automation.md#scanner-storage-and-upgrades).
5. Apply the affected objects from the published `gotk-components.yaml` using the verified cluster context. Leave `gotk-sync.yaml` alone. The source controller uses `Recreate`, so allow time for its artifact cache to refill.
6. Verify the controller rollouts and image digests. Run `flux migrate` again for any new storage versions and check `flux check`, Kustomizations and HelmReleases.
7. Verify fresh registry scans and selected tags against Git before restoring the previous suspension states. Check each writer, compare steady-state cAdvisor CPU windows, test service endpoints and remove temporary renders.

## Verification

```bash
flux get kustomization flux-operator -n flux-system
kubectl get hr flux-operator -n flux-system
kubectl rollout status deployment/flux-operator -n flux-system --timeout=180s
kubectl get ingress,certificate -n flux-system
flux version
curl -Ik https://fluxui.khzaw.dev/
```
