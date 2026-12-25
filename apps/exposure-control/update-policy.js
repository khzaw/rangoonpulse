/* Who moves an available update, and what it is waiting for. Reads Renovate's
   PRs and Dependency Dashboard and what merged; performs no I/O. */
(function initUpdatePolicy(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.UpdatePolicy = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function updatePolicyFactory() {
  "use strict";

  function canonicalPackage(value) {
    let result = String(value || "").trim().toLowerCase().replace(/\.git$/, "");
    result = result.replace(/^(?:docker\.io|index\.docker\.io|ghcr\.io|quay\.io|lscr\.io)\//, "");
    result = result.replace(/^library\//, "");
    return result;
  }

  // One key for a package however it is written: without its registry, tag or
  // digest, and linuxserver/docker-jackett for the image linuxserver/jackett.
  function packageKey(value) {
    return canonicalPackage(value).replace(/@.*$/, "").replace(/:[^/]*$/, "").replace(/(^|\/)docker-([^/]+)$/, "$1$2");
  }

  function normalizedToken(value) {
    return packageKey(value).replace(/[^a-z0-9]+/g, "");
  }

  function sameVersion(left, right) {
    return bareVersion(left) === bareVersion(right);
  }

  function bareVersion(value) {
    return String(value || "").replace(/@.*$/, "").replace(/^v(?=\d)/, "");
  }

  // Renovate titles shorten a version: a major update to its major, so "to v95"
  // is 95.1.1, and a variant to its number, so "to v2.32.3" is 2.32.3-pg16.
  function coversVersion(title, version) {
    const to = bareVersion(title);
    const full = bareVersion(version);
    return Boolean(to) && (to === full || full.startsWith(to + "-") || (/^\d+$/.test(to) && full.startsWith(to + ".")));
  }

  function list(renovate, key) {
    return Array.isArray(renovate && renovate[key]) ? renovate[key] : [];
  }

  /* -------------------------------------------------------------- titles */

  const TITLE = /^(?:(?:chore|fix)\(deps\): )?update (?:(?:dependency|helm release) )?(\S+)(?: (monorepo|action|docker (?:tag|digest)|image tag))? to (\S*\d\S*)(?: \(([^#)][^)]*)\))?$/i;

  // What a Renovate PR or its commit moves, and to where. A monorepo names a
  // family, not a package. A trailing scope such as "(adguard secondary)" names
  // the one workload it is for.
  function parseTitle(title) {
    const match = String(title || "").trim().match(TITLE);
    return match ? { subject: match[1], family: /^monorepo$/i.test(match[2] || ""), to: match[3], scope: match[4] || "" } : null;
  }

  // An image is known by its repository, a chart by its name.
  function itemPackage(item, kind) {
    return packageKey(kind === "chart" ? item.chart || item.name : item.imageRepo || item.image);
  }

  function scopedElsewhere(scope, item) {
    if (!scope) return false;
    const name = normalizedToken(item.name || item.id);
    return ![normalizedToken(scope), normalizedToken(scope).replace(/primary$/, "")].includes(name);
  }

  // How surely a title is about this item. The package itself settles it. A
  // shared word such as immich counts only when the version agrees too, or an
  // Immich release would claim its database.
  function titleScore(title, item, kind) {
    const update = parseTitle(title);
    if (!update || scopedElsewhere(update.scope, item)) return 0;
    const covers = coversVersion(update.to, item.latestVersion);
    if (!update.family && packageKey(update.subject) === itemPackage(item, kind)) return covers ? 3 : 2;
    if (!covers) return 0;
    const subject = normalizedToken(update.subject);
    return [itemPackage(item, kind).split("/").pop(), item.name].some((value) => {
      const token = normalizedToken(value);
      return token.length >= 4 && subject.length >= 4 && (token.includes(subject) || subject.includes(token));
    }) ? 1 : 0;
  }

  function bestTitle(entries, item, kind) {
    let best = null;
    let bestScore = 0;
    for (const entry of entries) {
      const score = titleScore(entry && entry.title, item, kind);
      if (score > bestScore) {
        best = entry;
        bestScore = score;
      }
    }
    return best;
  }

  /* -------------------------------------------------------- dependencies */

  function findDependency(item, renovate, kind) {
    const wanted = itemPackage(item, kind);
    const found = list(renovate, "detectedDependencies").filter((dependency) => packageKey(dependency && dependency.name) === wanted);
    return found.find((dependency) => dependency.updates && dependency.updates.length) || found[0] || null;
  }

  function happenedAfter(left, right) {
    const leftTime = Date.parse(String(left || ""));
    const rightTime = Date.parse(String(right || ""));
    return Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime > rightTime;
  }

  // Set by a chart's or an operator's defaults, so no line in Git names them.
  const CHART_MANAGED_IMAGE_REPOS = new Set([
    "grafana/grafana",
    "kiwigrid/k8s-sidecar",
    "kube-state-metrics/kube-state-metrics",
    "prometheus-operator/prometheus-operator",
    "prometheus/alertmanager",
    "prometheus/blackbox-exporter",
    "prometheus/node-exporter",
    "prometheus/prometheus",
    "tailscale/k8s-operator",
    "tailscale/tailscale",
    "valkey/valkey",
  ]);

  /* ------------------------------------------------------------- verdict */

  const HELD = {
    closed: "Its PR was closed without merging. Reopen it from Renovate's dashboard.",
    scheduled: "Renovate opens this PR in its scheduled window.",
    approval: "Renovate waits for approval on its dashboard.",
    error: "Renovate failed on this update and will retry.",
  };

  // `merged` holds the Renovate commits already on master, newest first. A PR
  // beats everything; after it, the first fact that explains the wait wins.
  function classifyUpdate(item, renovate, checkedAt, options) {
    const { kind = "image", merged = [] } = options || {};
    if (!item || item.status !== "update") return { kind: "current" };

    if (kind === "image" && CHART_MANAGED_IMAGE_REPOS.has(itemPackage(item, kind))) {
      return { kind: "chart-managed", detail: "The chart sets this image, so it moves when the chart does." };
    }
    const node = kind === "image" && itemPackage(item, kind) === "node" && String(item.currentVersion || "").match(/^(\d+)-alpine$/);
    if (node) return { kind: "version-policy", detail: "Renovate keeps this tag on the Node " + node[1] + " line." };

    const dependency = findDependency(item, renovate, kind);
    const commit = bestTitle(merged.filter((entry) => coversVersion((parseTitle(entry.title) || {}).to, item.latestVersion)), item, kind);
    const inGit = [item.specVersion, dependency && dependency.currentValue]
      .some((version) => version && !sameVersion(version, item.currentVersion) && sameVersion(version, item.latestVersion));
    if (commit || inGit) {
      return { kind: "merged", at: commit ? commit.at : "", url: commit ? commit.url : "", detail: "Git has " + bareVersion(item.latestVersion) + ". Flux has not made it live yet." };
    }

    const pr = bestTitle(list(renovate, "openPrs"), item, kind);
    if (pr) return { kind: "open-pr", number: Number(pr.number || 0), url: String(pr.url || ""), detail: String(pr.title || "") };

    if (bestTitle(list(renovate, "rateLimitedUpdates"), item, kind)) {
      return { kind: "queued", detail: "Renovate opens this PR when one of the open ones closes." };
    }
    const held = bestTitle(list(renovate, "heldUpdates"), item, kind);
    if (held && HELD[held.reason]) return { kind: held.reason, number: Number(held.number || 0), detail: HELD[held.reason] };

    // Without Renovate's list of dependencies there is no telling why.
    if (list(renovate, "detectedDependencies").length && !dependency) {
      return kind === "image" && sameVersion(item.currentVersion, item.latestVersion)
        ? { kind: "floating", detail: "Git asks for " + item.currentVersion + ", which names no version, so Renovate has nothing to compare. Pin a full version." }
        : { kind: "untracked", detail: "This is not among the dependencies Renovate reads from Git." };
    }
    // Only a run that finished well has had its say on this version.
    const lastRun = renovate && renovate.lastRun;
    const failed = lastRun && lastRun.conclusion && lastRun.conclusion !== "success";
    if (failed || happenedAfter(item.latestSeenAt || checkedAt, lastRun && lastRun.updatedAt)) {
      return { kind: "new", detail: failed ? "The last Renovate run failed. The next good one opens a PR." : "Found after the last Renovate run. The next one opens a PR." };
    }
    if (dependency && !(dependency.updates || []).some((version) => sameVersion(version, item.latestVersion))) {
      return { kind: "skipped", detail: "Renovate has run since this came out and proposed nothing. A rule in renovate.json is holding it back." };
    }
    return { kind: "missing", detail: "Renovate has not opened a PR." };
  }

  return {
    bareVersion,
    canonicalPackage,
    classifyUpdate,
    coversVersion,
    findDependency,
    packageKey,
    parseTitle,
    titleScore,
  };
});
