---
title: Live TV Services
summary: Current Nodecast TV and Tunarr deployment, storage, hardware access, and exposure contracts.
status: active
owner: homelab
last_reviewed: 2026-12-25
---

# Live TV Services

## Active Services

### Nodecast TV

- source: `apps/nodecast-tv/`
- state: node-local SQLite
- hardware: `/dev/dri` access for media acceleration
- security exception: privileged/container device access required by the workload

The local SQLite choice gives predictable latency but makes the service node-affined. No repository-defined automated backup exists.

Nodecast's bundled Intel driver can encode H.264 but lacks the video processing
entry point used by FFmpeg's `scale_vaapi` filter. The `intel-media` init
container copies the full iHD driver and three matching libraries from a
digest-pinned Tunarr image into a 64 MiB memory volume. The main container
mounts it read-only. The Tunarr service can be offline during startup.
When changing either image, check `vainfo` for `VAEntrypointVideoProc` and
transcode a 1080p segment to 720p with hardware decoding, scaling and H.264
encoding. A test that skips scaling can pass with the limited driver.

### Tunarr

- source: `apps/tunarr/`
- state: `truenas-nfs`
- hardware: Intel VAAPI through `/dev/dri`
- security exception: privileged/container device access required by media processing
- temporary public share: fully wired through exposure-control and public-edge

Tunarr's NFS-backed application state is relocatable, but active media processing still depends on compatible node hardware.

Set Tunarr's FFmpeg executable to `/opt/tunarr-ffmpeg/ffmpeg` in its persistent
FFmpeg settings. The HelmRelease mounts this wrapper from a ConfigMap. It sets
the image subtitle canvas before decoding when the VA-API filter graph pads
cropped video to 1920×1080 and uploads subtitles for a hardware overlay.
This applies whether the subtitle upload feeds the overlay directly or
passes through `scale_vaapi` first. A PGS subtitle can reveal its 1080p
canvas after `hwupload` has allocated a surface using the video dimensions.
The size change then fails with error `-22`.
When upgrading Tunarr, check that the real binary is still at
`/usr/local/bin/ffmpeg` and test a cropped movie with image subtitles as well
as a channel without subtitles. Check for advancing segments and new FFmpeg
error logs. Tunarr can serve a playable error screen after a transcode fails.

Mount the `tunarr` claim at `/config/tunarr` and set `TUNARR_DATABASE_PATH`
to that same path. The container entrypoint sets ownership for UID/GID
`1000:1000` there before starting the server. Without an explicit path the
server can create an empty database under `$HOME/.local/share/tunarr`.
Keep the saved XMLTV output at `/config/tunarr/xmltv.xml` and the log directory
at `/config/tunarr/logs`. Readiness waits for the channel API. The
[Gatus check](./gatus.md#checks) also requires a nonempty channel list.
Tunarr trusts forwarded headers from the pod CIDR so playlists requested
through HTTPS ingress contain HTTPS stream URLs.

The claim holds the database, channel lineups, search index and completed
Meilisearch snapshots. Two memory-backed `emptyDir` volumes hold disposable
files and count against the 4 GiB container
limit. Meilisearch stages an **uncompressed** copy of the index and task database
in `/tmp` (1536 MiB) every four hours. FFmpeg writes HLS playlists and segments
to `/config/tunarr/streams` (384 MiB). Keep these budgets separate so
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

## Intel hardware acceleration

Jellyfin, Nodecast TV and Tunarr share the primary node's Intel UHD 630.
For a Talos OS upgrade, preserve the primary node's [Image Factory](https://factory.talos.dev/)
metal installer extensions `siderolabs/i915`, `siderolabs/mei`,
`siderolabs/intel-ucode` and `siderolabs/iscsi-tools`. Keep the private
control-plane install image and the image passed to `talosctl upgrade`
aligned. A plain installer drops the GPU driver even when the pods still
mount `/dev/dri`.

Check the active revision in `/proc/cpuinfo` and the early boot messages
with `talosctl dmesg | grep 'microcode:'`. The revision can match the
previous boot even when the kernel applied a newer revision than the
firmware supplied. Look for `Updated early from` and `Current revision`.

After boot, verify `talosctl get extensions`, then check for the character
device `/dev/dri/renderD128` inside all three pods. The [Gatus check](./gatus.md#checks)
runs `vainfo` through Tunarr every minute. Follow it with an actual H.264
VA-API encode as the application user and decode a segment from a normal
Tunarr HLS playlist. Tunarr discovers render nodes on startup. Restart it
if the device appeared after the process started.

Jellyfin uses VA-API on the same render node. Keep AV1 hardware decoding and
both Intel low-power encoders disabled. Low-power H.264 lacks bitrate control
with this firmware configuration. Standard H.264 and HEVC encoding work.
Wait for Jellyfin's `/health` to return `Healthy` before running commands as
`abc`. An active process can prevent the image from assigning UID 1000 at startup.

Keep **VPP tone mapping** enabled in Jellyfin under Dashboard > Playback >
Transcoding. The setting lives in `/config/encoding.xml` on the `jellyfin` PVC,
not in Git, so enable it again after rebuilding that volume. The image has no
Intel OpenCL runtime, and without VPP every HDR to SDR conversion fails,
including trickplay thumbnails. VPP needs an HDR10 base layer. Dolby Vision
profile 5 files still direct play on supported devices but cannot be converted.

Tunarr's HLS Direct v2 can bypass acceleration temporarily when clients can
decode the source formats. Verify that the master playlist lists a playable
variant.

## Inventory

Use `flux/kustomization.yaml` to determine which workloads are desired state. A source directory or advisor mapping alone does not register a service with Flux.

## Verification

```bash
flux get kustomizations -n flux-system | grep -E 'nodecast|tunarr'
kubectl get pod,pvc,svc,ingress -n default | grep -E 'nodecast|tunarr'
```

Verify both services' reconciliation, persistent mounts, and hardware-accelerated playback.
