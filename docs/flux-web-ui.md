---
title: Flux Operator Web UI
summary: Private UI access, Renovate ownership, controller upgrades and verification.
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

Renovate tracks `fluxcd/flux2` in [gotk-components.yaml](../flux/flux-system/controllers/gotk-components.yaml).
The generated header identifies the distribution version and lists all six
controllers. Keep the version and component lines adjacent so Renovate includes
both image controllers when it regenerates the file.

The [controller Kustomization](../flux/flux-system/controllers/kustomization.yaml)
sets CPU requests to `20m` each for source, Kustomize and Helm, `10m` each for
notification and image automation, and `50m` for the image reflector. Applying
the raw export would replace these requests with upstream defaults. The parent
directory also includes `gotk-sync.yaml`, which configures Git synchronization.

The root Kustomization reconciles `./flux` and omits `flux/flux-system/`. Merging
a Renovate PR publishes the distribution for a separate operator rollout. The
Flux Operator provides the UI. There is no FluxInstance managing controllers.

### Regeneration

Renovate replaces the entire export. The same command works locally with
the target release's Flux CLI.

```bash
flux install --export \
  --components-extra=image-reflector-controller,image-automation-controller \
  > flux/flux-system/controllers/gotk-components.yaml
```

CI compares changed exports with the matching release's CLI output.
`make validate-all` checks the headers, rendered version labels, six controller
CPU requests and separation of controller updates from Git synchronization.

### Controller upgrades

1. Review the PR and release notes for Kubernetes compatibility, [controller version skew](https://fluxcd.io/flux/releases/#supported-releases), RBAC changes, CRD migrations and support for both node architectures.
2. Check manifests with `flux migrate -f <path> --dry-run`. Follow upstream migration instructions and inspect each CRD's `status.storedVersions`. Run `flux migrate` on the cluster before removing deprecated API versions.
3. Using the verified cluster context, review the controller render and live diff, run [capacity checks](./cpu-headroom-validation.md) and validate the candidate. A diff exit code of 1 means there are changes to review.

   ```bash
   kubectl kustomize flux/flux-system/controllers > /tmp/flux-controllers.yaml
   kubectl diff -f /tmp/flux-controllers.yaml
   kubectl apply --dry-run=server -f /tmp/flux-controllers.yaml
   make check-capacity FILE=/tmp/flux-controllers.yaml
   make validate-all
   ```

4. Merge the reviewed PR manually. From the published revision, confirm the controller render matches the reviewed one. Before replacing the scanner pod, [pause the image automation Kustomization and its eight writers](./dependency-updates-renovate-and-flux-image-automation.md#scanner-storage-and-upgrades). The scanner rebuilds its tag cache on the `/data` emptyDir.
5. Apply the published controller bundle with `kubectl apply -k flux/flux-system/controllers`. For resource-only adjustments, apply and verify one affected Deployment at a time. The source controller uses `Recreate`, so allow time for its artifact cache to refill.
6. Verify controller rollouts and image digests. Run `flux migrate` again for any new storage versions and check `flux check`, Kustomizations and HelmReleases.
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
