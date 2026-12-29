---
title: Public Edge and Exposure Control
summary: Current permanent-public and temporary-share routing, ownership, state, and emergency controls.
status: active
owner: homelab
last_reviewed: 2026-12-29
---

# Public Edge and Exposure Control

## Ownership

The public edge is split deliberately:

- `infrastructure/public-edge/helmrelease.yaml`: Cloudflare Tunnel process and hostname-to-origin routes
- `infrastructure/public-edge/share-hosts-cname.yaml`: proxied public DNS aliases
- `apps/exposure-control/services.json`: services the cockpit can target
- `apps/exposure-control/helmrelease.yaml`: control-plane runtime, persistence, ingress, and configuration
- `apps/exposure-control/exposure-core.js`: share transitions, effective state, expiry, authentication policy, and audit events
- `apps/exposure-control/server.js`: state persistence, HTTP APIs, expiry scheduling, auth-presence enforcement, rate limiting, and proxying
- `apps/exposure-control/exposure-client.js`: cockpit API client
- `apps/exposure-control/cli/`: native Rust `exposure` command and its container build

There is no `PublicExposure` CRD or separate exposure controller. Public routes and DNS are static GitOps inventory. Exposure-control owns runtime enabled/disabled state.

## Tunnel Availability

cloudflared runs two replicas of the same Tunnel, one per node, enforced by required pod anti-affinity. Each replica holds four outbound connections to Cloudflare, and Cloudflare sends requests over the connections that are up, so the public edge survives the loss of one node or of that node's uplink. Replicas provide failover only; Cloudflare does not balance or steer between them.

- Readiness follows `/ready` on the metrics port and reports whether the replica has at least one edge connection. `READY 0/1` means that replica carries no traffic and the other one does.
- A rollout replaces one replica at a time and waits for the new one to connect. Anti-affinity leaves no node for a surge pod, so the strategy is `maxSurge: 0` with `maxUnavailable: 1`.
- While a node is down, its replica stays Pending and a rollout cannot finish. The surviving replica keeps serving the routes it started with. To apply a route change before the node returns, set `replicas: 1` until it does.
- The replicas protect the Tunnel, not the origins. A request still fails while its origin Service has no ready endpoint, and every share depends on the single exposure-control pod.

## Permanent-Public Sites

The Tunnel routes the `khzaw.dev` apex, Blog, MMCal, Rangoon Mapper, [neoburglish](./neoburglish.md), Erica Knight, and [lofi radio](./lofi.md) hostnames directly to their in-cluster services. These paths bypass exposure-control.

On `rangoonpulse.khzaw.dev`, the Tunnel matches only `^/docs(/|$)` and sends
the original path to the static [docs Service](./docs-site.md). The final
`http_status:404` handles all other paths, including `/` and `/api/healthz`.
Keep this route pointed directly at the docs Service. The shared private
ingress also serves Dynacat and must never be the public origin.

Permanent-public DNS aliases are declared in `share-hosts-cname.yaml`. Cloudflare redirect, Access, WAF, and cache policies not represented in this repository must be verified in Cloudflare separately.

## Edge TLS

Browsers see Cloudflare's edge certificate, not the cluster's cert-manager certificates. Both zones (`khzaw.dev`, `ericaknight.me`) are set outside Git:

- Minimum TLS version is `1.2`; TLS 1.3 is on. Read or change it with `cf zones settings get min_tls_version --zone <zone>`.
- Edge certificates come from Universal SSL. On the Free plan Cloudflare picks the issuing CA (currently Google Trust Services, intermediate `WE1`). Choosing a CA requires the paid Advanced Certificate Manager.
- Chrome plans to stop trusting chains with an ECDSA P-256 CA key on 2027-03-15. `WE1` is P-256. Before that date, confirm with `openssl s_client -connect khzaw.dev:443 -servername khzaw.dev -showcerts` that Cloudflare has moved the edge chain off `WE1`. Remove this item once it has.
- LAN hosts use cert-manager's `letsencrypt-prod` RSA chain, which has no P-256 CA key.

## Temporary Shares

