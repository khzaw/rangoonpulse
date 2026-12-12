---
title: Comicarr
summary: Current Comicarr runtime, storage, BookOrbit library handoff, exposure, tuning, and credential ownership.
status: active
owner: homelab
last_reviewed: 2026-12-13
---

# Comicarr

Comicarr is the automated comic book and manga manager at `comicarr.khzaw.dev`.

## Contract

- source: `apps/comicarr/`
- Flux: `flux/kustomizations/comicarr.yaml`
- service: `comicarr.default.svc.cluster.local:8090`
- canonical hostname: `comicarr.khzaw.dev` (private ingress via `ingress-nginx`)
- health: `GET /api/health` (HTTP `200`, `{"status":"ok"}`, unauthenticated)
- placement: primary node (`amd64`)
- rollout: `Recreate`, `replicas: 1`
- HPA: `N/A` — single-writer SQLite database on an RWO `local-path` claim cannot scale horizontally
- updates: Renovate tracks `ghcr.io/frankieramirez/comicarr` semver tags and the pinned `app-template` chart
- temporary share: wired disabled-by-default as `share-comicarr.khzaw.dev` through `exposure-control` and `public-edge`

Image and resource values are authoritative in `apps/comicarr/helmrelease.yaml` and Resource Advisor policy rather than this doc.

## Storage And BookOrbit Integration

- `/config` -> `comicarr` (`2Gi` `local-path` `ReadWriteOnce`, node-affined SQLite database, `config.ini`, logs, and encryption keys; no repository-defined automated backup)
- `/downloads` -> shared `downloads` (`truenas-nvme-downloads` `ReadWriteMany`), matching SABnzbd and Transmission paths
- `/comics` -> shared `comics` (`50Gi` `truenas-nfs` `ReadWriteMany`, `subPath: comics`), mounted at `/comics` in BookOrbit
- `/manga` -> shared `comics` (`subPath: manga`), mounted at `/manga` in BookOrbit

Comicarr tags imported archives with `ComicInfo.xml` and writes them into `/comics` (and optionally `/manga`). BookOrbit exposes `/comics` as a separate `book_per_file` library so multi-issue comic series folders keep one reader entry per `.cbz`/`.cbr` issue without conflicting with the `book_per_folder` ebook library at `/books`. See [book library storage](./book-library-storage.md).

## Weekly Releases

Comicarr tries Walksoftly, Metron when configured, and ComicVine before the local [Midtown source](../apps/comicarr/midtown.py). ComicVine can lack store dates early in the week. When the current Sunday–Saturday week is still empty, Midtown's [printable shipping list](https://www.midtowncomics.com/weekly-release/home) supplies a provisional list of regular comics. The source checks the Wednesday heading, table structure and shipping dates, filters out alternate covers and reprints, and honors ignored publishers. A missing or invalid list leaves the failure visible.

Midtown has no ComicVine IDs. Its rows are for discovery and have no direct Add action. The source excludes titles matching library series because Comicarr can automatically want issues by name alone. The built-in sources still run on every scheduled refresh and replace the provisional week when they have data. Midtown never refreshes a week that already has entries.

The unprivileged `configure-hook` init container copies the image's weekly fallback module to an `emptyDir` and appends Midtown to the recognized source list. The main container mounts both modules read-only. If the image changes that declaration, the init container keeps the original fallback and logs a warning. Kustomize tracks the generated scripts ConfigMap name in the HelmRelease so changes restart Comicarr. Verify the `weekly` job under Activity → Health and inspect Releases → Industry after updates.

## Page Optimization

Scanned CBZ pages are often far larger than a screen needs (2000-4500 px tall JPEGs at 1.5-3 MB each), and BookOrbit's reader serves each page's original bytes. `apps/comicarr/optimize-comic.py`, mounted at `/scripts` from the generated `comicarr-scripts-*` ConfigMap, downscales pages taller than 2400 px and re-encodes JPEG, PNG, BMP, and TIFF pages as WebP quality 92. Quality 92 is chosen to be near visually lossless: against the source downscaled to 2400 px it scores about 86-88 on ssimulacra2, while quality 82 scored about 81. WebP's 4:2:0 chroma subsampling caps it below 90. AVIF 4:4:4 reaches about 88-90 at a similar size, but libaom encodes too slowly under Comicarr's one-CPU limit (about 4 s per page at speed 8). The conversion is lossy and targets screen reading, not e-ink devices or archival copies.

A page more than twice as tall as it is wide is a vertical-scroll strip, as in webtoons, and keeps its size. A strip is read at full width, so the height limit would only make it narrower: 800x12000 would become 160x2400. A strip is still re-encoded as WebP, unless it is longer than the 16,383 px a side that WebP can store; then it keeps its original format, and the script logs the page.

