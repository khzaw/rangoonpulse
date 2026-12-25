const assert = require("node:assert/strict");
const { test } = require("node:test");

const { classifyUpdate, coversVersion, packageKey, parseTitle } = require("./update-policy");

const RAN = "2026-12-24T06:25:00Z";
const BEFORE = "2026-12-23T06:00:00Z";
const AFTER = "2026-12-24T09:00:00Z";

function image(name, imageRepo, currentVersion, latestVersion, extra) {
  return { name, imageRepo, currentVersion, latestVersion, status: "update", ...extra };
}

function renovate(overrides) {
  return { configured: true, lastRun: { updatedAt: RAN }, openPrs: [], rateLimitedUpdates: [], heldUpdates: [], detectedDependencies: [], ...overrides };
}

const kind = (item, state, options) => classifyUpdate(item, state, BEFORE, options).kind;
const pr = (number, title) => ({ number, title, url: "https://github.com/owner/repo/pull/" + number });
const immichServer = image("immich-server", "ghcr.io/immich-app/immich-server", "v4.0.1", "v4.1.0");
const immichPostgres = image("immich-postgres", "docker.io/pgvector/pgvector", "0.8.1-pg16", "0.8.7-pg16");

test("reads what a Renovate title moves", () => {
  assert.deepEqual(parseTitle("chore(deps): update lscr.io/linuxserver/sabnzbd docker tag to v5.2.0-ls289"), { subject: "lscr.io/linuxserver/sabnzbd", family: false, to: "v5.2.0-ls289", scope: "" });
  assert.deepEqual(parseTitle("Update adguard/adguardhome Docker tag to v1.0.3 (adguard primary)"), { subject: "adguard/adguardhome", family: false, to: "v1.0.3", scope: "adguard primary" });
  assert.equal(parseTitle("Update immich monorepo to v4.1.0").family, true);
  assert.equal(parseTitle("chore(deps): update github actions patch and minor updates"), null);
  assert.equal(parseTitle("docs: update backups to weekly"), null);
});

test("knows one package by each name it goes by", () => {
  assert.equal(packageKey("lscr.io/linuxserver/jackett"), packageKey("linuxserver/docker-jackett"));
  assert.equal(packageKey("docker.io/library/postgres:16@sha256:abc"), "postgres");
  assert.equal(coversVersion("v95", "95.1.1"), true, "a major PR names only its major");
  assert.equal(coversVersion("v9", "95.1.1"), false);
  assert.equal(coversVersion("v2.32.3", "2.32.3-pg16"), true, "and leaves a variant out");
  assert.equal(coversVersion("v2.32.3", "2.32.30-pg16"), false);
});

test("an update with a PR says which, and only its own", () => {
  const state = renovate({ openPrs: [pr(12, "Update immich monorepo to v4.1.0"), pr(13, "Update pgvector/pgvector Docker tag to v0.8.7")] });
  assert.equal(classifyUpdate(immichServer, state, BEFORE).number, 12);
  assert.equal(classifyUpdate(immichPostgres, state, BEFORE).number, 13);
  assert.notEqual(kind(immichPostgres, renovate({ openPrs: [pr(12, "Update immich monorepo to v4.1.0")] })), "open-pr", "sharing a name with Immich is not enough");
});

test("a chart is not claimed by the PR for the app it installs", () => {
  const release = { name: "tunarr", chart: "app-template", currentVersion: "5.4.0", specVersion: "5.4.0", latestVersion: "5.5.0", status: "update" };
  assert.notEqual(kind(release, renovate({ openPrs: [pr(20, "Update ghcr.io/chrisbenincasa/tunarr Docker tag to v2026")] }), { kind: "chart" }), "open-pr");
  assert.equal(kind(release, renovate({ openPrs: [pr(21, "Update Helm release app-template to v5.5.0")] }), { kind: "chart" }), "open-pr");
});

test("of two PRs for one package, the one for this version is its own", () => {
  const chart = { name: "kube-prometheus-stack", chart: "kube-prometheus-stack", currentVersion: "95.1.0", specVersion: "95.1.0", latestVersion: "95.1.1", status: "update" };
  const state = renovate({ openPrs: [pr(31, "Update Helm release kube-prometheus-stack to v96"), pr(30, "Update Helm release kube-prometheus-stack to v95.1.1")] });
  assert.equal(classifyUpdate(chart, state, BEFORE, { kind: "chart" }).number, 30);
});

