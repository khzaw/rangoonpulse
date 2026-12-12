---
title: Live TV Services
summary: Current Nodecast TV and Tunarr deployment, storage, hardware access, and exposure contracts.
status: active
owner: homelab
last_reviewed: 2026-12-12
---

# Live TV Services

## Active Services

### Nodecast TV

- source: `apps/nodecast-tv/`
- state: node-local SQLite
- hardware: `/dev/dri` access for media acceleration
- security exception: privileged/container device access required by the workload

The local SQLite choice gives predictable latency but makes the service node-affined. No repository-defined automated backup exists.

### Tunarr

- source: `apps/tunarr/`
- state: `truenas-nfs`
- hardware: Intel VAAPI through `/dev/dri`
- security exception: privileged/container device access required by media processing
- temporary public share: fully wired through exposure-control and public-edge

Tunarr's NFS-backed application state is relocatable, but active media processing still depends on compatible node hardware.

The `tunarr` claim at `/root/.local/share/tunarr` holds the database, channel
lineups, search index and completed Meilisearch snapshots. Two memory-backed
`emptyDir` volumes hold disposable files and count against the 4 GiB container
limit. Meilisearch stages an **uncompressed** copy of the index and task database
in `/tmp` (1536 MiB) every four hours. FFmpeg writes HLS playlists and segments
to `/root/.local/share/tunarr/streams` (384 MiB). Keep these budgets separate so
streaming cannot exhaust snapshot space.

Verify both mounts with `df -Th` inside the pod. During a snapshot, check peak
`/tmp` usage and confirm `ms-snapshots/data.ms.snapshot` advances on NFS.
Size scratch for the uncompressed contents (`gzip -l` on the snapshot), allowing
for growth and concurrent playback. Verify a channel serves a playlist and a
playable segment. For NVMe writes, filter `container_fs_writes_bytes_total` to
`device="/dev/nvme0n1",container!=""` to avoid counting the parent pod twice.

The HelmRelease bounds the embedded Meilisearch indexer to one thread and a
`512Mb` indexing-memory budget, with reduced-memory indexing enabled. Library
search remains available; scans and indexing may take longer. The indexing budget
is not a hard limit on Meilisearch or the whole pod: search queries, runtime
allocations, and memory-mapped index pages can use additional memory. Keep the
pod's resource limits separate from these indexing controls.

After changing these settings, inspect the Meilisearch process for
`--max-indexing-memory 512Mb`, `--max-indexing-threads 1`, and
`--experimental-reduce-indexing-memory-usage`. Verify library search and channel
inventory after startup; compare resource usage over representative indexing work
rather than treating a fresh process's lower memory as a sustained saving.

## Inventory

Use `flux/kustomization.yaml` to determine which workloads are desired state. A source directory or advisor mapping alone does not register a service with Flux.

## Verification

```bash
flux get kustomizations -n flux-system | grep -E 'nodecast|tunarr'
kubectl get pod,pvc,svc,ingress -n default | grep -E 'nodecast|tunarr'
```

Verify both services' reconciliation, persistent mounts, and hardware-accelerated playback.
