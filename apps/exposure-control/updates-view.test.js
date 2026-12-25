"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const View = require("./updates-view.js");

const NOW = Date.parse("2026-11-27T06:00:00Z");

function image(name, overrides) {
  return {
    id: name,
    name,
    namespace: "default",
    imageRepo: "ghcr.io/acme/" + name,
    image: "ghcr.io/acme/" + name + ":1.0.0",
    currentVersion: "1.0.0",
    latestVersion: "1.1.0",
    status: "update",
    statusText: "Update available",
    detail: "",
    ...overrides,
  };
}

const renovate = {
  configured: true,
  repository: "owner/repo",
  activeRun: null,
  lastRun: { runNumber: 7, status: "completed", conclusion: "success", updatedAt: "2026-11-27T05:00:00Z", url: "https://github.com/owner/repo/actions/runs/7" },
  openPrCount: 1,
  openPrs: [{ number: 12, title: "Update ghcr.io/acme/paperless docker tag to v1.1.0", headRefName: "renovate/paperless-1.x", url: "https://github.com/owner/repo/pull/12" }],
  rateLimitedUpdates: [{ branchName: "renovate/queuey-1.x", title: "Update ghcr.io/acme/queuey docker tag to v1.1.0" }],
  detectedDependencies: [
    { name: "ghcr.io/acme/plain", currentValue: "1.0.0", updates: [] },
    { name: "ghcr.io/acme/current", currentValue: "1.0.0", updates: [] },
    { name: "actions/checkout", currentValue: "v7.0.1", updates: ["v7.0.2"] },
  ],
  dashboardIssueUrl: "https://github.com/owner/repo/issues/1",
};

function model(overrides) {
  return View.buildModel({
    images: { checkedAt: "2026-11-27T04:00:00Z", items: [
      image("plain"),
      image("paperless"),
      image("queuey"),
      image("postgres", { imageRepo: "docker.io/library/postgres", image: "postgres:16", currentVersion: "16", latestVersion: "16", detail: "Tag '16' now points to sha256:bbbbbbb2222...." }),
      image("valkey", { imageRepo: "docker.io/valkey/valkey", currentVersion: "9.1-alpine", latestVersion: "9.2-alpine" }),
      image("current", { status: "current", latestVersion: "1.0.0" }),
      image("flaky", { status: "unknown", statusText: "Registry error", detail: "request timeout", latestVersion: null }),
    ] },
    charts: { checkedAt: "2026-11-27T04:00:00Z", items: [
      { id: "valkey-stack", name: "valk", namespace: "other", chart: "valk", currentVersion: "1.0.0", status: "current" },
      { id: "podinfo", name: "podinfo", namespace: "apps", chart: "podinfo", repo: "podinfo", currentVersion: "6.0.0", specVersion: "6.1.0", latestVersion: "6.1.0", status: "update" },
    ] },
    renovate,
    activity: { windowHours: 168, events: [
      { id: "commit:a", at: "2026-11-27T03:00:00Z", kind: "commit", actor: { name: "renovate" }, text: "Update Helm release kube-prometheus-stack to v93.11.1", area: "monitoring", tags: [["state", "applied"]], links: [{ label: "abc1234", href: "https://github.com/owner/repo/commit/abc" }, { label: "#5", href: "https://github.com/owner/repo/pull/5" }] },
      { id: "commit:b", at: "2026-11-27T02:00:00Z", kind: "commit", actor: { name: "flux" }, text: "Update blog image", detail: "111 → 222", area: "blog", tags: [["state", "pending"]], links: [] },
      { id: "commit:c", at: "2026-11-27T01:00:00Z", kind: "commit", actor: { name: "operator", kind: "person" }, text: "docs: tidy", tags: [], links: [] },
      { id: "commit:d", at: "2026-11-26T22:00:00Z", kind: "commit", actor: { name: "operator", kind: "person" }, text: "chore(deps): update adguard/adguardhome docker tag to v1.0.3 (adguard primary)", tags: [["state", "applied"]], links: [] },
      { id: "commit:e", at: "2026-11-26T21:00:00Z", kind: "commit", actor: { name: "operator", kind: "person" }, text: "Update vaultwarden/server Docker tag to v1.38.0", tags: [["state", "applied"]], links: [] },
      { id: "commit:f", at: "2026-11-26T20:00:00Z", kind: "commit", actor: { name: "operator", kind: "person" }, text: "Update dependency linuxserver/docker-jackett to v0.25.232", tags: [], links: [] },
      { id: "commit:g", at: "2026-11-26T19:00:00Z", kind: "commit", actor: { name: "operator", kind: "person" }, text: "Update dependency linuxserver/docker-jackett to v0.25.225", tags: [], links: [] },
      { id: "commit:h", at: "2026-11-26T18:00:00Z", kind: "commit", actor: { name: "operator", kind: "person" }, text: "docs: update backups to weekly", tags: [], links: [] },
      { id: "rollout:x", at: "2026-11-27T01:00:00Z", kind: "rollout", actor: { name: "flux" }, text: "Rolled out x", tags: [], links: [] },
    ] },
    now: NOW,
    timeZone: "UTC",
    ...overrides,
  });
}