Temporary sharing is opt-in per service. [Onboarding](./service-onboarding.md#private-access-and-optional-temporary-shares) leaves new services private with no share host. Add a share only when requested for that service and leave it disabled by default.

A temporary share follows:

```text
share host -> Cloudflare -> Tunnel -> exposure-control -> target Service
```

A service is fully share-wired only when all three current inventories agree:

1. `apps/exposure-control/services.json`
2. `infrastructure/public-edge/helmrelease.yaml`
3. `infrastructure/public-edge/share-hosts-cname.yaml`

`iris` and `athena` appear in the catalog without matching public Tunnel routes or DNS aliases.

Private-only services include Audiobookshelf, Flux UI, Gatus, Immich, Jackett, Jellyfin, Norish, Open Net Worth, Radarr, Shelfmark, Sonarr, Speedtest, Subarr, and Tracerr.

Blog, MMCal, Rangoon Mapper, neoburglish, Erica Knight, lofi radio, and the Rangoonpulse docs use permanent public routes and have no temporary shares.

`actual` uses the dedicated `actual-agent.khzaw.dev` host for API clients that hold a Cloudflare Access service token. Its catalog entry sets `"kind": "agent"`, which marks a standing machine endpoint rather than a temporary share: the cockpit shows it under Agent access instead of the service list, and share counts and travel posture leave it out. Entries without `kind` are shares; any other value fails startup. See [service-token hosts](./share-host-authentication.md#service-token-hosts).

## Runtime State

Exposure-control stores enabled state and audit data on its PVC. Shares support bounded expiry and an explicit until-disabled mode. The normal quick preset defaults to one hour. A live share can be extended, given a new expiry, or switched between auth modes without closing it; each snapshot reports `openedAt`, the start of the current public window, which such edits keep.

Authentication mode is per service/share. The backend fallback is Cloudflare Access, while the operator UI may present `none` as the selectable default. In `cloudflare-access` mode the backend verifies the Access token's signature, issuer, expiry, and optional per-service audience against `CF_ACCESS_TEAM_DOMAIN`; while that is unset, those shares reject every request. The [share-host authentication contract](./share-host-authentication.md) owns the details.

State lives at `/data/state.json`; the append-only audit stream is `/data/audit.json`. `GET /api/audit` returns the latest 100 entries newest first. Recognized share hosts proxy target application paths including `/api/*`, preserving request bodies and `Content-Length`. Exposure-control's own APIs are restricted to the control-panel host.

The core has no HTTP, filesystem, or Kubernetes dependency. The server supplies persistence, audit delivery, hostname configuration, and a clock; the proxy, API, startup recovery, and periodic reconciler use the same core policy. The GUI and Rust CLI call the same private HTTP API. The CLI never reads or writes the server's state files directly.

Enable requests accept numeric `hours` from `0.25` to `24` in 15-minute increments, or `null` for until disabled. Omitted duration and authentication use server/catalog defaults; invalid explicit values return `400` instead of being silently clamped or replaced. Existing valid GUI requests and persisted state retain their behavior.

`POST /api/services/<id>/update` edits a share that is public right now and takes at least one of: `hours` (a new expiry counted from now, same rules as enable, `null` for until disabled), `extendHours` (`0.25` to `24` in 15-minute steps added to the current expiry), and `authMode`. `hours` and `extendHours` are mutually exclusive. A share that is off or already past its expiry returns `409` and is never reopened, as does extending a share with no expiry; invalid values return `400`. Each edit appends an `update` audit entry with the requested change and the resulting `expiresAt`. The CLI has no update command; its `enable` on a live share starts a new window instead.

## Command Line

The [Exposure CLI guide](./exposure-cli.md) covers kubectl access without a checkout, all commands and defaults, JSON scripting, local execution, and troubleshooting. The CLI is a compiled Rust binary that uses the same private API and core as the GUI.

## CLI Image Delivery

An init container copies the binary from the pinned `ghcr.io/khzaw/exposure-cli` image into an ephemeral volume. The application container mounts it read-only at `/usr/local/bin/exposure` and sets `EXPOSURE_CONTROL_URL` to the loopback API. The CLI runs only when invoked; there is no continuously running CLI sidecar.

`.github/workflows/exposure-cli.yaml` runs Rust tests and builds the CLI image natively for Linux AMD64 and ARM64, then publishes a combined `sha-<commit>` manifest to GHCR. The workflow runs for CLI/build changes on master, validates pull requests without publishing, and supports manual dispatch. Promote a successful build by pinning its tag and manifest digest in the HelmRelease's `cli` init container. Renovate owns Cargo dependencies, the Rust toolchain, and Dockerfile bases; the deployed CLI image pin is promoted explicitly through Git.

The init container uses `default/ghcr-pull-secret` for registry access. The Node server image and ConfigMap-delivered GUI/core keep their existing ownership. `make validate-all` runs Rust formatting, Clippy, Rust tests, and the Rust CLI against a disposable Node backend to check GUI/CLI state, expiry, authentication, audit, and restart behavior. `EXPOSURE_CLI_BIN` can select a separately built native binary for that integration test.

## Operator Cockpit

The private [Control Panel](https://controlpanel.khzaw.dev/) combines shares, Transmission mode, image/chart updates, deploy requests, managed Jobs, Secrets, travel checks, [Pulse telemetry](./controlpanel-pulse.md), the [Activity timeline](./controlpanel-activity.md), and [Tuning](./resource-advisor.md). Resource Advisor remains a separate backend: `GET /api/tuning` proxies its report and preflight.

Overview is the default route. The navigation is one line of text naming all ten pages, with Search and the theme. It runs along the top, or along the bottom edge when the window is 700 CSS pixels wide or less, where it scrolls sideways and keeps the current name in view. At 820 pixels or less the theme button gives way to the command palette. The bar steps aside for text entry on touch screens. The theme button cycles between Auto, the opposite of the theme on screen, and the other. Pages and themes change behind a sheet of the page's own colour (`behindSheet` in `fx.js`) and not in a view transition, whose snapshots a browser may draw lower than the page. Both `#transmission` and `#audit` still open their targets on Public access (`#exposure`).

Overview counts checks that need attention across nodes, travel, the Transmission route, the advisor and DNS, and its headline takes the colour of the worst one. A check that is only "ready" or "live" stays off the page. The day and the time in Singapore stand small in the corner across from the headline, or on a line over it when the screen is upright. The numerals are single strokes that bend from one into the next (`bend` in `looks.js`), and a numeral that changes lights up. Opening the page unfolds them from dashes. The time is part of the refresh button, which also shows how old the data is once that is more than two minutes. The four [Pulse](./controlpanel-pulse.md) readings link to their history. The digest lists updates, what is public and proposed tuning changes. A missing preflight shows no preview.

The DNS link shows Cloudflare record usage against the base zone's quota. `GET /api/dns-usage` caches results for ten minutes. Usage turns amber at 80% and red at 95%. The client marks stale or unavailable readings and hides the link when the `exposure-control-cloudflare` token is unconfigured.

The command palette (`Cmd/Ctrl+K` or `/`) reaches every page, each share row, theme modes, and the same actions as the page buttons. It adds no capability: destructive actions keep their confirmation, and anything without one on the page has none in the palette.

Updates, Tuning and Secrets have a Clear search button. Escape in a search field also clears its text. Both keep focus in the field and preserve the other filters. In the command palette, Clear resets the results and Escape closes the palette.

[Updates](./dependency-updates-renovate-and-flux-image-automation.md#control-panel-updates) sets each new version as large as the window allows. Its search and its Images and Charts switch filter the Tracked index at the foot of the page. Jobs, Deployments and Secrets fetch their inventories on first entry, independently of the dashboard. Each list shows placeholders during its first request and keeps its contents visible while refreshing. The tuning policy and reports are expandable.

Deployments is a lit sign over a wall of cards. The sign names each site by the part of its address that tells it apart: the path if there is one, else the subdomain, else the whole domain. Each name links to the site. The newest build is in coral, and a site that is not ready has its cell unlit. Cards carry the full address, the short commit and the image's age, with the build time and full tag on hover. A newer image selected by the policy appears beside the commit and colours the card's Deploy button. A ready site shows only the build unless the card has a deploy result. While Flux waits for dependencies or Helm rolls out a build, the card shows progress and disables duplicate requests. The visible page checks all pending cards together every ten seconds for up to five minutes. Refresh checks the status again without requesting another deploy. A tracked build shows Ready when the selected tag matches the HelmRelease and both Flux and Helm report readiness for their current generations. The sign's typeface is fetched only for the characters in its `text=` parameter in `index.html`; add any new character there.

Jobs is a 24-hour dial in Singapore time with one numbered ring per job, the most frequent outside. The hand is the present, a mark is a run in the coming 24 hours, and marks fade the longer there is to wait. A thinner mark is the hour of a job whose next run is further off. A red ring failed, an orange arc is running, and a dotted ring is suspended or missing. The rows in the list carry the same numbers. Pointing at either lights the other, and clicking a ring opens its row, which holds the job's purpose, recent runs, logs and schedule. `looks.js` reads the five standard cron fields as Kubernetes does, including date *or* weekday; a schedule it cannot read shows no marks and keeps its cron text.

Public access has every shareable service by name, one to a line in its configured order, in letters as large as one screen allows (`nameWall` in `looks.js`). The letters open from half their normal width to double. On a short line each name reaches from margin to margin. On a long one all names stand at one width, and the one under the pointer opens. A line is never lower than `--least` in `looks.css`, so with more names than fit the page grows past the screen. The names and the time left on a share are drawn as outlines (`word` in `looks.js`) instead of set as text, because a browser that sets type again in every frame moves it unevenly. `Fx.follow` steers their widths, and `Fx.slide` moves whole lines when one opens or closes.

A name alone on its line is private. A public one has a strip across the whole window, with the time left in large type at the far end. The strip is bright as far as that time reaches along a ruler of eight equal steps, from 15 minutes to a day and then no expiry (`reach` in `looks.js`). Pink means anyone with the link may open it. White, or black in light mode, means it needs a Cloudflare login. The strip also writes the access and the hour it closes, beside the name where they fit and below it otherwise. The headline counts what is public.

Clicking a name opens its strip in place, where the lines below slide away and uncover it, and Escape closes it. On a private service the strip sets an expiry and access, previews both, and has a button that names the result ("Share for 1h", "Share until stopped"). On success it turns into the live editor in place. Every public strip has Edit, Copy link and Stop, which closes the share at once. Edit shows the link, switches access between anyone with the link and Cloudflare login, and sets a new expiry on the same ruler, counted from now. Edits apply on click through the update API. A background refresh repaints strips in place and preserves the open one, its focus and its draft. A strip is drawn twice, with the bright copy over the plain one and hidden from screen readers, so its hover and focus marks are drawn above both.

The line below the names holds the standing switches and Audit, the log of operator actions. Agent access has one switch per agent host: On enables `cloudflare-access` with no expiry, and Off disables access. The Transmission switch shows the route asked for, with a note while a change rolls out. Stop all appears while a share is open, and closes every share and agent host. The Travel button closes temporary shares only. The command palette finds shares by name.

Secrets is a wall of filler text on one grid of characters, and the only words in it are the ones that may be read: a line per secret with its number of keys, under its namespace. The filler comes from the names (`cipher` in `looks.js`), never from a value. Pointing at a line or focusing it uncovers the names of its keys. Find needs every word to appear in the namespace, name, app or keys, and writes the matching keys into the line. Up and Down move between the lines, and Enter in Find opens the first match. An open secret stands beside the names in a window at least 900 CSS pixels wide, and under its own line in a narrower one. [Secrets management](./secrets-management.md#control-panel-editing) covers showing, copying and committing values.

Every page has a look of its own: palette, typeface, shapes, layout and motion, from its numbered block in `looks.css`. Its tokens sit on `:root[data-page="…"]`, so the canvas, navigation, toasts and palette take the colours of the page on screen, and the browser's own bars follow the canvas. Dark mode is `#000` on every page. Color reinforces the written status. A first reading appears at its measured value. Digits roll only between known readings. A page plays its entrance when it comes on screen or first receives data, and a refresh never replays it.

Action feedback appears as one toast per area, replaced in place as an operation progresses. A toast takes the place of the navigation for a moment, so it never covers the page: centred on the top edge, or across the bottom edge where the navigation sits there. The newest is in front with up to two older ones showing behind it; hovering or focusing the deck fans it out and pauses the timers. A toast can carry a detail line and one action, and clicking its body dismisses it; errors stay longer. Share and agent actions show a busy toast while the request runs and the outcome once the page shows it: going public offers Copy link, closing a share offers Undo (same auth, remaining time), an edit to a live share offers Undo (the previous access, or the previous time left in 15-minute steps when at most a day), and a failure offers Retry and returns the panel to the last known state. Expired shares are announced when the page notices them. A request that takes longer than two seconds runs a light along the edge of the navigation. A deploy request reports on its card, and Deploy all in a line under the page's controls, because those carry the pending-reconcile light. State is always written, never colour alone; a ready deployment says so to screen readers only.

UI sources are `index.html`, `styles.css` (shell and shared parts), `looks.css` (one block per page), `looks.js` (drawing helpers for them), `app.js`, the presentation layer `fx.js` (palette, toasts, motion), and the focused Pulse, Tuning, and Activity (`feed.js`) modules under `apps/exposure-control/`. A new client script must be added to the Kustomize ConfigMap, the server asset map and version rewrite, the deferred HTML scripts, and `npm run check`. Never name a class or id after social or ad widgets (`share`, `social`, `sponsor`, `promo`, `cookie`, and similar): content blockers such as Brave Shields hide generic hooks like `.share-list` on every site, and `fx.test.js` rejects them. `panel-sans.woff2` is the face of Overview and the navigation: Geist with a straight l, a plain t and a 1 without a foot. `scripts/build_panel_type.py` builds it, and writes the numerals of Overview's clock and the letters of Public access into `looks.js`. `looks.test.js` fails when a service name has a character without an outline; add it to `WALL_CHARACTERS` in the script and run the script again. Run `make validate-all`; verify all ten routes in both themes on a phone, a small tablet, a large tablet and a desktop, in portrait and landscape, plus keyboard tab navigation, the palette, the share panel, and legacy deep links. UI review must not enable shares, deploy sites, run jobs, or modify secrets merely to exercise controls.

Update comparisons are best-effort registry evidence, not dependency ownership or rollout proof. Deploy acknowledgments mean reconciliation was requested; readiness comes from the latest Flux snapshot. Missing snapshots remain unavailable rather than showing a false healthy/zero state. Pending writes remain visible during refresh. Reduced motion disables every animation and leaves static cues: an unanimated activity mark, and instant page and theme changes.

Assets use content hashes, immutable caching, ETags, and brotli/gzip compression. CSP permits the configured font providers and hash-pins the bootstrap that sets the theme and page before first paint. Preserve those delivery and security contracts when changing the cockpit.

## Security Boundary

- The Tunnel is outbound-only from the cluster.
- Protected share hosts need a Cloudflare Access application in front; exposure-control rejects requests whose Access token it cannot verify.
- Private canonical hostnames remain separate from public share hostnames unless a service has an explicit `publicHostOverride`.
- Rate limits, expiry, and enable state are enforced by exposure-control, not cloudflared.

## Emergency Disable

Use the cockpit's Stop all action or the corresponding exposure-control API to clear runtime share state. Suspending the Flux Kustomization does not stop an already-running cloudflared pod and is not an emergency shutdown.

If the whole public edge must stop, scale or suspend the running Tunnel workload as an explicit operator action, then reconcile GitOps state deliberately after the incident.

## Add Or Remove A Share

Update the catalog, Tunnel route, and DNS alias together. Keep any application origin allowlists aligned. Validate JSON/YAML, reconcile `exposure-control` and `public-edge`, and wait for both rollouts.

For a new share, verify its catalog row, DNS alias, Tunnel route, and disabled response (`403` from exposure-control). Leave it disabled. When testing an authorized live share, verify that it reaches the intended service, that Access-protected mode rejects missing or forged assertions, and that expiry disables the share.

After removal, confirm the service is absent from the catalog and Tunnel routes, the alias and ownership TXT record are gone from authoritative DNS, and private access still works.

## Verification

```bash
flux get kustomizations -n flux-system | grep -E 'public-edge|exposure-control'
kubectl get hr cloudflared -n public-edge
kubectl rollout status deployment/exposure-control -n default --timeout=180s
dig @1.1.1.1 +short <public-host>
curl -I --max-time 20 https://<public-host>/
```