test("a scoped PR belongs to the workload it names", () => {
  const state = renovate({ openPrs: [pr(41, "Update adguard/adguardhome Docker tag to v1.0.4 (adguard secondary)"), pr(40, "Update adguard/adguardhome Docker tag to v1.0.4 (adguard primary)")] });
  const at = (name) => classifyUpdate(image(name, "docker.io/adguard/adguardhome", "v1.0.3", "v1.0.4"), state, BEFORE).number;
  assert.deepEqual([at("adguard"), at("adguard-secondary")], [40, 41]);
});

test("a merged PR is rolling out, before Renovate's own dashboard knows", () => {
  const merged = [{ title: "chore(deps): update ghcr.io/immich-app/immich-server docker tag to v4.1.0", at: AFTER, url: "https://github.com/owner/repo/commit/abc" }];
  const result = classifyUpdate(immichServer, renovate({ openPrs: [pr(12, "Update immich monorepo to v4.1.0")] }), BEFORE, { merged });
  assert.deepEqual([result.kind, result.at, result.url], ["merged", AFTER, "https://github.com/owner/repo/commit/abc"]);
  assert.notEqual(kind({ ...immichServer, latestVersion: "v4.2.0" }, renovate(), { merged }), "merged", "an older merge does not cover a newer release");

  const dependencies = [{ name: "ghcr.io/immich-app/immich-server", currentValue: "v4.1.0", updates: [] }];
  assert.equal(kind(immichServer, renovate({ detectedDependencies: dependencies })), "merged");
  const chart = { name: "podinfo", chart: "podinfo", currentVersion: "6.0.0", specVersion: "6.1.0", latestVersion: "6.1.0", status: "update" };
  assert.equal(kind(chart, renovate(), { kind: "chart" }), "merged");
});

test("queued and held updates say so", () => {
  const entry = { branchName: "renovate/immich-monorepo", title: "Update immich monorepo to v4.1.0" };
  assert.equal(kind(immichServer, renovate({ rateLimitedUpdates: [entry] })), "queued");
  assert.equal(kind(immichServer, renovate({ heldUpdates: [{ ...entry, reason: "closed", number: 9 }] })), "closed");
  assert.equal(kind(immichServer, renovate({ heldUpdates: [{ ...entry, reason: "scheduled" }] })), "scheduled");
});

test("an update without a PR says why there is none", () => {
  const other = { name: "node", currentValue: "26-alpine", updates: [] };
  const known = (name, currentValue, updates = []) => renovate({ detectedDependencies: [other, { name, currentValue, updates }] });

  const floating = image("immich-postgres", "docker.io/pgvector/pgvector", "pg16", "pg16");
  assert.equal(kind(floating, renovate({ detectedDependencies: [other] })), "floating");
  assert.match(classifyUpdate(floating, renovate({ detectedDependencies: [other] }), BEFORE).detail, /pg16/);
  assert.equal(kind(immichPostgres, renovate({ detectedDependencies: [other] })), "untracked");

  const tunarr = image("tunarr", "ghcr.io/chrisbenincasa/tunarr", "1.3.15", "2026.12.1");
  assert.equal(kind(tunarr, known("ghcr.io/chrisbenincasa/tunarr", "1.3.15")), "skipped");
  assert.equal(classifyUpdate({ ...tunarr, latestSeenAt: AFTER }, known("ghcr.io/chrisbenincasa/tunarr", "1.3.15"), BEFORE).kind, "new");
  assert.equal(classifyUpdate({ ...tunarr, latestSeenAt: BEFORE }, known("ghcr.io/chrisbenincasa/tunarr", "1.3.15"), AFTER).kind, "skipped", "a later registry check does not make an old release new");
  assert.equal(kind(tunarr, { ...known("ghcr.io/chrisbenincasa/tunarr", "1.3.15"), lastRun: { updatedAt: RAN, conclusion: "failure" } }), "new", "a failed run skipped nothing");
  assert.equal(kind(tunarr, known("ghcr.io/chrisbenincasa/tunarr", "1.3.15", ["2026.12.1"])), "missing");
  assert.equal(kind(tunarr, renovate()), "missing", "no dependency list, no diagnosis");

  const jackett = image("jackett", "lscr.io/linuxserver/jackett", "0.25.242", "0.25.257");
  assert.equal(kind(jackett, known("linuxserver/docker-jackett", "0.25.242")), "skipped", "tracked under its packaging repository");
});

test("what a chart or a version line sets is held, not waiting for a PR", () => {
  for (const imageRepo of ["quay.io/prometheus-operator/prometheus-operator", "docker.io/tailscale/tailscale", "docker.io/valkey/valkey", "docker.io/grafana/grafana"]) {
    assert.equal(kind(image("generated", imageRepo, "1.0.0", "1.1.0"), renovate()), "chart-managed");
  }
  assert.equal(kind(image("exposure-control", "docker.io/library/node", "24-alpine", "26-alpine"), renovate()), "version-policy");
});