const rowsIn = (m, lane) => m.rows.filter((row) => row.state.lane === lane).map((row) => row.name);
const row = (m, name) => [...m.rows, ...m.held].find((entry) => entry.name === name);

test("reads PRs first, then what is moving, then what has no PR", () => {
  const m = model();
  assert.deepEqual(m.rows.map((entry) => entry.name), ["paperless", "podinfo", "queuey", "plain", "postgres"]);
  assert.deepEqual([rowsIn(m, "review"), rowsIn(m, "moving"), rowsIn(m, "stuck")], [["paperless"], ["podinfo", "queuey"], ["plain", "postgres"]]);
  assert.deepEqual(m.held.map((entry) => entry.name), ["valkey"]);
  assert.deepEqual([m.counts.available, m.counts.held, m.counts.unchecked, m.counts.current, m.counts.tracked], [5, 1, 1, 2, 9]);
  assert.match(View.countsMarkup(m), /^<span>5 updates<\/span><button[^>]*updatesHeld">1 held</);
});

test("says in words who moves each update, and links to where", () => {
  const m = model();
  assert.deepEqual([row(m, "paperless").state.label, row(m, "paperless").state.href], ["Review PR #12", "https://github.com/owner/repo/pull/12"]);
  assert.deepEqual([row(m, "queuey").state.label, row(m, "queuey").state.href], ["PR queued", renovate.dashboardIssueUrl]);
  assert.equal(row(m, "podinfo").state.label, "Merged, rolling out");
  assert.equal(row(m, "plain").state.label, "No PR: Renovate skips it");
  assert.equal(row(m, "postgres").state.label, "No PR: Git only says 16");
  assert.match(View.bodyMarkup(m), /<span class="up-state"><a href="https:\/\/github\.com\/owner\/repo\/pull\/12"[^>]*>Review PR #12</);
});

test("a merge the cluster has not picked up stops sounding routine", () => {
  const landed = (at) => model({ activity: { events: [{ id: "commit:p", at, kind: "commit", actor: { name: "operator" }, text: "chore(deps): update ghcr.io/acme/plain docker tag to v1.1.0", links: [{ label: "p", href: "https://github.com/owner/repo/commit/p" }] }] } });
  assert.equal(row(landed("2026-11-27T05:50:00Z"), "plain").state.label, "Merged, rolling out");
  assert.equal(row(landed("2026-11-27T01:00:00Z"), "plain").state.label, "Merged 5h ago, still not live");
  assert.equal(row(landed("2026-11-27T01:00:00Z"), "plain").state.href, "https://github.com/owner/repo/commit/p");
});

test("a running Renovate workflow takes over only updates it could pick up", () => {
  const running = { ...renovate, activeRun: { runNumber: 8, status: "in_progress", url: "https://github.com/owner/repo/actions/runs/8" }, lastRun: { ...renovate.lastRun, updatedAt: "2026-11-27T03:00:00Z" } };
  const m = model({ renovate: running });
  assert.deepEqual([row(m, "plain").state.label, row(m, "plain").state.href], ["Renovate is running", "https://github.com/owner/repo/actions/runs/8"]);
  assert.equal(row(m, "postgres").state.label, "No PR: Git only says 16", "no run will ever propose it");
  assert.equal(row(model({ renovate: { ...running, activeRun: null } }), "plain").state.label, "PR comes with the next run");
  assert.equal(row(model({ renovate: { configured: false } }), "plain").state.label, "No PR: Renovate is off");
});

test("GitHub not answering never reads as having no PR", () => {
  const down = model({ renovate: { configured: false, error: "request timeout" } });
  for (const name of ["plain", "paperless", "postgres"]) assert.equal(row(down, name).state.label, "GitHub didn’t answer");
  const commits = model({ activity: { events: [], sources: { git: "unavailable" } }, renovate: { ...renovate, lastRun: { ...renovate.lastRun, updatedAt: "2026-11-27T03:00:00Z" } } });
  assert.equal(row(commits, "plain").state.label, "GitHub didn’t answer", "it may have merged");
  assert.equal(row(commits, "paperless").state.label, "Review PR #12");
  const old = { ...renovate, error: "request timeout", checkedAt: "2026-11-27T05:48:00Z" };
  assert.equal(row(model({ renovate: old }), "paperless").state.label, "Review PR #12", "the last list stands");
  assert.match(View.renovateMarkup(old, NOW), />1 open PR 12m ago</);
});

test("every open Renovate PR has a line, whatever the registries say", () => {
  const openPrs = [
    ...renovate.openPrs,
    { number: 14, title: "chore(deps): update ghcr.io/acme/current docker tag to v1.0.1", url: "https://github.com/owner/repo/pull/14" },
    { number: 15, title: "chore(deps): update actions/checkout action to v7.0.2", url: "https://github.com/owner/repo/pull/15" },
    { number: 16, title: "chore(deps): update github actions patch and minor updates", url: "https://github.com/owner/repo/pull/16" },
    { number: 17, title: "Update vaultwarden/server Docker tag to v1.38.0", url: "https://github.com/owner/repo/pull/17" },
  ];
  const m = model({ renovate: { ...renovate, openPrs } });
  assert.deepEqual(m.rows.filter((entry) => entry.state.lane === "review").map((entry) => [entry.state.number, entry.name, entry.from, entry.to]), [
    [12, "paperless", "1.0.0", "1.1.0"],
    [15, "checkout", "7.0.1", "v7.0.2"],
    [14, "current", "1.0.0", "v1.0.1"],
    [16, "update github actions patch and minor updates", "", ""],
  ]);
  assert.equal(m.rows.some((entry) => entry.state.number === 17), false, "17 has merged; GitHub's list is a moment behind");
  assert.match(View.bodyMarkup(m), /<span class="up-to" aria-hidden="true">PR #16<\/span>/);
});

test("one PR is one line, however many workloads it moves", () => {
  const releases = ["a", "b", "c"].map((name) => ({ id: name, name, namespace: "default", chart: "app-template", repo: "charts", currentVersion: "5.4.0", specVersion: "5.4.0", latestVersion: "5.5.0", status: "update" }));
  const immich = ["immich-server", "immich-machine-learning"].map((name) => image(name, { imageRepo: "ghcr.io/immich-app/" + name, status: "current", currentVersion: "v4.0.1", latestVersion: "v4.0.1" }));
  const database = image("immich-postgres", { imageRepo: "docker.io/pgvector/pgvector", status: "current" });
  const m = model({
    images: { items: [...immich, database] },
    charts: { items: [...releases, { id: "immich", name: "immich", namespace: "default", chart: "immich", currentVersion: "0.12.0", latestVersion: "0.12.0", status: "current" }] },
    renovate: { ...renovate, openPrs: [
      { number: 20, title: "Update Helm release app-template to v5.5.0", url: "https://x/20" },
      { number: 21, title: "Update immich monorepo to v4.1.0", url: "https://x/21" },
    ], detectedDependencies: [
      ...immich.map((item) => ({ name: item.imageRepo, currentValue: "v4.0.1", updates: ["v4.1.0"] })),
      { name: "immich", currentValue: "0.12.0", updates: [] },
    ] },
  });
  assert.deepEqual(m.rows.map((entry) => [entry.name, entry.from, View.shortVersion(entry.to)]), [
    ["app-template ×3", "5.4.0", "5.5.0"],
    ["immich-machine-learning + immich-server", "v4.0.1", "4.1.0"],
  ]);
  assert.match(View.bodyMarkup(m), /<h2 title="a, b, c">app-template ×3<\/h2>/);
});

test("the line shows the version its PR goes to, not the last registry check", () => {
  const openPrs = [{ ...renovate.openPrs[0], title: "Update ghcr.io/acme/paperless docker tag to v1.1.3" }];
  assert.equal(row(model({ renovate: { ...renovate, openPrs } }), "paperless").to, "v1.1.3");
});

test("two PRs for one image are two lines under its own name", () => {
  const images = { items: [image("immich-postgres", { imageRepo: "docker.io/pgvector/pgvector", currentVersion: "0.8.1-pg16", latestVersion: "1.0.0-pg16" })] };
  const m = model({ images, charts: { items: [] }, renovate: { ...renovate, openPrs: [
    { number: 30, title: "Update pgvector/pgvector Docker tag to v0.8.7", url: "https://x/30" },
    { number: 31, title: "Update pgvector/pgvector Docker tag to v1", url: "https://x/31" },
  ], detectedDependencies: [{ name: "pgvector/pgvector", currentValue: "0.8.1-pg16", updates: ["0.8.7-pg16", "1.0.0-pg16"] }] } });
  assert.deepEqual(m.rows.map((entry) => [entry.name, entry.state.number, entry.from, entry.to]), [
    ["immich-postgres", 31, "0.8.1-pg16", "1.0.0-pg16"],
    ["immich-postgres", 30, "0.8.1-pg16", "0.8.7-pg16"],
  ]);
});

test("a PR quotes the dependency it moves, not another of the same name", () => {
  const m = model({ images: { items: [] }, charts: { items: [] }, renovate: { ...renovate, openPrs: [
    { number: 40, title: "chore(deps): update rust to v1.101.0", url: "https://x/40" },
  ], detectedDependencies: [
    { name: "rust", currentValue: "1.100.1-alpine", updates: [] },
    { name: "rust", currentValue: "1.100.1", updates: ["1.101.0"] },
  ] } });
  assert.deepEqual(m.rows.map((entry) => [entry.name, entry.from, entry.to]), [["rust", "1.100.1", "1.101.0"]]);
});

test("held updates say what brings them", () => {
  const images = { items: [image("cache-valkey", { imageRepo: "docker.io/valkey/valkey", currentVersion: "9.1-alpine", latestVersion: "9.2-alpine" })] };
  const charts = { items: [{ id: "cache", name: "cache", namespace: "default", chart: "cachet", currentVersion: "1.0.0", status: "current" }] };
  const m = model({ images, charts, renovate: { ...renovate, openPrs: [] } });
  assert.equal(m.counts.available, 0);
  const html = View.bodyMarkup(m);
  assert.match(html, /Nothing to merge/);
  assert.match(html, /<dt>Comes with the cachet chart<\/dt><dd><span[^>]*>cache-valkey <span>9\.1-alpine → 9\.2-alpine<\/span>/);
});

test("shows a rebuilt floating tag as a build with its new digest", () => {
  const postgres = row(model(), "postgres");
  assert.equal(postgres.bump, "build");
  assert.equal(postgres.toDigest, "bbbbbbb");
  const html = View.bodyMarkup(model());
  assert.match(html, /16, new build bbbbbbb<\/span><span class="up-to" aria-hidden="true">16<\/span><span class="up-from" aria-hidden="true"><b>bbbbbbb<\/b><\/span>/);
  assert.equal(View.changeLabel({ currentVersion: "16", latestVersion: "16" }), "16 · new build");
  assert.equal(View.changeLabel({ currentVersion: "1.0", latestVersion: "2.0" }), "1.0 → 2.0");
});

test("names how far a version moves", () => {
  assert.equal(View.bump("1.3.15", "2026.11.3"), "major");
  assert.equal(View.bump("9.1-alpine", "9.2-alpine"), "minor");
  assert.equal(View.bump("v1.2.3", "v1.2.4"), "patch");
  assert.equal(View.bump("latest", "latest"), "build");
  assert.equal(View.bump("pg16", "pg17"), "");
});

test("picks out exactly what changed between two versions", () => {
  const read = (from, to) => View.diff(from, to).map((part) => part.was === undefined ? part.text : "[" + part.was + ">" + part.text + "]").join("");
  assert.equal(read("v1.0.2", "1.0.3"), "1.0.[2>3]");
  assert.equal(read("0.25.221", "0.25.232"), "0.25.[221>232]");
  assert.equal(read("4.3.1", "4.4.0"), "4.[3.1>4.0]");
  assert.equal(read("16.4-alpine3.20", "16.6-alpine3.21"), "16.[4>6]-alpine3.[20>21]");
  assert.equal(read("v0.22.14", "v0.23.0-beta.2"), "0.[22.14>23.0-beta.2]");
  assert.equal(read("1.2.3-rc1", "1.2.3"), "1.2.3");
  assert.equal(read("", "5"), "[>5]");
  const html = View.bodyMarkup(model({ images: { items: [image("cache", { currentVersion: "9.1-alpine", latestVersion: "9.2-alpine" })] } }));
  assert.match(html, /<span class="sr-only">9\.1-alpine to 9\.2-alpine<\/span><span class="up-to" aria-hidden="true">9\.<b data-was="1"><i>2<\/i><\/b>-alpine<\/span>/);
});

test("a version with a tail keeps room for it under the line", () => {
  const html = View.bodyMarkup(model({ images: { items: [image("cache", { currentVersion: "9.1-alpine", latestVersion: "9.2-alpine" })] } }));
  const drop = (name) => /--drop:/.test(html.match(new RegExp('<li class="up-row"[^>]*><div class="up-head"><h2[^>]*>' + name + "<"))[0]);
  assert.deepEqual([drop("cache"), drop("podinfo")], [true, false]);
});

test("a build tag reads by its commit", () => {
  assert.equal(View.shortVersion("1797861349-ffa910fde340ff07a9fc2b27f9d0e8688a76278a"), "ffa910f");
  assert.equal(View.shortVersion("sha-2472c1710bf1ee46e8099a0b9e73d5ba8fd2a699"), "2472c17");
  assert.equal(View.shortVersion("v3.17.0-distroless"), "3.17.0-distroless");
});

test("the index filters by kind and search text while the rest of the page holds still", () => {
  const charts = model({ kind: "chart" });
  assert.deepEqual(charts.index.map((row) => row.name), ["podinfo", "valk"]);
  assert.equal(charts.counts.available, 5);

  const searched = model({ query: "VALKEY" });
  assert.deepEqual(searched.index.map((row) => row.name), ["valkey"]);
  assert.deepEqual([searched.counts.images, searched.counts.charts, searched.counts.tracked], [1, 0, 9]);
  assert.equal(searched.rows.length, 5);
  assert.match(View.indexMarkup(model({ query: "nothing here" })), /No match/);
});

test("landed holds what Renovate and image automation changed, whoever merged it", () => {
  const { days, counts } = model();
  assert.deepEqual(days.map((day) => [day.title, day.rows.map((row) => row.name + " " + row.to)]), [
    ["Today", ["kube-prometheus-stack 93.11.1", "blog 222"]],
    ["Thu 26", ["adguard primary 1.0.3", "vaultwarden 1.38.0", "jackett 0.25.232"]],
  ]);
  assert.equal(counts.landed, 5, "a name counts once a day, at the version it ended on");
  const html = View.bodyMarkup(model());
  assert.match(html, /<li class="is-pending">blog <span>222<\/span><span class="sr-only">, rolling out<\/span>/);
  assert.match(html, /href="https:\/\/github\.com\/owner\/repo\/commit\/abc"[^>]*>kube-prometheus-stack</);
});

test("links each image to where its releases are published", () => {
  assert.deepEqual(View.imageLinks("ghcr.io/owner/app").map((link) => link.href), [
    "https://github.com/owner/app/releases",
    "https://ghcr.io/owner/app",
  ]);
  assert.equal(View.imageLinks("lscr.io/linuxserver/sonarr")[0].href, "https://github.com/linuxserver/docker-sonarr/releases");
  assert.equal(View.imageLinks("docker.io/library/postgres")[0].href, "https://hub.docker.com/_/postgres/tags");
  assert.equal(View.imageLinks("docker.io/valkey/valkey")[0].href, "https://hub.docker.com/r/valkey/valkey/tags");
  assert.equal(View.imageLinks("quay.io/org/thing")[0].href, "https://quay.io/repository/org/thing?tab=tags");
  assert.deepEqual(View.imageLinks("registry.k8s.io/pause"), []);
  assert.equal(
    View.gitSearchLink({ imageRepo: "lscr.io/linuxserver/sonarr" }, "image", "owner/repo").href,
    "https://github.com/owner/repo/search?q=%22linuxserver%2Fsonarr%22&type=code",
  );
  assert.equal(View.gitSearchLink({ chart: "podinfo" }, "chart", "not a repo"), null);
});

test("markup escapes report text and opens outside links in a new tab", () => {
  const m = View.buildModel({
    images: { items: [image("<b>x</b>", { detail: "<script>" , status: "unknown" })] },
    charts: { items: [] },
    renovate,
    activity: { events: [] },
  });
  const html = View.bodyMarkup(m) + View.indexMarkup(m);
  assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.ok(!html.includes("<b>x</b>"));
  assert.ok(!html.includes("<script>"));
  for (const anchor of html.match(/<a [^>]*href="https?:[^>]*>/g) || []) {
    assert.match(anchor, /target="_blank" rel="noreferrer"/);
  }
});

test("an unchecked registry cannot make the report look current", () => {
  const m = model({ images: { items: [image("offline", { status: "unknown", latestVersion: null })] }, charts: { items: [] }, renovate: { ...renovate, openPrs: [] } });
  assert.equal(m.counts.unchecked, 1);
  const html = View.bodyMarkup(m);
  assert.match(html, /No confirmed updates/);
  assert.doesNotMatch(html, /All current/);
});

test("reports a failed report instead of claiming everything is current", () => {
  const half = View.buildModel({ images: { items: [], error: "registry down" }, charts: { items: [] }, renovate, activity: null });
  assert.match(View.bodyMarkup(half), /Images: registry down/);
  assert.doesNotMatch(View.bodyMarkup(half), /All current|Landed/);

  const down = View.buildModel({ images: { items: [], error: "no answer" }, charts: { items: [], error: "no answer" } });
  assert.equal(View.bodyMarkup(down).match(/no answer/g).length, 1);
  assert.match(View.bodyMarkup(down), /Unavailable/);
  assert.equal(View.countsMarkup(down), "", "a failed report is not zero updates");

  assert.match(View.bodyMarkup(View.buildModel({})), /Loading…/);
});

test("the unchecked list gives each reason once", () => {
  const html = View.bodyMarkup(model({ images: { items: ["b", "a"].map((name) => image(name, { status: "unknown", detail: "Could not fetch repo index from https://charts.example.test/." })) }, charts: { items: [] } }));
  assert.equal(html.match(/<dt>Could not fetch repo index<\/dt>/g).length, 1);
  assert.match(html, />a<.*>b</);
});

test("Renovate shows its age, and links its PRs, its run and a failure", () => {
  assert.equal(View.renovateLabel(renovate, NOW), "Run Renovate <span>1h ago</span>");
  assert.match(View.renovateMarkup(renovate), />1 open PR</);
  assert.match(View.renovateMarkup({ ...renovate, openPrCount: 0 }), /pulls\?q=[^>]*>No open PRs</, "none is worth saying: it is what GitHub shows");
  assert.doesNotMatch(View.renovateMarkup(renovate), /Run #/, "a good run needs no words");
  const running = { ...renovate, activeRun: { runNumber: 8, createdAt: "2026-11-27T05:58:00Z", url: "https://x/8" } };
  assert.equal(View.renovateLabel(running, NOW), "Renovating <span>2m</span>");
  assert.match(View.renovateMarkup(running), /href="https:\/\/x\/8"[^>]*>Run #8</);
  assert.match(View.renovateMarkup({ ...renovate, lastRun: { ...renovate.lastRun, conclusion: "failure" } }), />Run #7 failure</);
  assert.equal(View.renovateLabel({ configured: false }, NOW), "Renovate off");
  assert.equal(View.renovateLabel({ configured: false, error: "x" }, NOW), "Renovate unavailable");
});

test("the control panel serves the view after the policy it reads", () => {
  const dir = __dirname;
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  assert.ok(html.indexOf("/assets/updates-view.js") > html.indexOf("/assets/update-policy.js"));
  assert.ok(html.indexOf("/assets/updates-view.js") < html.indexOf("/assets/app.js"));
  assert.match(fs.readFileSync(path.join(dir, "server.js"), "utf8"), /"\/assets\/updates-view\.js"/);
  assert.match(fs.readFileSync(path.join(dir, "kustomization.yaml"), "utf8"), /- updates-view\.js/);
});