No megapixel limit excludes a page. The script converts the decoded image in place rather than copying it, and has the JPEG decoder shrink pages that are at least four times the target height before the resize filter runs, so oversized scans fit in the container's memory limit. Measured in the container, the script peaks at about 220 MiB on a 100-megapixel portrait JPEG and about 600 MiB on a landscape one, which is too short for the decoder to shrink. A strip is decoded and encoded at full size, at about 11 MiB per megapixel: a 1600x16000 strip peaks at about 280 MiB, and the largest strip WebP can store, 8191x16383, would need about 1.5 GiB. Only Pillow's decompression-bomb limit, about 179 megapixels, and WebP's side limit keep a page as it is because of its size.

- New imports: Comicarr runs the script as its post-processing extra script. Comicarr's API cannot write the `[PostProcess]` keys `enable_extra_scripts` and `extra_scripts`, so the `configure-hook` init container sets them in `config.ini` before every start. The script runs synchronously inside the Comicarr container, at about 0.5-0.8 s per page. Comicarr records the import as complete before it calls the script and never calls it again for that issue, so an archive whose run was killed stays unoptimized until the next backfill. A container OOM kill ends Comicarr and the script together.
- Existing files: run a backfill in the Comicarr container. It processes the largest archives first and can be interrupted or killed; a rerun skips finished archives and converts the rest. Runs may overlap, because each one writes its own temporary file, and a temporary file left idle for an hour is removed as the leftover of a killed run.

  ```bash
  kubectl exec -n default deploy/comicarr -- sh -c \
    'nohup gosu comicarr /opt/comicarr/.venv/bin/python3 /scripts/optimize-comic.py \
       --backfill /comics /manga --keep-originals /comics/.originals \
       > /config/comicarr/logs/optimize-backfill.log 2>&1 &'
  ```

  `--keep-originals` hard-links each replaced original into the given directory, so the old bytes stay recoverable without being copied. Delete `/comics/.originals` after verifying the results in BookOrbit. `--dry-run` lists the archives that would change and removes nothing.

Each archive keeps its page order, base entry names, and non-image entries such as `ComicInfo.xml`. The script writes to a dot-prefixed temporary file, verifies it, replaces the archive atomically, and marks it in the ZIP comment with the settings version. It syncs the temporary file every 32 MiB: written data that has not reached the NAS counts against the container's memory limit and cannot be reclaimed, so an unsynced burst of copied entries can get the container OOM-killed. A version bump alone does not redo older archives: WebP pages that need no downscaling are never re-encoded, so restore originals first to redo them from source. BookOrbit's scanner and file watcher ignore dot-prefixed files and directories, so temporary files and `.originals` never enter its catalogue. A replaced archive keeps its path, so BookOrbit treats it as a modified file of the same book.

## Tests

`apps/comicarr/tests/test_optimize_comic.py` covers page sizing, orientation, transparency, archive rewrites, killed and overlapping runs, the backfill, the import hook, and the `config.ini` setup. The tests draw every page in memory, so the repository holds no image fixtures.

`apps/comicarr/tests/test_midtown.py` checks the image's source order, date and edition filtering, preservation of saved weeks, and replacement by a built-in source using an in-memory database.

`make test-comicarr` runs both suites offline inside the image pinned in `apps/comicarr/helmrelease.yaml`. It needs Docker and `yq`. Run it before pushing a change to either script. The `Comicarr scripts` workflow runs the same target on Comicarr changes, including image updates. The tests are separate from `make validate-all` to avoid pulling the image on unrelated CI runs.

## Credentials And TLS

- `default/comicarr-admin-secret`: SOPS-encrypted operator record of the initial Comicarr administrator login (`USERNAME`, `PASSWORD`) configured during first-run setup; Comicarr persists its hashed admin account, encryption keys, and provider API keys (ComicVine, Prowlarr, SABnzbd, optional Metron) inside `/config/comicarr/`.
- managed TLS: cert-manager `Certificate` and Secret `default/comicarr-tls` issued by `letsencrypt-prod` for `comicarr.khzaw.dev`.

## Integration

- Flux: `flux/kustomizations/comicarr.yaml`
- Dynacat: Arr Stack bookmark, Health monitors, and `frankieramirez/comicarr` release watcher
- Gatus: `Media automation` check against `https://comicarr.khzaw.dev/api/health`
- exposure-control and public-edge: `comicarr` catalog entry, Tunnel route, and `share-comicarr-cname` alias (disabled by default)
- Resource Advisor: `comicarr` mapped to `apps/comicarr/helmrelease.yaml` in `infrastructure/resource-advisor/advisor.py`

## Verification

```bash
flux get kustomizations -n flux-system | grep -E 'comicarr|bookorbit|infra-storage-media|public-edge|exposure-control'
kubectl get hr,pod,pvc,ingress,certificate -n default | grep comicarr
curl -fsS --max-time 20 https://comicarr.khzaw.dev/api/health
```
