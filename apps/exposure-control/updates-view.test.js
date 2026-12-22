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
  detectedDependencies: [],
  dashboardIssueUrl: "https://github.com/owner/repo/issues/1",
};

function model(overrides) {
  return View.buildModel({
    images: { checkedAt: "2026-11-27T04:00:00Z", items: [
      image("plain"),
      image("paperless"),
      image("queuey"),
      image("postgres", { imageRepo: "docker.io/library/postgres", image: "postgres:16@sha256:aaaaaaa1111", currentVersion: "16", latestVersion: "16", detail: "Tag '16' now points to sha256:bbbbbbb2222...." }),
      image("valkey", { imageRepo: "docker.io/valkey/valkey", currentVersion: "9.1-alpine", latestVersion: "9.2-alpine" }),
      image("current", { status: "current", latestVersion: "1.0.0" }),
      image("flaky", { status: "unknown", statusText: "Registry error", detail: "request timeout", latestVersion: null }),
    ] },
    charts: { checkedAt: "2026-11-27T04:00:00Z", items: [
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

function rowsIn(m, lane) {
  return m.lanes.find((entry) => entry.id === lane).rows.map((row) => row.name);
}

test("sorts available updates into lanes by what moves them on", () => {
  const m = model();
  assert.deepEqual(rowsIn(m, "action").sort(), ["paperless", "plain", "postgres"]);
  assert.deepEqual(rowsIn(m, "flight").sort(), ["podinfo", "queuey"]);
  assert.deepEqual(rowsIn(m, "held"), ["valkey"]);
  assert.equal(m.counts.available, 6);
  assert.equal(m.counts.action, 3);
  assert.equal(m.counts.unchecked, 1);
  assert.equal(m.counts.current, 1);
  assert.equal(m.counts.tracked, 8);
});

test("names where each update stands and links to what moves it", () => {
  const all = model().lanes.flatMap((lane) => lane.rows);
  const plain = all.find((row) => row.name === "plain");
  assert.equal(plain.state.label, "No PR");
  assert.match(plain.state.why, /Run Renovate/);

  const pr = all.find((row) => row.name === "paperless");
  assert.equal(pr.state.label, "Review PR");
  assert.deepEqual(pr.state.links[0], { label: "#12", href: "https://github.com/owner/repo/pull/12", primary: true });

  const queued = all.find((row) => row.name === "queuey");
  assert.deepEqual(queued.state.links[0], { label: "Dashboard", href: renovate.dashboardIssueUrl });

  const chart = all.find((row) => row.name === "podinfo");
  assert.equal(chart.state.label, "Rolling out");
  assert.match(chart.state.why, /Git at 6\.1\.0/);
});

test("a running Renovate workflow takes over updates it would pick up", () => {
  const m = model({ renovate: { ...renovate, activeRun: { runNumber: 8, status: "in_progress", url: "https://github.com/owner/repo/actions/runs/8" } } });
  assert.ok(rowsIn(m, "flight").includes("plain"));
  const plain = m.lanes.flatMap((lane) => lane.rows).find((row) => row.name === "plain");
  assert.equal(plain.state.label, "Renovating");
  assert.equal(plain.state.links[0].href, "https://github.com/owner/repo/actions/runs/8");
});

test("shows a rebuilt floating tag as a build with its new digest", () => {
  const postgres = model().lanes.flatMap((lane) => lane.rows).find((row) => row.name === "postgres");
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
  const html = View.bodyMarkup(model());
  assert.match(html, /<span class="sr-only">9\.1-alpine to 9\.2-alpine<\/span><span class="up-to" aria-hidden="true">9\.<b data-was="1"><i>2<\/i><\/b>-alpine<\/span>/);
});

test("a version with a tail keeps room for it under the line", () => {
  const html = View.bodyMarkup(model());
  const drop = (name) => /--drop:/.test(html.match(new RegExp('<li class="up-row"[^>]*><div class="up-head"><h2[^>]*>' + name + "<"))[0]);
  assert.deepEqual([drop("valkey"), drop("podinfo")], [true, false]);
});

test("a build tag reads by its commit", () => {
  assert.equal(View.shortVersion("1797861349-ffa910fde340ff07a9fc2b27f9d0e8688a76278a"), "ffa910f");
  assert.equal(View.shortVersion("sha-2472c1710bf1ee46e8099a0b9e73d5ba8fd2a699"), "2472c17");
  assert.equal(View.shortVersion("v3.17.0-distroless"), "3.17.0-distroless");
});

test("the index filters by kind and search text while the rest of the page holds still", () => {
  const charts = model({ kind: "chart" });
  assert.deepEqual(charts.index.map((row) => row.name), ["podinfo"]);
  assert.equal(charts.counts.available, 6);

  const searched = model({ query: "VALKEY" });
  assert.deepEqual(searched.index.map((row) => row.name), ["valkey"]);
  assert.deepEqual([searched.counts.images, searched.counts.charts, searched.counts.tracked], [1, 0, 8]);
  assert.equal(searched.lanes.flatMap((lane) => lane.rows).length, 6);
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
  const m = model({ images: { items: [image("offline", { status: "unknown", latestVersion: null })] }, charts: { items: [] } });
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
  assert.equal(View.renovateLabel(renovate, NOW), "Run Renovate <span>1h</span>");
  assert.match(View.renovateMarkup(renovate), />1 PR</);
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
