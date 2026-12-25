const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

const REPO_ROOT = path.resolve(__dirname, "../..");
const renovate = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "renovate.json"), "utf8"),
);
const workflow = fs.readFileSync(
  path.join(REPO_ROOT, ".github/workflows/renovate.yaml"),
  "utf8",
);

test("Renovate checks daily and supports manual runs from the Control Panel", () => {
  const schedules = [...workflow.matchAll(/-\s*cron:\s*["']([^"']+)["']/g)];
  assert.deepEqual(schedules.map((match) => match[1]), ["23 0 * * *"]);
  assert.match(workflow, /^  workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /configurationFile:\s*renovate\.json/);
  assert.equal(renovate.dependencyDashboard?.enabled, true);
  assert.equal(renovate.prConcurrentLimit, 7);
  assert.equal(renovate.prHourlyLimit, 7);
});

test("Renovate tracks images in raw Kubernetes workloads", () => {
  assert.ok(renovate.enabledManagers.includes("kubernetes"));
  assert.ok(
    renovate.kubernetes.managerFilePatterns.some((pattern) =>
      pattern.includes("apps|core|infrastructure"),
    ),
  );
});

test("helm-values only scans standalone values files so HelmReleases are not duplicated across flux", () => {
  const patterns = renovate["helm-values"].managerFilePatterns.map(
    (pattern) => new RegExp(pattern.slice(1, -1)),
  );
  assert.ok(patterns.some((re) => re.test("apps/actualbudget/values.yaml")));
  assert.ok(!patterns.some((re) => re.test("apps/adguard/primary/helmrelease.yaml")));
  assert.ok(!patterns.some((re) => re.test("apps/jackett/helmrelease.yaml")));
});

test("AdGuard primary and secondary split rules apply to the flux manager", () => {
  for (const [file, prefix] of [
    ["apps/adguard/primary/helmrelease.yaml", "adguard-primary-"],
    ["apps/adguard/secondary/helmrelease.yaml", "adguard-secondary-"],
  ]) {
    const rule = renovate.packageRules.find(
      (entry) =>
        Array.isArray(entry.matchFileNames) &&
        entry.matchFileNames.includes(file) &&
        entry.additionalBranchPrefix === prefix,
    );
    assert.ok(rule, `expected split rule for ${file}`);
    assert.ok(rule.matchManagers.includes("flux"), `expected ${file} rule to match flux manager`);
  }
});

test("Renovate may take Tunarr from 1.x to its calendar versions", () => {
  const rule = renovate.packageRules.find((entry) => entry.matchPackageNames?.includes("ghcr.io/chrisbenincasa/tunarr"));
  // Renovate silently drops an update more than 500 majors ahead by default.
  assert.equal(rule.maxMajorIncrement, 0);
});

test("Images Renovate should propose updates for name a version", () => {
  for (const [file, repository] of [
    ["apps/immich/helmrelease.yaml", "pgvector/pgvector"],
    ["apps/isponsorblock-tv/helmrelease.yaml", "ghcr.io/dmunozv04/isponsorblocktv"],
  ]) {
    const manifest = fs.readFileSync(path.join(REPO_ROOT, file), "utf8");
    const tag = manifest.slice(manifest.indexOf("repository: " + repository)).match(/^\s+tag:\s*"?([^"\s]+)/m)[1];
    assert.match(tag, /^v?\d+\.\d+\.\d+/, `${repository} is pinned to ${tag}`);
  }
});

test("Flux-managed app images stay excluded without hiding sidecars or Helm charts", () => {
  const fluxManagedApps = [
    ["apps/blog", "ghcr.io/khzaw/blog"],
    ["apps/ericaknight", "ghcr.io/khzaw/ericaknight"],
    ["apps/interview-prep", "ghcr.io/khzaw/interview-prep"],
    ["apps/lofi", "ghcr.io/khzaw/lofi-radio-fm"],
    ["apps/mmcal", "ghcr.io/khzaw/mmcal"],
    ["apps/neoburglish", "ghcr.io/khzaw/neoburglish"],
    ["apps/rangoon-mapper", "ghcr.io/projectrangoon/rangoon-mapper"],
    ["apps/retirement", "ghcr.io/khzaw/retirement"],
  ];
  for (const [dir] of fluxManagedApps) {
    assert.ok(
      !renovate.ignorePaths.some((pattern) => pattern.startsWith(`${dir}/`)),
      `${dir} must not be path-ignored; its app-template chart is Renovate-managed`,
    );
  }

  const fluxManagedRule = renovate.packageRules.find(
    (rule) =>
      rule.enabled === false &&
      Array.isArray(rule.matchPackageNames) &&
      rule.matchPackageNames.includes("ghcr.io/khzaw/retirement"),
  );
  assert.ok(fluxManagedRule, "expected a package rule disabling Flux-managed app images");
  assert.deepEqual(fluxManagedRule.matchDatasources, ["docker"]);
  for (const [, image] of fluxManagedApps) {
    assert.ok(fluxManagedRule.matchPackageNames.includes(image), `expected ${image} to stay Flux-managed`);
  }
  assert.ok(!fluxManagedRule.matchPackageNames.includes("litestream/litestream"));
});
