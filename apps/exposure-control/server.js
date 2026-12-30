const http = require("node:http");
const https = require("node:https");
const crypto = require("node:crypto");
const powerLedger = require("./power-ledger.js");
const activityFeed = require("./activity-feed.js");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { URL } = require("node:url");
const { parseDependencyDashboard } = require("./renovate-dashboard");
const { createExposureCore, ExposureError, normalizeAuthMode } = require("./exposure-core.js");
const { createAccessVerifier, describeError, AccessTokenError } = require("./access-jwt.js");
const { createJellyfin } = require("./jellyfin.js");
const { createDnsUsage } = require("./dns-usage.js");
const { createRestarts, RestartsError } = require("./restarts.js");

const CONFIGURED_BASE_DOMAIN = String(
  process.env.PUBLIC_DOMAIN || process.env.BASE_DOMAIN || process.env.base_domain || "",
).trim();

function expandBaseDomainTokens(value) {
  const replacement = CONFIGURED_BASE_DOMAIN || "${BASE_DOMAIN}";
  return String(value || "")
    .replace(/\$\{BASE_DOMAIN\}/g, replacement)
    .replace(/\$\{base_domain\}/g, replacement);
}

function expandBaseDomainTokensDeep(value) {
  if (typeof value === "string") return expandBaseDomainTokens(value);
  if (Array.isArray(value)) return value.map((item) => expandBaseDomainTokensDeep(item));
  if (!value || typeof value !== "object") return value;
  const expanded = {};
  for (const [key, item] of Object.entries(value)) {
    expanded[key] = expandBaseDomainTokensDeep(item);
  }
  return expanded;
}

const PORT = Number(process.env.PORT || "8080");
const APP_DIR = process.env.APP_DIR || "/app";
const DATA_DIR = process.env.DATA_DIR || "/data";
const STATE_FILE = path.join(DATA_DIR, "state.json");
const AUDIT_FILE = path.join(DATA_DIR, "audit.json");
const SERVICES_FILE = process.env.SERVICES_FILE || path.join(APP_DIR, "services.json");
const TRAVEL_CONFIG_FILE =
  process.env.TRAVEL_CONFIG_FILE || path.join(APP_DIR, "travel.json");
const PUBLIC_DOMAIN = expandBaseDomainTokens(
  process.env.PUBLIC_DOMAIN || process.env.BASE_DOMAIN || process.env.base_domain || "${BASE_DOMAIN}",
).toLowerCase();
const SHARE_HOST_PREFIX = (
  process.env.SHARE_HOST_PREFIX || "${SHARE_HOST_PREFIX}"
).toLowerCase();
const ERICAKNIGHT_DOMAIN = String(process.env.ERICAKNIGHT_DOMAIN || "").trim().toLowerCase();
const CONTROL_PANEL_HOST = expandBaseDomainTokens(
  process.env.CONTROL_PANEL_HOST || "controlpanel.${BASE_DOMAIN}",
).toLowerCase();
const DEFAULT_EXPIRY_HOURS = Number(process.env.DEFAULT_EXPIRY_HOURS || "1");
const RECONCILE_INTERVAL_SECONDS = Number(
  process.env.RECONCILE_INTERVAL_SECONDS || "30",
);
const DEFAULT_AUTH_MODE =
  normalizeAuthMode(process.env.DEFAULT_AUTH_MODE) || "cloudflare-access";
// Without a team domain, cloudflare-access shares reject every request.
const CF_ACCESS_TEAM_DOMAIN = String(process.env.CF_ACCESS_TEAM_DOMAIN || "").trim();
// Read-only Cloudflare token for the zone record-usage reading on Overview.
const CLOUDFLARE_DNS_READ_TOKEN = String(process.env.CLOUDFLARE_DNS_READ_TOKEN || "").trim();
const DNS_USAGE_ZONE = String(process.env.DNS_USAGE_ZONE || PUBLIC_DOMAIN || "").trim();
const JELLYFIN_URL = process.env.JELLYFIN_URL;
const JELLYFIN_API_KEY = String(process.env.JELLYFIN_API_KEY || "").trim();
const SHARE_RATE_LIMIT_REQUESTS = clampInt(
  process.env.SHARE_RATE_LIMIT_REQUESTS,
  120,
  30,
  2000,
);
const SHARE_RATE_LIMIT_WINDOW_SECONDS = clampInt(
  process.env.SHARE_RATE_LIMIT_WINDOW_SECONDS,
  60,
  10,
  3600,
);
const IMAGE_UPDATES_CACHE_FILE = path.join(DATA_DIR, "image-updates-cache.json");
const IMAGE_UPDATE_CACHE_TTL_HOURS = clampInt(
  process.env.IMAGE_UPDATE_CACHE_TTL_HOURS,
  12,
  1,
  24 * 30,
);
const IMAGE_UPDATE_HTTP_TIMEOUT_MS = clampInt(
  process.env.IMAGE_UPDATE_HTTP_TIMEOUT_MS,
  6000,
  2000,
  15000,
);
const TRAVEL_CACHE_TTL_SECONDS = clampInt(
  process.env.TRAVEL_CACHE_TTL_SECONDS,
  30,
  5,
  600,
);
const TRAVEL_HTTP_TIMEOUT_MS = clampInt(
  process.env.TRAVEL_HTTP_TIMEOUT_MS,
  4000,
  1500,
  15000,
);
const IMAGE_UPDATE_NAMESPACES = String(
  process.env.IMAGE_UPDATE_NAMESPACES ||
    "default,monitoring,tailscale,public-edge",
)
  .split(",")
  .map((v) => v.trim())
  .filter(Boolean);
const IMAGE_UPDATE_CONCURRENCY = clampInt(
  process.env.IMAGE_UPDATE_CONCURRENCY,
  6,
  1,
  20,
);
const IMAGE_UPDATE_MAX_WORKLOADS = clampInt(
  process.env.IMAGE_UPDATE_MAX_WORKLOADS,
  120,
  10,
  500,
);
const IMAGE_UPDATE_TAG_PAGE_LIMIT = clampInt(
  process.env.IMAGE_UPDATE_TAG_PAGE_LIMIT,
  16,
  1,
  40,
);
const IMAGE_UPDATE_EXCLUDED_WORKLOADS = new Set(
  String(process.env.IMAGE_UPDATE_EXCLUDED_WORKLOADS || "blog,mmcal")
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean),
);
const HELM_UPDATE_CACHE_TTL_HOURS = clampInt(
  process.env.HELM_UPDATE_CACHE_TTL_HOURS,
  12,
  1,
  24 * 30,
);
const HELM_UPDATE_HTTP_TIMEOUT_MS = clampInt(
  process.env.HELM_UPDATE_HTTP_TIMEOUT_MS,
  8000,
  2000,
  20000,
);
const HELM_UPDATE_CONCURRENCY = clampInt(
  process.env.HELM_UPDATE_CONCURRENCY,
  4,
  1,
  12,
);
const HELM_UPDATES_CACHE_FILE = path.join(DATA_DIR, "helm-updates-cache.json");
const KUBE_SERVICE_HOST = process.env.KUBERNETES_SERVICE_HOST || "";
const KUBE_SERVICE_PORT = process.env.KUBERNETES_SERVICE_PORT_HTTPS || "443";
const KUBE_TOKEN_FILE =
  "/var/run/secrets/kubernetes.io/serviceaccount/token";
const KUBE_CA_FILE = "/var/run/secrets/kubernetes.io/serviceaccount/ca.crt";
const TRANSMISSION_VPN_NAMESPACE =
  process.env.TRANSMISSION_VPN_NAMESPACE || "default";
const TRANSMISSION_VPN_CONTROL_CONFIGMAP =
  process.env.TRANSMISSION_VPN_CONTROL_CONFIGMAP || "transmission-vpn-control";
const TRANSMISSION_VPN_RUNTIME_CONFIGMAP_FALLBACK =
  process.env.TRANSMISSION_VPN_RUNTIME_CONFIGMAP || "transmission-vpn-state";
const TRANSMISSION_VPN_WEBUI_URL = expandBaseDomainTokens(
  process.env.TRANSMISSION_VPN_WEBUI_URL || "https://torrent-vpn.${BASE_DOMAIN}",
);
const GRAFANA_URL = expandBaseDomainTokens(
  process.env.GRAFANA_URL || "https://grafana.${BASE_DOMAIN}",
).replace(/\/+$/, "");
const RESOURCE_ADVISOR_UI_URL =
  process.env.RESOURCE_ADVISOR_UI_URL ||
  "http://resource-advisor-exporter.monitoring.svc.cluster.local:8081/api/ui.json";
const PROMETHEUS_URL = process.env.PROMETHEUS_URL ||
  "http://prometheus-operated.monitoring.svc.cluster.local:9090";
const METRICS_CACHE_TTL_SECONDS = clampInt(process.env.METRICS_CACHE_TTL_SECONDS, 30, 5, 300);
const METRICS_HTTP_TIMEOUT_MS = clampInt(process.env.METRICS_HTTP_TIMEOUT_MS, 4000, 100, 10000);
const METRICS_MAX_RANGE_HOURS = clampInt(process.env.METRICS_MAX_RANGE_HOURS, 168, 1, 168);
const METRICS_MAX_POINTS = clampInt(process.env.METRICS_MAX_POINTS, 300, 2, 300);
const METRICS_MAX_RESPONSE_BYTES = 150_000;
const METRICS_MAX_UPSTREAM_BYTES = 1024 * 1024;
const METRICS_MAX_CACHE_ENTRIES = 128;
const GITHUB_API_URL = String(
  process.env.GITHUB_API_URL || "https://api.github.com",
).replace(/\/+$/, "");
const GITHUB_REPOSITORY = String(process.env.GITHUB_REPOSITORY || "").trim();
const GITHUB_TOKEN = String(process.env.GITHUB_TOKEN || "").trim();
const RENOVATE_WORKFLOW_FILE = String(
  process.env.RENOVATE_WORKFLOW_FILE || "renovate.yaml",
).trim();
const RENOVATE_WORKFLOW_REF = String(
  process.env.RENOVATE_WORKFLOW_REF || "master",
).trim();
const RENOVATE_STATUS_CACHE_TTL_SECONDS = clampInt(
  process.env.RENOVATE_STATUS_CACHE_TTL_SECONDS,
  60,
  10,
  600,
);
const SECRET_EDITOR_BRANCH = String(
  process.env.SECRET_EDITOR_BRANCH || RENOVATE_WORKFLOW_REF || "master",
).trim();
const SECRET_EDITOR_NAMESPACES = String(
  process.env.SECRET_EDITOR_NAMESPACES ||
    "default,cert-manager,democratic-csi,flux-system,monitoring,public-edge,tailscale",
)
  .split(",")
  .map((v) => v.trim())
  .filter(Boolean);
const SECRET_EDITOR_NAMESPACE_SET = new Set(SECRET_EDITOR_NAMESPACES);
const SECRET_EDITOR_REPO_ROOT = String(
  process.env.SECRET_EDITOR_REPO_ROOT || "infrastructure/secrets",
).replace(/^\/+|\/+$/g, "");
const SECRET_EDITOR_SOPS_RECIPIENT = String(
  process.env.SECRET_EDITOR_SOPS_RECIPIENT ||
    "age1hz8ustuz5mtmuc744xg7rllqew9z6yc99607fhuva3n79s7769sqj4jlkz",
).trim();
const SECRET_EDITOR_JOB_IMAGE = String(
  process.env.SECRET_EDITOR_JOB_IMAGE || "alpine:3.23",
).trim();
const SECRET_EDITOR_HELPER_CONFIGMAP = String(
  process.env.SECRET_EDITOR_HELPER_CONFIGMAP || "exposure-control-app-files",
).trim();
const SECRET_EDITOR_GIT_AUTHOR_NAME = String(
  process.env.SECRET_EDITOR_GIT_AUTHOR_NAME || "rangoonpulse controlpanel",
).trim();
const SECRET_EDITOR_GIT_AUTHOR_EMAIL = String(
  process.env.SECRET_EDITOR_GIT_AUTHOR_EMAIL || "controlpanel@khzaw.dev",
).trim();
const ACTIVITY_BRANCH = String(
  process.env.ACTIVITY_BRANCH || SECRET_EDITOR_BRANCH || "master",
).trim();
const ACTIVITY_ROOT_KUSTOMIZATION = String(
  process.env.ACTIVITY_ROOT_KUSTOMIZATION || "flux-system",
).trim();
const ACTIVITY_CACHE_TTL_SECONDS = clampInt(
  process.env.ACTIVITY_CACHE_TTL_SECONDS,
  30,
  5,
  600,
);
const SECRET_EDITOR_JOB_TIMEOUT_SECONDS = clampInt(
  process.env.SECRET_EDITOR_JOB_TIMEOUT_SECONDS,
  180,
  30,
  600,
);
const SECRET_EDITOR_CACHE_TTL_SECONDS = clampInt(
  process.env.SECRET_EDITOR_CACHE_TTL_SECONDS,
  300,
  30,
  1800,
);
const SECRET_EDITOR_FLUX_SOURCE_NAME = String(
  process.env.SECRET_EDITOR_FLUX_SOURCE_NAME || "flux-system",
).trim();
const SECRET_EDITOR_FLUX_KUSTOMIZATION_NAME = String(
  process.env.SECRET_EDITOR_FLUX_KUSTOMIZATION_NAME || "secrets",
).trim();
const SECRET_EDITOR_FLUX_NAMESPACE = String(
  process.env.SECRET_EDITOR_FLUX_NAMESPACE || "flux-system",
).trim();
const MANAGED_JOBS = [
  {
    id: "power-cost-ledger",
    title: "Power ledger",
    namespace: "default",
    cronJob: "power-cost-ledger",
    description: "Saves the month's power cost to PostgreSQL.",
    repoPath: "apps/media-postgres/power-ledger/cronjob.yaml",
    fluxKustomization: "media-postgres",
  },
  {
    id: "resource-advisor-capacity-snapshot",
    title: "Capacity snapshot",
    namespace: "monitoring",
    cronJob: "resource-advisor-capacity-snapshot",
    description: "Publishes CPU capacity for the Git and CI checks.",
    repoPath: "infrastructure/resource-advisor/cronjob-capacity-snapshot.yaml",
    fluxKustomization: "resource-advisor",
  },
  {
    id: "truenas-management-plane-refresh",
    title: "TrueNAS refresh",
    namespace: "democratic-csi",
    cronJob: "truenas-management-plane-refresh",
    description: "Restarts the TrueNAS management services before they crowd out its memory.",
    repoPath: "infrastructure/storage/democratic-csi/truenas-maintenance-cronjob.yaml",
    fluxKustomization: "democratic-csi",
  },
  {
    id: "resource-advisor-report",
    title: "Advisor report",
    namespace: "monitoring",
    cronJob: "resource-advisor-report",
    description: "Writes the report behind Tuning.",
    repoPath: "infrastructure/resource-advisor/cronjob-report.yaml",
    fluxKustomization: "resource-advisor",
  },
  {
    id: "resource-advisor-apply-pr",
    title: "Advisor PR",
    namespace: "monitoring",
    cronJob: "resource-advisor-apply-pr",
    description: "Opens a PR with the tuning changes that are safe to apply.",
    repoPath: "infrastructure/resource-advisor/cronjob-apply-pr.yaml",
    fluxKustomization: "resource-advisor",
  },
];
const MANAGED_JOB_BY_ID = new Map(MANAGED_JOBS.map((job) => [job.id, job]));
const SITE_DEPLOYMENTS = [
  {
    id: "blog",
    title: "Blog",
    description: "Personal site and blog promoted from the latest ghcr.io/khzaw/blog image tag.",
    url: "https://" + PUBLIC_DOMAIN,
    imageRepository: "blog",
    imagePolicy: "blog",
    imageUpdateAutomation: "blog",
    gitRepository: "flux-system",
    kustomization: "blog",
    helmRelease: "blog",
    namespace: "default",
    imageRepo: "ghcr.io/khzaw/blog",
  },
  {
    id: "mmcal",
    title: "MMCal",
    description: "Static Myanmar calendar site promoted from the latest ghcr.io/khzaw/mmcal image tag.",
    url: "https://mmcal." + PUBLIC_DOMAIN,
    imageRepository: "mmcal",
    imagePolicy: "mmcal",
    imageUpdateAutomation: "mmcal",
    gitRepository: "flux-system",
    kustomization: "mmcal",
    helmRelease: "mmcal",
    namespace: "default",
    imageRepo: "ghcr.io/khzaw/mmcal",
  },
  {
    id: "ericaknight",
    title: "Erica Knight",
    description: "Public portfolio site promoted through Flux image automation.",
    url: ERICAKNIGHT_DOMAIN ? "https://" + ERICAKNIGHT_DOMAIN : null,
    imageRepository: "ericaknight",
    imagePolicy: "ericaknight",
    imageUpdateAutomation: "ericaknight",
    gitRepository: "flux-system",
    kustomization: "ericaknight",
    helmRelease: "ericaknight",
    namespace: "default",
    imageRepo: "ghcr.io/khzaw/ericaknight",
  },
  {
    id: "lofi",
    title: "lofi radio",
    description: "Public lofi stream player promoted from the latest ghcr.io/khzaw/lofi-radio-fm image tag.",
    url: ERICAKNIGHT_DOMAIN ? "https://lofi." + ERICAKNIGHT_DOMAIN : null,
    imageRepository: "lofi",
    imagePolicy: "lofi",
    imageUpdateAutomation: "lofi",
    gitRepository: "flux-system",
    kustomization: "lofi",
    helmRelease: "lofi",
    namespace: "default",
    imageRepo: "ghcr.io/khzaw/lofi-radio-fm",
  },
  {
    id: "itvp",
    title: "ITVP",
    description: "Interview-prep site promoted from the latest ghcr.io/khzaw/interview-prep image tag.",
    url: "https://itvp." + PUBLIC_DOMAIN,
    imageRepository: "interview-prep",
    imagePolicy: "interview-prep",
    imageUpdateAutomation: "interview-prep",
    gitRepository: "flux-system",
    kustomization: "interview-prep",
    helmRelease: "interview-prep",
    namespace: "default",
    imageRepo: "ghcr.io/khzaw/interview-prep",
    aliases: ["interview-prep"],
  },
  {
    id: "rangoon-mapper",
    title: "Rangoon Mapper",
    description: "Project Rangoon map site promoted from the latest ghcr.io/projectrangoon/rangoon-mapper image tag.",
    url: "https://rangoonmapper." + PUBLIC_DOMAIN,
    imageRepository: "rangoon-mapper",
    imagePolicy: "rangoon-mapper",
    imageUpdateAutomation: "rangoon-mapper",
    gitRepository: "flux-system",
    kustomization: "rangoon-mapper",
    helmRelease: "rangoon-mapper",
    namespace: "default",
    imageRepo: "ghcr.io/projectrangoon/rangoon-mapper",
  },
  {
    id: "retirement",
    title: "Retirement",
    description: "Private retirement planner promoted from the latest ghcr.io/khzaw/retirement image tag.",
    url: "https://retirement." + PUBLIC_DOMAIN,
    imageRepository: "retirement",
    imagePolicy: "retirement",
    imageUpdateAutomation: "retirement",
    gitRepository: "flux-system",
    kustomization: "retirement",
    helmRelease: "retirement",
    namespace: "default",
    imageRepo: "ghcr.io/khzaw/retirement",
  },
  {
    id: "docs",
    title: "Docs",
    description: "Starlight documentation site promoted from the latest ghcr.io/khzaw/rangoonpulse-docs image tag.",
    url: "https://rangoonpulse." + PUBLIC_DOMAIN + "/docs/",
    imageRepository: "docs",
    imagePolicy: "docs",
    imageUpdateAutomation: "docs",
    gitRepository: "flux-system",
    kustomization: "docs",
    helmRelease: "docs",
    namespace: "default",
    imageRepo: "ghcr.io/khzaw/rangoonpulse-docs",
  },
  {
    id: "neoburglish",
    title: "neoburglish",
    description: "Public Burmese typing page promoted from the latest ghcr.io/khzaw/neoburglish image tag.",
    url: "https://neoburglish." + PUBLIC_DOMAIN,
    imageRepository: "neoburglish",
    imagePolicy: "neoburglish",
    imageUpdateAutomation: "neoburglish",
    gitRepository: "flux-system",
    kustomization: "neoburglish",
    helmRelease: "neoburglish",
    namespace: "default",
    imageRepo: "ghcr.io/khzaw/neoburglish",
  },
];
const SITE_DEPLOYMENT_BY_ID = new Map();
for (const deployment of SITE_DEPLOYMENTS) {
  SITE_DEPLOYMENT_BY_ID.set(deployment.id, deployment);
  for (const alias of deployment.aliases || []) SITE_DEPLOYMENT_BY_ID.set(alias, deployment);
}
const SITE_DEPLOY_RECONCILE_WAIT_MS = clampInt(
  process.env.SITE_DEPLOY_RECONCILE_WAIT_MS,
  15000,
  0,
  60000,
);
const MANAGED_JOB_LOG_TAIL_LINES = clampInt(
  process.env.MANAGED_JOB_LOG_TAIL_LINES,
  160,
  20,
  500,
);

const metrics = {
  enableTotal: 0,
  updateTotal: 0,
  disableTotal: 0,
  emergencyDisableTotal: 0,
  expiredDisableTotal: 0,
  shareAllowedTotal: 0,
  shareDeniedDisabledTotal: 0,
  shareDeniedAuthTotal: 0,
  shareDeniedRateLimitedTotal: 0,
  reconcileErrorsTotal: 0,
  lastReconcileTimestampSeconds: Math.floor(Date.now() / 1000),
  travelLastSnapshotTimestampSeconds: 0,
  travelSummaryState: "unknown",
  travelConnectorReady: 0,
  travelConnectorRoutesOk: 0,
  metricsProxyRequests: { success: 0, error: 0 },
  metricsProxyCacheHits: 0,
};

const rateLimits = new Map();
const kubePodsCache = new Map();
const kubeNodePlatformCache = new Map();
const registryTagCache = new Map();
const registryManifestCache = new Map();
const travelSnapshotCache = {
  promise: null,
  snapshot: null,
  ts: 0,
};
const activityCache = { ts: 0, snapshot: null, promise: null };
// A commit's file list never changes, so each one is read from GitHub once.
const activityCommitFiles = new Map();
const renovateStatusCache = {
  promise: null,
  snapshot: null,
  ts: 0,
};
const secretsTreeCache = {
  promise: null,
  snapshot: null,
  ts: 0,
};
const managedSecretsCache = {
  promise: null,
  snapshot: null,
  ts: 0,
};
let secretEditorInFlight = false;
let imageUpdateRefreshPromise = null;
let helmUpdateRefreshPromise = null;
const helmRepoIndexCache = new Map();
const MOVING_TAG_FAMILY_TOKENS = new Set(["ls", "r", "rev", "build"]);

function nowIso() {
  return new Date().toISOString();
}

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  if (n < min) return min;
  if (n > max) return max;
  return Math.trunc(n);
}

function normalizeTransmissionVpnMode(value) {
  const mode = String(value || "").toLowerCase();
  if (mode === "direct" || mode === "vpn") return mode;
  return null;
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// A share is a temporary public link for people; an agent host is a standing
// endpoint for a machine client and is left out of temporary-share posture.
const SERVICE_KINDS = new Set(["share", "agent"]);

function loadServices() {
  const raw = fs.readFileSync(SERVICES_FILE, "utf8");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("services.json must be an array");
  for (const svc of parsed) {
    if (!svc.id || !svc.target)
      throw new Error("each service requires id and target");
    const authMode = normalizeAuthMode(svc.authMode);
    if (svc.authMode && !authMode) {
      throw new Error(
        "invalid authMode for service " + svc.id + ": " + svc.authMode,
      );
    }
    if (svc.accessAud !== undefined && (typeof svc.accessAud !== "string" || !svc.accessAud.trim())) {
      throw new Error("accessAud for service " + svc.id + " must be a non-empty string");
    }
    if (svc.kind !== undefined && !SERVICE_KINDS.has(svc.kind)) {
      throw new Error("invalid kind for service " + svc.id + ": " + svc.kind);
    }
  }
  return parsed.map((svc) => ({
    ...svc,
    target: expandBaseDomainTokens(svc.target),
  }));
}

function loadTravelConfig() {
  const raw = fs.readFileSync(TRAVEL_CONFIG_FILE, "utf8");
  const parsed = expandBaseDomainTokensDeep(JSON.parse(raw));
  if (!parsed || typeof parsed !== "object") {
    throw new Error("travel.json must be an object");
  }
  if (!Array.isArray(parsed.bundles)) {
    throw new Error("travel.json bundles must be an array");
  }
  if (!Array.isArray(parsed.targets)) {
    throw new Error("travel.json targets must be an array");
  }
  return {
    connector: parsed.connector && typeof parsed.connector === "object" ? parsed.connector : {},
    bundles: parsed.bundles.map((bundle) => ({
      id: String(bundle.id || "").trim(),
      name: String(bundle.name || bundle.id || "").trim(),
      description: String(bundle.description || "").trim(),
    })).filter((bundle) => bundle.id),
    targets: parsed.targets.map((target) => ({
      id: String(target.id || "").trim(),
      name: String(target.name || target.id || "").trim(),
      url: expandBaseDomainTokens(String(target.url || "").trim()),
      access: String(target.access || "tailnet-private").trim(),
      bundle: String(target.bundle || "essentials").trim(),
      priority: Number(target.priority || 0),
      probe: target.probe && typeof target.probe === "object" ? target.probe : {},
    })).filter((target) => target.id && target.url),
  };
}

function defaultState(services) {
  return {
    exposures: Object.fromEntries(
      services.map((svc) => [svc.id, { enabled: false, expiresAt: null, updatedAt: nowIso() }]),
    ),
  };
}

function loadState(services) {
  ensureDataDir();
  const knownIds = new Set(services.map((svc) => svc.id));
  if (!fs.existsSync(STATE_FILE)) {
    const fresh = defaultState(services);
    fs.writeFileSync(STATE_FILE, JSON.stringify(fresh, null, 2));
    console.log("state: created fresh (no prior state file)");
    return fresh;
  }
  try {
    const raw = fs.readFileSync(STATE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object")
      throw new Error("state root must be object");
    if (!parsed.exposures || typeof parsed.exposures !== "object")
      parsed.exposures = {};
    Object.keys(parsed.exposures)
      .filter((id) => !knownIds.has(id))
      .forEach((id) => console.log('state: pruning stale service entry "' + id + '"'));
    const exposures = Object.fromEntries(
      services.map((svc) => [
        svc.id,
        parsed.exposures[svc.id] ?? { enabled: false, expiresAt: null, updatedAt: nowIso() },
      ]),
    );
    return { ...parsed, exposures };
  } catch (err) {
    console.error("failed to read state file, rebuilding:", err.message);
    const fresh = defaultState(services);
    fs.writeFileSync(STATE_FILE, JSON.stringify(fresh, null, 2));
    return fresh;
  }
}

function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function appendAuditEntry(entry) {
  fs.appendFileSync(
    AUDIT_FILE,
    JSON.stringify({ ...entry, ts: nowIso() }) + "\n",
  );
}

function loadAuditEntries(limit) {
  if (!fs.existsSync(AUDIT_FILE)) return [];
  const lines = fs
    .readFileSync(AUDIT_FILE, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean);
  const entries = [];
  for (let i = lines.length - 1; i >= 0 && entries.length < limit; i--) {
    try {
      entries.push(JSON.parse(lines[i]));
    } catch {}
  }
  return entries;
}

function servicePublicHost(service) {
  if (service.publicHostOverride) {
    return expandBaseDomainTokens(service.publicHostOverride);
  }
  return SHARE_HOST_PREFIX + service.id + "." + PUBLIC_DOMAIN;
}

function getHost(req) {
  const raw = req.headers.host || "";
  return String(raw).split(":")[0].toLowerCase();
}

function getClientIp(req) {
  const cfIp = String(req.headers["cf-connecting-ip"] || "").trim();
  if (cfIp) return cfIp;
  const xff = String(req.headers["x-forwarded-for"] || "")
    .split(",")[0]
    .trim();
  if (xff) return xff;
  return String(req.socket.remoteAddress || "unknown");
}

function checkShareRateLimit(req, serviceId) {
  const now = Date.now();
  const key = serviceId + ":" + getClientIp(req);
  const windowMs = SHARE_RATE_LIMIT_WINDOW_SECONDS * 1000;
  const existing = rateLimits.get(key);

  if (!existing || now - existing.startMs >= windowMs) {
    rateLimits.set(key, { startMs: now, count: 1 });
    return true;
  }

  if (existing.count >= SHARE_RATE_LIMIT_REQUESTS) {
    return false;
  }

  rateLimits.set(key, { ...existing, count: existing.count + 1 });
  return true;
}

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "x-frame-options": "DENY",
};

const HTML_CONTENT_SECURITY_POLICY_BASE = [
  "default-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "connect-src 'self'",
];

function htmlContentSecurityPolicy(inlineScriptHashes) {
  const scriptSources = ["'self'", ...(inlineScriptHashes || [])];
  return HTML_CONTENT_SECURITY_POLICY_BASE.concat(
    "script-src " + scriptSources.join(" "),
  ).join("; ");
}

function securityHeadersFor(contentType, inlineScriptHashes) {
  const headers = { ...SECURITY_HEADERS };
  if (String(contentType || "").toLowerCase().startsWith("text/html")) {
    headers["content-security-policy"] =
      htmlContentSecurityPolicy(inlineScriptHashes);
  }
  return headers;
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...securityHeadersFor("application/json; charset=utf-8"),
  });
  res.end(JSON.stringify(payload));
}

function sendText(res, statusCode, body) {
  const contentType = "text/plain; charset=utf-8";
  res.writeHead(statusCode, {
    "content-type": contentType,
    "cache-control": "no-store",
    ...securityHeadersFor(contentType),
  });
  res.end(body);
}

function sendBody(res, statusCode, body, contentType) {
  const resolvedContentType = contentType || "application/octet-stream";
  res.writeHead(statusCode, {
    "content-type": resolvedContentType,
    "cache-control": "no-store",
    ...securityHeadersFor(resolvedContentType),
  });
  res.end(body);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) return resolve({});
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("invalid json body"));
      }
    });
    req.on("error", reject);
  });
}

function readJsonFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonFile(filePath, value) {
  ensureDataDir();
  const tempPath = filePath + ".tmp-" + process.pid + "-" + Date.now();
  fs.writeFileSync(tempPath, JSON.stringify(value, null, 2));
  fs.renameSync(tempPath, filePath);
}

function parseImageReference(image) {
  const raw = String(image || "").trim();
  if (!raw) return null;
  let withoutDigest = raw;
  const digestIndex = withoutDigest.indexOf("@");
  if (digestIndex >= 0) withoutDigest = withoutDigest.slice(0, digestIndex);
  if (!withoutDigest) return null;

  const lastSlash = withoutDigest.lastIndexOf("/");
  const lastColon = withoutDigest.lastIndexOf(":");
  let tag = "latest";
  let imagePath = withoutDigest;
  if (lastColon > lastSlash) {
    tag = withoutDigest.slice(lastColon + 1);
    imagePath = withoutDigest.slice(0, lastColon);
  }

  const first = imagePath.split("/")[0] || "";
  const hasExplicitRegistry =
    first.includes(".") || first.includes(":") || first === "localhost";
  let registry = hasExplicitRegistry ? first : "docker.io";
  let repository = hasExplicitRegistry
    ? imagePath.slice(first.length + 1)
    : imagePath;
  if (!repository) return null;
  if ((registry === "docker.io" || registry === "index.docker.io") && !repository.includes("/")) {
    repository = "library/" + repository;
  }
  if (registry === "index.docker.io") registry = "docker.io";
  return { raw, registry, repository, tag };
}

function normalizeTagListingImageRef(imageRef) {
  if (!imageRef) return imageRef;

  // LinuxServer's lscr.io registry is backed by GHCR and exposes a very deep
  // tag list full of architecture/version aliases. Docker Hub publishes the
  // same release tags in a cleaner shape, which makes semver/comparable checks
  // materially more reliable for the control-panel updater.
  if (
    imageRef.registry === "lscr.io" &&
    imageRef.repository.startsWith("linuxserver/")
  ) {
    return {
      ...imageRef,
      registry: "docker.io",
    };
  }

  return imageRef;
}

function parseSemverTag(tag) {
  const s = String(tag || "").trim();
  const m = s.match(
    /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/,
  );
  if (!m) return null;
  return {
    raw: s,
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] || "",
  };
}

function compareSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (!a.prerelease && b.prerelease) return 1;
  if (a.prerelease && !b.prerelease) return -1;
  return a.prerelease.localeCompare(b.prerelease);
}

function isHashLikeTag(tag) {
  const s = String(tag || "").trim().toLowerCase();
  return (
    /^sha[-_][0-9a-f]{7,}$/.test(s) ||
    /^\d{9,}-[0-9a-f]{7,}$/.test(s) ||
    /^[0-9a-f]{12,}$/.test(s)
  );
}

function parseComparableTag(tag) {
  const raw = String(tag || "").trim();
  if (!raw || isHashLikeTag(raw)) return null;
  const parts = raw.match(/[A-Za-z]+|\d+/g);
  if (!parts || parts.length === 0) return null;

  const { tokens, hasVariableNumber } = parts.reduce(
    (acc, part, index) => {
      if (/^\d+$/.test(part)) {
        const variable = !acc.sawString || MOVING_TAG_FAMILY_TOKENS.has(acc.previousString);
        return {
          ...acc,
          hasVariableNumber: acc.hasVariableNumber || variable,
          tokens: [...acc.tokens, { type: "num", value: Number(part), raw: part, variable }],
        };
      }
      const lower = part.toLowerCase();
      const leadingVersionPrefix =
        index === 0 && lower === "v" && /^\d+$/.test(parts[1] || "");
      return {
        sawString: leadingVersionPrefix ? acc.sawString : true,
        previousString: leadingVersionPrefix ? acc.previousString : lower,
        hasVariableNumber: acc.hasVariableNumber,
        tokens: [...acc.tokens, { type: "str", value: lower, raw: part, variable: false }],
      };
    },
    { sawString: false, previousString: "", hasVariableNumber: false, tokens: [] },
  );

  if (!hasVariableNumber) return null;
  return { raw, tokens };
}

function sameComparableTagFamily(current, candidate) {
  if (!current || !candidate) return false;
  if (current.tokens.length !== candidate.tokens.length) return false;

  for (let i = 0; i < current.tokens.length; i++) {
    const base = current.tokens[i];
    const next = candidate.tokens[i];
    if (base.type !== next.type) return false;
    if (base.type === "str") {
      if (base.value !== next.value) return false;
      continue;
    }
    if (!base.variable && base.value !== next.value) return false;
  }

  return true;
}

function compareComparableTags(a, b) {
  if (!a || !b) return 0;
  const length = Math.min(a.tokens.length, b.tokens.length);
  for (let i = 0; i < length; i++) {
    const left = a.tokens[i];
    const right = b.tokens[i];
    if (left.type !== right.type) return 0;
    if (left.type === "str") {
      const diff = left.value.localeCompare(right.value);
      if (diff !== 0) return diff;
      continue;
    }
    if (left.value !== right.value) return left.value - right.value;
  }
  return a.raw.localeCompare(b.raw);
}

function extractImageDigest(imageId) {
  const m = String(imageId || "").match(/(sha256:[0-9a-f]{64})/i);
  return m ? m[1].toLowerCase() : "";
}

function shortDigest(digest) {
  const value = String(digest || "");
  if (!value) return "";
  return value.length <= 19 ? value : value.slice(0, 19) + "...";
}

function contentTypeBase(value) {
  return String(value || "").split(";")[0].trim().toLowerCase();
}

function isManifestListContentType(value) {
  const contentType = contentTypeBase(value);
  return (
    contentType === "application/vnd.oci.image.index.v1+json" ||
    contentType === "application/vnd.docker.distribution.manifest.list.v2+json"
  );
}

function selectManifestForPlatform(manifests, platform) {
  if (!Array.isArray(manifests) || manifests.length === 0) return null;
  const targetOs = String((platform && platform.os) || "linux").toLowerCase();
  const targetArch = String(
    (platform && platform.architecture) || "",
  ).toLowerCase();

  if (targetArch) {
    for (const manifest of manifests) {
      const itemPlatform = manifest && manifest.platform;
      if (!itemPlatform) continue;
      if (
        String(itemPlatform.os || "").toLowerCase() === targetOs &&
        String(itemPlatform.architecture || "").toLowerCase() === targetArch
      ) {
        return manifest;
      }
    }
  }

  return manifests[0];
}

function parseWwwAuthenticate(header) {
  const value = String(header || "");
  const space = value.indexOf(" ");
  if (space <= 0) return null;
  const scheme = value.slice(0, space).toLowerCase();
  const rest = value.slice(space + 1);
  const params = {};
  const re = /([a-zA-Z]+)="([^"]*)"/g;
  let match = null;
  while ((match = re.exec(rest))) {
    params[match[1].toLowerCase()] = match[2];
  }
  return { scheme, params };
}

function nextLinkUrl(linkHeader, baseUrl) {
  const m = String(linkHeader || "").match(/<([^>]+)>\s*;\s*rel="?next"?/i);
  if (!m) return null;
  try {
    return new URL(m[1], baseUrl).toString();
  } catch {
    return null;
  }
}

function requestHttps(urlString, options) {
  const opts = options || {};
  return new Promise((resolve, reject) => {
    const u = new URL(urlString);
    const req = https.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || 443,
        path: u.pathname + u.search,
        method: opts.method || "GET",
        headers: opts.headers || {},
        ca: opts.ca,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers || {},
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.setTimeout(opts.timeoutMs || IMAGE_UPDATE_HTTP_TIMEOUT_MS, () => {
      req.destroy(new Error("request timeout"));
    });
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

function requestUrl(urlString, options) {
  const opts = options || {};
  return new Promise((resolve, reject) => {
    const u = new URL(urlString);
    const client = u.protocol === "https:" ? https : http;
    const req = client.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: u.pathname + u.search,
        method: opts.method || "GET",
        headers: opts.headers || {},
        ca: opts.ca,
      },
      (res) => {
        const chunks = [];
        let bytes = 0;
        res.on("error", reject);
        res.on("data", (chunk) => {
          bytes += chunk.length;
          if (opts.maxBodyBytes && bytes > opts.maxBodyBytes) {
            res.destroy(new Error("upstream response exceeded size limit"));
            req.destroy();
            return;
          }
          chunks.push(Buffer.from(chunk));
        });
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers || {},
            body: opts.binary ? Buffer.concat(chunks) : Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.setTimeout(opts.timeoutMs || IMAGE_UPDATE_HTTP_TIMEOUT_MS, () => {
      req.destroy(new Error("request timeout"));
    });
    if (opts.totalTimeoutMs) {
      const deadline = setTimeout(() => req.destroy(new Error("request timeout")), opts.totalTimeoutMs);
      req.once("close", () => clearTimeout(deadline));
    }
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

function githubApiPath(pathname) {
  return GITHUB_API_URL + pathname;
}

function githubRepositoryPath() {
  return "/repos/" + GITHUB_REPOSITORY;
}

function githubHeaders(extra) {
  return {
    accept: "application/vnd.github+json",
    authorization: "Bearer " + GITHUB_TOKEN,
    "user-agent": "exposure-control/1.0",
    "x-github-api-version": "2022-11-28",
    ...(extra || {}),
  };
}

function githubConfigured() {
  return Boolean(GITHUB_TOKEN && GITHUB_REPOSITORY && RENOVATE_WORKFLOW_FILE);
}

function secretEditorConfigured() {
  return Boolean(GITHUB_TOKEN && GITHUB_REPOSITORY && SECRET_EDITOR_SOPS_RECIPIENT);
}

async function githubRequest(pathname, options) {
  if (!githubConfigured()) {
    throw new Error("GitHub workflow integration is not configured.");
  }

  const response = await requestHttps(githubApiPath(pathname), {
    method: (options && options.method) || "GET",
    headers: githubHeaders({
      ...(options && options.body ? { "content-type": "application/json" } : {}),
      ...((options && options.headers) || {}),
    }),
    body: options && options.body ? JSON.stringify(options.body) : undefined,
    timeoutMs: 10000,
  });

  if (response.statusCode === 204) return null;

  let parsed = null;
  try {
    parsed = response.body ? JSON.parse(response.body) : null;
  } catch {
    parsed = null;
  }

  if (response.statusCode < 200 || response.statusCode >= 300) {
    const message =
      (parsed && (parsed.message || parsed.error)) ||
      ("GitHub API request failed (" + response.statusCode + ")");
    throw new Error(message);
  }

  return parsed;
}

function assertSecretNamespace(namespace) {
  const ns = String(namespace || "").trim();
  if (!SECRET_EDITOR_NAMESPACE_SET.has(ns)) {
    throw new Error("namespace is not managed by the secret editor");
  }
  return ns;
}

function assertSecretName(name) {
  const value = String(name || "").trim();
  if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(value)) {
    throw new Error("secret name must be a valid DNS label");
  }
  return value;
}

function assertSecretKey(key) {
  const value = String(key || "").trim();
  if (!value || value.length > 253 || !/^[A-Za-z0-9._-]+$/.test(value)) {
    throw new Error("secret key contains unsupported characters");
  }
  return value;
}

function secretFilePath(namespace, name) {
  return SECRET_EDITOR_REPO_ROOT + "/" + namespace + "/" + name + ".yaml";
}

function secretNamespaceKustomizationPath(namespace) {
  return SECRET_EDITOR_REPO_ROOT + "/" + namespace + "/kustomization.yaml";
}

function yamlKey(value) {
  const text = String(value || "");
  return /^[A-Za-z0-9._-]+$/.test(text) ? text : JSON.stringify(text);
}

// A JSON string is also a double-quoted YAML scalar, and the only form that keeps
// every line ending, indent and trailing newline of a value as it was typed.
function yamlScalar(value) {
  return JSON.stringify(String(value ?? ""));
}

function renderPlainSecretYaml(namespace, name, type, stringData) {
  const secretType = String(type || "Opaque").trim() || "Opaque";
  const keys = Object.keys(stringData || {}).sort();
  const keyLines = keys.length
    ? keys.map((key) => "  " + yamlKey(key) + ": " + yamlScalar(stringData[key]))
    : ["  {}"];
  return [
    "apiVersion: v1",
    "kind: Secret",
    "metadata:",
    "  name: " + name,
    "  namespace: " + namespace,
    "type: " + secretType,
    "stringData:",
    ...keyLines,
  ].join("\n") + "\n";
}

function decodeSecretData(secret) {
  const data = (secret && secret.data) || {};
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [
      key,
      Buffer.from(String(value || ""), "base64").toString("utf8"),
    ]),
  );
}

function normalizeSecretStringData(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("stringData must be an object");
  }
  return Object.fromEntries(
    Object.entries(value).map(([rawKey, rawValue]) => [
      assertSecretKey(rawKey),
      String(rawValue ?? ""),
    ]),
  );
}

function sanitizeSecretSummary(namespace, name, repoPath, secret) {
  const data = decodeSecretData(secret || {});
  return {
    namespace,
    name,
    repoPath,
    type: String((secret && secret.type) || "Opaque"),
    keyCount: Object.keys(data).length,
    keys: Object.keys(data).sort(),
    existsLive: Boolean(secret),
  };
}

async function getKubeSecret(namespace, name) {
  return await kubeGetJson(
    "/api/v1/namespaces/" + namespace + "/secrets/" + name,
  );
}

async function listSecretEditorTree(force) {
  const now = Date.now();
  if (!force && secretsTreeCache.snapshot && now - secretsTreeCache.ts < SECRET_EDITOR_CACHE_TTL_SECONDS * 1000) {
    return secretsTreeCache.snapshot;
  }
  if (!secretsTreeCache.promise) {
    secretsTreeCache.promise = (async () => {
      const payload = await githubRequest(
        githubRepositoryPath() +
          "/git/trees/" +
          encodeURIComponent(SECRET_EDITOR_BRANCH) +
          "?recursive=1",
      );
      const tree = Array.isArray(payload && payload.tree) ? payload.tree : [];
      const paths = tree
        .filter((item) => item && item.type === "blob" && item.path)
        .map((item) => String(item.path));
      const snapshot = { paths, checkedAt: nowIso() };
      secretsTreeCache.snapshot = snapshot;
      secretsTreeCache.ts = Date.now();
      return snapshot;
    })().finally(() => {
      secretsTreeCache.promise = null;
    });
  }
  return await secretsTreeCache.promise;
}

async function githubFileText(repoPath) {
  const payload = await githubRequest(
    githubRepositoryPath() +
      "/contents/" +
      repoPath.split("/").map(encodeURIComponent).join("/") +
      "?ref=" +
      encodeURIComponent(SECRET_EDITOR_BRANCH),
  );
  if (!payload || payload.type !== "file" || !payload.content) {
    throw new Error("repository file not found: " + repoPath);
  }
  return Buffer.from(String(payload.content).replace(/\s/g, ""), "base64").toString("utf8");
}

async function githubFileInfo(repoPath) {
  const payload = await githubRequest(
    githubRepositoryPath() +
      "/contents/" +
      repoPath.split("/").map(encodeURIComponent).join("/") +
      "?ref=" +
      encodeURIComponent(SECRET_EDITOR_BRANCH),
  );
  if (!payload || payload.type !== "file" || !payload.content || !payload.sha) {
    throw new Error("repository file not found: " + repoPath);
  }
  return {
    sha: payload.sha,
    text: Buffer.from(String(payload.content).replace(/\s/g, ""), "base64").toString("utf8"),
  };
}

async function githubPutFileText(repoPath, text, message, sha) {
  const payload = await githubRequest(
    githubRepositoryPath() +
      "/contents/" +
      repoPath.split("/").map(encodeURIComponent).join("/"),
    {
      method: "PUT",
      body: {
        message,
        content: Buffer.from(String(text || ""), "utf8").toString("base64"),
        branch: SECRET_EDITOR_BRANCH,
        sha,
      },
    },
  );
  return payload;
}

function parseKustomizationResources(content) {
  return String(content || "")
    .split("\n")
    .map((line) => line.match(/^\s*-\s+(.+?)\s*$/))
    .filter(Boolean)
    .map((match) => match[1].trim());
}

function addKustomizationResource(content, filename) {
  const source = String(content || "");
  if (parseKustomizationResources(source).includes(filename)) return source;
  if (source.endsWith("\n")) return source + "  - " + filename + "\n";
  return source + "\n  - " + filename + "\n";
}

function removeKustomizationResource(content, filename) {
  return String(content || "")
    .split("\n")
    .filter((line) => !new RegExp("^\\s*-\\s+" + filename.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&") + "\\s*$").test(line))
    .join("\n")
    .replace(/\n?$/, "\n");
}

function invalidateSecretInventoryCache() {
  managedSecretsCache.promise = null;
  managedSecretsCache.snapshot = null;
  managedSecretsCache.ts = 0;
  secretsTreeCache.promise = null;
  secretsTreeCache.snapshot = null;
  secretsTreeCache.ts = 0;
}

async function listManagedSecrets(force) {
  const now = Date.now();
  const ttlMs = SECRET_EDITOR_CACHE_TTL_SECONDS * 1000;
  if (!force && managedSecretsCache.snapshot && now - managedSecretsCache.ts < ttlMs) {
    return managedSecretsCache.snapshot;
  }
  if (!managedSecretsCache.promise) {
    managedSecretsCache.promise = (async () => {
      if (!secretEditorConfigured()) {
        return {
          configured: false,
          reason: "GitHub token, repository, or SOPS recipient is not configured.",
          namespaces: SECRET_EDITOR_NAMESPACES,
          items: [],
        };
      }
      const tree = await listSecretEditorTree(force);
      const prefix = SECRET_EDITOR_REPO_ROOT + "/";
      const candidates = tree.paths
        .filter((repoPath) => repoPath.startsWith(prefix))
        .filter((repoPath) => repoPath.endsWith(".yaml"))
        .filter((repoPath) => !repoPath.endsWith("/kustomization.yaml"))
        .map((repoPath) => ({
          repoPath,
          parts: repoPath.slice(prefix.length).split("/"),
        }))
        .filter(({ parts }) => parts.length === 2)
        .map(({ repoPath, parts }) => ({
          repoPath,
          namespace: parts[0],
          name: parts[1].replace(/\.yaml$/, ""),
        }))
        .filter((item) => SECRET_EDITOR_NAMESPACE_SET.has(item.namespace));
      const items = (await Promise.all(
        candidates.map(async (item) => {
          const secret = await getKubeSecret(item.namespace, item.name).catch(() => null);
          return sanitizeSecretSummary(item.namespace, item.name, item.repoPath, secret);
        }),
      )).sort((left, right) =>
        (left.namespace + "/" + left.name).localeCompare(right.namespace + "/" + right.name),
      );
      const snapshot = {
        configured: true,
        namespaces: SECRET_EDITOR_NAMESPACES,
        branch: SECRET_EDITOR_BRANCH,
        checkedAt: nowIso(),
        items,
      };
      managedSecretsCache.snapshot = snapshot;
      managedSecretsCache.ts = Date.now();
      return snapshot;
    })().finally(() => {
      managedSecretsCache.promise = null;
    });
  }
  return await managedSecretsCache.promise;
}

async function waitForSecretEditorJob(jobName) {
  const deadline = Date.now() + SECRET_EDITOR_JOB_TIMEOUT_SECONDS * 1000;
  let lastJob = null;
  while (Date.now() < deadline) {
    lastJob = await kubeGetJson("/apis/batch/v1/namespaces/default/jobs/" + jobName);
    const status = (lastJob && lastJob.status) || {};
    if (Number(status.succeeded || 0) > 0) return lastJob;
    if (Number(status.failed || 0) > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  let logs = "";
  try {
    const pods = await kubeGetJson(
      "/api/v1/namespaces/default/pods?labelSelector=" +
        encodeURIComponent("job-name=" + jobName),
    );
    const pod = pods && Array.isArray(pods.items) ? pods.items[0] : null;
    if (pod && pod.metadata && pod.metadata.name) {
      const logRes = await kubeRequest(
        "/api/v1/namespaces/default/pods/" + pod.metadata.name + "/log?container=commit&tailLines=80",
      );
      logs = logRes.body || "";
    }
  } catch {
    logs = "";
  }
  throw new Error(
    "secret commit job failed or timed out" + (logs ? ": " + logs.slice(-1200) : ""),
  );
}

async function cleanupSecretEditorJob(jobName, payloadName) {
  await kubeRequest(
    "/apis/batch/v1/namespaces/default/jobs/" + jobName + "?propagationPolicy=Background",
    { method: "DELETE", body: {} },
  ).catch(() => {});
  await kubeRequest("/api/v1/namespaces/default/secrets/" + payloadName, {
    method: "DELETE",
    body: {},
  }).catch(() => {});
}

async function reconcileSecretsFlux() {
  const requestedAt = nowIso();
  const patch = {
    metadata: {
      annotations: {
        "reconcile.fluxcd.io/requestedAt": requestedAt,
      },
    },
  };
  await kubeRequest(
    "/apis/source.toolkit.fluxcd.io/v1/namespaces/" +
      SECRET_EDITOR_FLUX_NAMESPACE +
      "/gitrepositories/" +
      SECRET_EDITOR_FLUX_SOURCE_NAME,
    {
      method: "PATCH",
      body: patch,
      contentType: "application/merge-patch+json",
    },
  );
  await kubeRequest(
    "/apis/kustomize.toolkit.fluxcd.io/v1/namespaces/" +
      SECRET_EDITOR_FLUX_NAMESPACE +
      "/kustomizations/" +
      SECRET_EDITOR_FLUX_KUSTOMIZATION_NAME,
    {
      method: "PATCH",
      body: patch,
      contentType: "application/merge-patch+json",
    },
  );
  return requestedAt;
}

async function reconcileFluxKustomization(name) {
  const git = await reconcileFluxResource(
    "/apis/source.toolkit.fluxcd.io/v1/namespaces/flux-system/gitrepositories/flux-system",
    "GitRepository",
    "flux-system",
    { wait: false },
  );
  const kustomization = await reconcileFluxResource(
    "/apis/kustomize.toolkit.fluxcd.io/v1/namespaces/flux-system/kustomizations/" +
      encodeURIComponent(name),
    "Kustomization",
    name,
    { wait: false },
  );
  return kustomization.requestedAt || git.requestedAt;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function reconcileFluxResource(pathname, kind, name, options) {
  const opts = options || {};
  const requestedAt = opts.requestedAt || nowIso();
  const patch = {
    metadata: {
      annotations: {
        "reconcile.fluxcd.io/requestedAt": requestedAt,
      },
    },
  };
  const res = await kubeRequest(pathname, {
    method: "PATCH",
    body: patch,
    contentType: "application/merge-patch+json",
  });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error("failed to request " + kind + " reconcile for " + name + " (" + res.statusCode + ")");
  }
  const handled = opts.wait === false
    ? false
    : await waitForFluxResourceHandled(pathname, requestedAt, opts.timeoutMs);
  return { kind, name, requestedAt, handled };
}

function fluxLastHandledReconcileAt(obj) {
  const status = (obj && obj.status) || {};
  return String(status.lastHandledReconcileAt || status.lastHandledReconcileRequest || "");
}

async function waitForFluxResourceHandled(pathname, requestedAt, timeoutMs) {
  const timeout = typeof timeoutMs === "number" ? timeoutMs : SITE_DEPLOY_RECONCILE_WAIT_MS;
  if (!timeout) return false;
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    await sleep(1000);
    const obj = await kubeGetJson(pathname).catch(() => null);
    if (fluxLastHandledReconcileAt(obj) === requestedAt) return true;
  }
  return false;
}

function conditionSummary(obj, type) {
  const conditions = (obj && obj.status && Array.isArray(obj.status.conditions))
    ? obj.status.conditions
    : [];
  const condition = conditions.find((item) => item && item.type === type) || null;
  if (!condition) return { status: "Unknown", message: "condition unavailable", reason: "Unknown" };
  // The spec can already name the new image while Ready still describes the old one.
  const observed = condition.observedGeneration ?? obj.status.observedGeneration;
  if (observed != null && observed < obj.metadata?.generation) {
    return { status: "Unknown", message: "Waiting for the current generation", reason: "Progressing" };
  }
  return {
    status: condition.status || "Unknown",
    reason: condition.reason || "",
    message: condition.message || "",
    lastTransitionTime: condition.lastTransitionTime || null,
  };
}

function tagFromImage(image) {
  const value = String(image || "");
  if (!value) return null;
  const digestIndex = value.indexOf("@sha256:");
  const withoutDigest = digestIndex >= 0 ? value.slice(0, digestIndex) : value;
  const slashIndex = withoutDigest.lastIndexOf("/");
  const colonIndex = withoutDigest.lastIndexOf(":");
  return colonIndex > slashIndex ? withoutDigest.slice(colonIndex + 1) : null;
}

function helmReleaseMainImage(helmRelease) {
  const image = (((((((helmRelease || {}).spec || {}).values || {}).controllers || {}).main || {}).containers || {}).main || {}).image || {};
  if (!image.repository && !image.tag) return null;
  return String(image.repository || "") + (image.tag ? ":" + image.tag : "");
}

function imageFromLatestRef(latestRef) {
  if (!latestRef || !latestRef.name) return null;
  return String(latestRef.name) + (latestRef.tag ? ":" + latestRef.tag : "");
}

function assertSiteDeployment(id) {
  const normalized = String(id || "").trim().toLowerCase();
  const deployment = SITE_DEPLOYMENT_BY_ID.get(normalized);
  if (!deployment) throw new Error("site deployment not found");
  return deployment;
}

function imageApiPath(resource, name) {
  return "/apis/image.toolkit.fluxcd.io/v1/namespaces/flux-system/" + resource + "/" + encodeURIComponent(name);
}

async function siteDeploymentSnapshot(deployment) {
  const [imageRepository, imagePolicy, imageAutomation, gitRepository, kustomization, helmRelease] = await Promise.all([
    kubeGetJson(imageApiPath("imagerepositories", deployment.imageRepository)).catch((err) => ({ error: err.message })),
    kubeGetJson(imageApiPath("imagepolicies", deployment.imagePolicy)).catch((err) => ({ error: err.message })),
    kubeGetJson(imageApiPath("imageupdateautomations", deployment.imageUpdateAutomation)).catch((err) => ({ error: err.message })),
    kubeGetJson("/apis/source.toolkit.fluxcd.io/v1/namespaces/flux-system/gitrepositories/" + encodeURIComponent(deployment.gitRepository)).catch((err) => ({ error: err.message })),
    kubeGetJson("/apis/kustomize.toolkit.fluxcd.io/v1/namespaces/flux-system/kustomizations/" + encodeURIComponent(deployment.kustomization)).catch((err) => ({ error: err.message })),
    kubeGetJson("/apis/helm.toolkit.fluxcd.io/v2/namespaces/" + encodeURIComponent(deployment.namespace) + "/helmreleases/" + encodeURIComponent(deployment.helmRelease)).catch((err) => ({ error: err.message })),
  ]);
  const policyStatus = (imagePolicy && imagePolicy.status) || {};
  const repositoryStatus = (imageRepository && imageRepository.status) || {};
  const scan = repositoryStatus.lastScanResult || {};
  const latestImage = policyStatus.latestImage || imageFromLatestRef(policyStatus.latestRef);
  const kustomizationReady = conditionSummary(kustomization, "Ready");
  const helmReleaseReady = conditionSummary(helmRelease, "Ready");
  return {
    id: deployment.id,
    title: deployment.title,
    description: deployment.description,
    url: deployment.url,
    imageRepo: deployment.imageRepo,
    imageRepository: deployment.imageRepository,
    imagePolicy: deployment.imagePolicy,
    imageUpdateAutomation: deployment.imageUpdateAutomation,
    gitRepository: deployment.gitRepository,
    kustomization: deployment.kustomization,
    helmRelease: deployment.helmRelease,
    namespace: deployment.namespace,
    currentImage: helmReleaseMainImage(helmRelease),
    currentTag: tagFromImage(helmReleaseMainImage(helmRelease)),
    latestImage,
    latestTag: tagFromImage(latestImage),
    tagCount: scan.tagCount || null,
    lastScanTime: scan.scanTime || repositoryStatus.lastScanTime || null,
    imageRepositoryReady: conditionSummary(imageRepository, "Ready"),
    imagePolicyReady: conditionSummary(imagePolicy, "Ready"),
    imageUpdateReady: conditionSummary(imageAutomation, "Ready"),
    gitRepositoryReady: conditionSummary(gitRepository, "Ready"),
    kustomizationReady,
    helmReleaseReady,
    ready: kustomizationReady.status === "True" && helmReleaseReady.status === "True",
    errors: [imageRepository, imagePolicy, imageAutomation, gitRepository, kustomization, helmRelease]
      .map((item) => item && item.error)
      .filter(Boolean),
  };
}

async function listSiteDeploymentsSnapshot() {
  const items = [];
  for (const deployment of SITE_DEPLOYMENTS) {
    items.push(await siteDeploymentSnapshot(deployment));
  }
  return { checkedAt: nowIso(), items };
}

async function runSiteDeploymentNow(id, options) {
  const opts = options || {};
  const deployment = assertSiteDeployment(id);
  const steps = [];
  const step = async (kind, name, pathname, stepOptions) => {
    const result = await reconcileFluxResource(pathname, kind, name, stepOptions);
    steps.push(result);
    return result;
  };

  await step("ImageRepository", deployment.imageRepository, imageApiPath("imagerepositories", deployment.imageRepository), { timeoutMs: 30000 });
  await step("ImagePolicy", deployment.imagePolicy, imageApiPath("imagepolicies", deployment.imagePolicy), { timeoutMs: 15000 });
  await step("ImageUpdateAutomation", deployment.imageUpdateAutomation, imageApiPath("imageupdateautomations", deployment.imageUpdateAutomation), { timeoutMs: 30000 });
  await step("GitRepository", deployment.gitRepository, "/apis/source.toolkit.fluxcd.io/v1/namespaces/flux-system/gitrepositories/" + encodeURIComponent(deployment.gitRepository), { timeoutMs: 15000 });
  await step("Kustomization", deployment.kustomization, "/apis/kustomize.toolkit.fluxcd.io/v1/namespaces/flux-system/kustomizations/" + encodeURIComponent(deployment.kustomization), { timeoutMs: 30000 });

  if (!opts.skipAudit) appendAuditEntry({ action: "site-deploy", serviceId: deployment.id });
  return {
    deployment: await siteDeploymentSnapshot(deployment),
    steps,
    message: "Deploy reconcile requested for " + deployment.title + ".",
  };
}

async function runAllSiteDeploymentsNow() {
  const results = [];
  for (const deployment of SITE_DEPLOYMENTS) {
    results.push(await runSiteDeploymentNow(deployment.id, { skipAudit: true }));
  }
  appendAuditEntry({ action: "site-deploy-all", serviceId: "static-sites" });
  return {
    checkedAt: nowIso(),
    results,
    items: await Promise.all(SITE_DEPLOYMENTS.map((deployment) => siteDeploymentSnapshot(deployment))),
    message: "Deploy reconcile requested for all static sites.",
  };
}

async function runSecretGitOperation(operation) {
  if (secretEditorInFlight) {
    throw new Error("another secret edit is already running");
  }
  secretEditorInFlight = true;
  const suffix = crypto.randomBytes(4).toString("hex");
  const payloadName = "secret-editor-payload-" + suffix;
  const jobName = "secret-editor-commit-" + suffix;
  const payloadData = {
    ...(operation.secretYaml ? { "secret.yaml": operation.secretYaml } : {}),
    ...(operation.kustomizationYaml ? { "kustomization.yaml": operation.kustomizationYaml } : {}),
  };

  try {
    const payloadSecret = {
      apiVersion: "v1",
      kind: "Secret",
      metadata: {
        name: payloadName,
        namespace: "default",
        labels: {
          "app.kubernetes.io/name": "exposure-control",
          "app.kubernetes.io/component": "secret-editor",
        },
      },
      type: "Opaque",
      stringData: payloadData,
    };
    const createdSecret = await kubeRequest("/api/v1/namespaces/default/secrets", {
      method: "POST",
      body: payloadSecret,
    });
    if (createdSecret.statusCode !== 201) {
      throw new Error("failed to create secret editor payload (" + createdSecret.statusCode + ")");
    }

    const job = {
      apiVersion: "batch/v1",
      kind: "Job",
      metadata: {
        name: jobName,
        namespace: "default",
        labels: {
          "app.kubernetes.io/name": "exposure-control",
          "app.kubernetes.io/component": "secret-editor",
        },
      },
      spec: {
        backoffLimit: 0,
        ttlSecondsAfterFinished: 600,
        template: {
          metadata: {
            labels: {
              "app.kubernetes.io/name": "exposure-control",
              "app.kubernetes.io/component": "secret-editor",
            },
          },
          spec: {
            restartPolicy: "Never",
            containers: [
              {
                name: "commit",
                image: SECRET_EDITOR_JOB_IMAGE,
                imagePullPolicy: "IfNotPresent",
                command: ["/bin/sh", "/app-files/secret-commit-job.sh"],
                env: [
                  { name: "OPERATION", value: operation.mode },
                  { name: "GITHUB_REPOSITORY", value: GITHUB_REPOSITORY },
                  { name: "GITHUB_BRANCH", value: SECRET_EDITOR_BRANCH },
                  { name: "SECRET_FILE_PATH", value: operation.secretFilePath },
                  { name: "KUSTOMIZATION_FILE_PATH", value: operation.kustomizationFilePath || "" },
                  { name: "COMMIT_MESSAGE", value: operation.commitMessage },
                  { name: "SOPS_AGE_RECIPIENT", value: SECRET_EDITOR_SOPS_RECIPIENT },
                  { name: "GIT_AUTHOR_NAME", value: SECRET_EDITOR_GIT_AUTHOR_NAME },
                  { name: "GIT_AUTHOR_EMAIL", value: SECRET_EDITOR_GIT_AUTHOR_EMAIL },
                  {
                    name: "GITHUB_TOKEN",
                    valueFrom: {
                      secretKeyRef: {
                        name: "exposure-control-github",
                        key: "GITHUB_TOKEN",
                      },
                    },
                  },
                ],
                volumeMounts: [
                  { name: "payload", mountPath: "/payload", readOnly: true },
                  { name: "app-files", mountPath: "/app-files", readOnly: true },
                ],
                securityContext: {
                  allowPrivilegeEscalation: false,
                  capabilities: { drop: ["ALL"] },
                  readOnlyRootFilesystem: false,
                },
              },
            ],
            volumes: [
              { name: "payload", secret: { secretName: payloadName } },
              {
                name: "app-files",
                configMap: {
                  name: SECRET_EDITOR_HELPER_CONFIGMAP,
                  defaultMode: 365,
                },
              },
            ],
          },
        },
      },
    };
    const createdJob = await kubeRequest("/apis/batch/v1/namespaces/default/jobs", {
      method: "POST",
      body: job,
    });
    if (createdJob.statusCode !== 201) {
      throw new Error("failed to create secret commit job (" + createdJob.statusCode + ")");
    }
    await waitForSecretEditorJob(jobName);
    secretsTreeCache.snapshot = null;
    secretsTreeCache.ts = 0;
    const requestedAt = await reconcileSecretsFlux();
    return { jobName, requestedAt };
  } finally {
    await cleanupSecretEditorJob(jobName, payloadName);
    secretEditorInFlight = false;
  }
}

async function upsertManagedSecret(namespace, name, stringData, options) {
  const ns = assertSecretNamespace(namespace);
  const secretName = assertSecretName(name);
  const data = normalizeSecretStringData(stringData);
  const existing = await getKubeSecret(ns, secretName);
  const type = String((options && options.type) || (existing && existing.type) || "Opaque");
  const secretYaml = renderPlainSecretYaml(ns, secretName, type, data);
  const tree = await listSecretEditorTree(true);
  const filePath = secretFilePath(ns, secretName);
  const fileExists = tree.paths.includes(filePath);
  const kustomizationPath = secretNamespaceKustomizationPath(ns);
  let kustomizationYaml = "";
  if (!fileExists) {
    kustomizationYaml = addKustomizationResource(
      await githubFileText(kustomizationPath),
      secretName + ".yaml",
    );
  }
  const result = await runSecretGitOperation({
    mode: "upsert",
    secretYaml,
    kustomizationYaml,
    secretFilePath: filePath,
    kustomizationFilePath: kustomizationYaml ? kustomizationPath : "",
    commitMessage: "secrets: update " + secretName,
  });
  return { namespace: ns, name: secretName, repoPath: filePath, ...result };
}

async function deleteManagedSecret(namespace, name) {
  const ns = assertSecretNamespace(namespace);
  const secretName = assertSecretName(name);
  const filePath = secretFilePath(ns, secretName);
  const kustomizationPath = secretNamespaceKustomizationPath(ns);
  const kustomizationYaml = removeKustomizationResource(
    await githubFileText(kustomizationPath),
    secretName + ".yaml",
  );
  const result = await runSecretGitOperation({
    mode: "delete",
    kustomizationYaml,
    secretFilePath: filePath,
    kustomizationFilePath: kustomizationPath,
    commitMessage: "secrets: remove " + secretName,
  });
  return { namespace: ns, name: secretName, repoPath: filePath, ...result };
}

function pickRenovateDashboardIssue(issues) {
  return (
    (issues || []).find(
      (issue) =>
        issue &&
        !issue.pull_request &&
        String(issue.title || "").trim() === "Dependency Dashboard",
    ) || null
  );
}

function sanitizeRenovatePr(pr) {
  const labels = Array.isArray(pr && pr.labels)
    ? pr.labels
        .map((label) => String((label && label.name) || "").trim())
        .filter(Boolean)
    : [];
  return {
    number: Number(pr.number || 0),
    title: String(pr.title || ""),
    url: String(pr.html_url || ""),
    headRefName: String((pr && pr.head && pr.head.ref) || ""),
    updatedAt: String(pr.updated_at || ""),
    labels,
  };
}

function sanitizeWorkflowRun(run) {
  if (!run) return null;
  return {
    id: Number(run.id || 0),
    runNumber: Number(run.run_number || 0),
    status: String(run.status || ""),
    conclusion: String(run.conclusion || ""),
    createdAt: String(run.created_at || ""),
    updatedAt: String(run.updated_at || ""),
    url: String(run.html_url || ""),
  };
}

async function buildRenovateStatusSnapshot() {
  if (!githubConfigured()) {
    return {
      configured: false,
      reason: "GitHub workflow integration is not configured.",
    };
  }

  const [runsData, pullsData, issuesData] = await Promise.all([
    githubRequest(
      githubRepositoryPath() +
        "/actions/workflows/" +
        encodeURIComponent(RENOVATE_WORKFLOW_FILE) +
        "/runs?per_page=10",
    ),
    githubRequest(githubRepositoryPath() + "/pulls?state=open&per_page=100"),
    githubRequest(githubRepositoryPath() + "/issues?state=open&per_page=100"),
  ]);

  const workflowRuns = Array.isArray(runsData && runsData.workflow_runs)
    ? runsData.workflow_runs
    : [];
  const openPrs = Array.isArray(pullsData) ? pullsData : [];
  const openIssues = Array.isArray(issuesData) ? issuesData : [];
  const dashboardIssue = pickRenovateDashboardIssue(openIssues);
  const dashboardStatus = parseDependencyDashboard(
    dashboardIssue ? String(dashboardIssue.body || "") : "",
  );
  const renovatePrs = openPrs.filter((pr) => {
    const headRef = String((pr && pr.head && pr.head.ref) || "");
    const labels = Array.isArray(pr && pr.labels)
      ? pr.labels.map((label) => String((label && label.name) || "").trim())
      : [];
    return headRef.startsWith("renovate/") || labels.includes("renovate");
  });

  const activeRun =
    workflowRuns.find((run) => String(run.status || "") !== "completed") || null;
  const lastRun = workflowRuns.find((run) => String(run.status || "") === "completed") || null;

  return {
    configured: true,
    repository: GITHUB_REPOSITORY,
    workflowFile: RENOVATE_WORKFLOW_FILE,
    workflowRef: RENOVATE_WORKFLOW_REF,
    activeRun: sanitizeWorkflowRun(activeRun),
    lastRun: sanitizeWorkflowRun(lastRun),
    openPrCount: renovatePrs.length,
    openPrs: renovatePrs.map(sanitizeRenovatePr),
    rateLimitedUpdates: dashboardStatus.rateLimitedUpdates,
    heldUpdates: dashboardStatus.heldUpdates,
    detectedDependencies: dashboardStatus.detectedDependencies,
    dashboardIssueUrl: dashboardIssue ? String(dashboardIssue.html_url || "") : "",
    dashboardIssueNumber: dashboardIssue ? Number(dashboardIssue.number || 0) : 0,
    checkedAt: nowIso(),
  };
}

async function getRenovateStatus(forceRefresh) {
  const cacheAgeMs = Date.now() - renovateStatusCache.ts;
  if (
    !forceRefresh &&
    renovateStatusCache.snapshot &&
    cacheAgeMs < RENOVATE_STATUS_CACHE_TTL_SECONDS * 1000
  ) {
    return renovateStatusCache.snapshot;
  }

  if (!renovateStatusCache.promise) {
    renovateStatusCache.promise = (async () => {
      const snapshot = await buildRenovateStatusSnapshot();
      renovateStatusCache.snapshot = snapshot;
      renovateStatusCache.ts = Date.now();
      return snapshot;
    })().catch((err) => {
      // GitHub failing to answer says nothing about the PRs it listed before,
      // so that list stands, with its own checkedAt, until a read succeeds.
      if (!renovateStatusCache.snapshot) throw err;
      return { ...renovateStatusCache.snapshot, error: err.message };
    }).finally(() => {
      renovateStatusCache.promise = null;
    });
  }

  return await renovateStatusCache.promise;
}

async function runRenovateWorkflow() {
  await githubRequest(
    githubRepositoryPath() +
      "/actions/workflows/" +
      encodeURIComponent(RENOVATE_WORKFLOW_FILE) +
      "/dispatches",
    {
      method: "POST",
      body: { ref: RENOVATE_WORKFLOW_REF },
    },
  );
  renovateStatusCache.ts = 0;
  return {
    queued: true,
    message: "Renovate workflow dispatched.",
  };
}

function normalizeTravelState(value) {
  const state = String(value || "").trim().toLowerCase();
  if (state === "ready" || state === "degraded" || state === "blocked") return state;
  return "unknown";
}

function travelStateRank(value) {
  const state = normalizeTravelState(value);
  if (state === "blocked") return 3;
  if (state === "degraded") return 2;
  if (state === "unknown") return 1;
  return 0;
}

function worstTravelState(values) {
  return (values || []).reduce(
    (worst, value) => travelStateRank(value) > travelStateRank(worst) ? normalizeTravelState(value) : worst,
    "ready",
  );
}

function travelHeadline(state, connector, exposures, transmission) {
  const activeShares = Array.isArray(exposures) ? exposures.length : 0;
  const shareText = activeShares === 0 ? "no active public shares" : String(activeShares) + " active public share" + (activeShares === 1 ? "" : "s");
  const transmissionText =
    transmission && transmission.desiredMode
      ? "Transmission " + transmission.desiredMode
      : "Transmission status unavailable";
  if (state === "ready") {
    return "Private remote path healthy; exit-node capable; " + transmissionText + "; " + shareText + ".";
  }
  if (state === "degraded") {
    return "Travel posture is degraded; review connector, key links, or Transmission routing before relying on it.";
  }
  if (state === "blocked") {
    return "Travel path is blocked; private remote access is not ready.";
  }
  return "Travel readiness is unknown; check the connector and target probes.";
}

async function getTravelConnectorStatus(config) {
  const connectorName = String((config && config.connector && config.connector.name) || "").trim();
  const expectedRoutes = Array.isArray(config && config.connector && config.connector.expectedRoutes)
    ? config.connector.expectedRoutes.map((route) => String(route || "").trim()).filter(Boolean)
    : [];
  const expectsExitNode = Boolean(config && config.connector && config.connector.expectsExitNode);
  if (!connectorName) {
    return {
      name: "",
      ready: false,
      exitNode: false,
      expectedRoutesOk: false,
      advertisedRoutes: [],
      missingRoutes: expectedRoutes,
      state: "unknown",
      detail: "Travel connector is not configured.",
    };
  }
  if (!kubeApiAvailable()) {
    return {
      name: connectorName,
      ready: false,
      exitNode: false,
      expectedRoutesOk: false,
      advertisedRoutes: [],
      missingRoutes: expectedRoutes,
      state: "unknown",
      detail: "Kubernetes API unavailable from control panel.",
    };
  }

  let connector = null;
  try {
    connector = await kubeGetJson(
      "/apis/tailscale.com/v1alpha1/connectors/" + encodeURIComponent(connectorName),
    );
  } catch (err) {
    return {
      name: connectorName,
      ready: false,
      exitNode: false,
      expectedRoutesOk: false,
      advertisedRoutes: [],
      missingRoutes: expectedRoutes,
      state: "unknown",
      detail: "Connector check failed: " + err.message,
    };
  }
  if (!connector) {
    return {
      name: connectorName,
      ready: false,
      exitNode: false,
      expectedRoutesOk: false,
      advertisedRoutes: [],
      missingRoutes: expectedRoutes,
      state: "blocked",
      detail: "Connector " + connectorName + " not found.",
    };
  }

  const spec = connector.spec || {};
  const status = connector.status || {};
  const conditions = Array.isArray(status.conditions) ? status.conditions : [];
  const readyCondition = conditions.find((condition) =>
    String(condition && condition.type || "").toLowerCase() === "connectorready",
  );
  const ready = String(readyCondition && readyCondition.status || "").toLowerCase() === "true";
  const advertisedRoutes = Array.isArray(spec.subnetRouter && spec.subnetRouter.advertiseRoutes)
    ? spec.subnetRouter.advertiseRoutes.map((route) => String(route || "").trim()).filter(Boolean)
    : [];
  const exitNode = Boolean(spec.exitNode);
  const missingRoutes = expectedRoutes.filter((route) => !advertisedRoutes.includes(route));
  const expectedRoutesOk = missingRoutes.length === 0;
  const state = !ready
    ? "blocked"
    : !expectedRoutesOk || (expectsExitNode && !exitNode)
      ? "degraded"
      : "ready";
  const detailParts = [];
  detailParts.push(ready ? "Connector ready." : "Connector not ready.");
  if (!expectedRoutesOk) detailParts.push("Missing expected routes: " + missingRoutes.join(", "));
  if (expectsExitNode && !exitNode) detailParts.push("Exit-node role missing.");
  if (readyCondition && readyCondition.message) detailParts.push(String(readyCondition.message));

  return {
    name: connectorName,
    ready,
    exitNode,
    expectsExitNode,
    expectedRoutesOk,
    advertisedRoutes,
    missingRoutes,
    state,
    detail: detailParts.join(" ").trim(),
  };
}

async function probeTravelTarget(target) {
  const expectedStatuses = Array.isArray(target && target.probe && target.probe.expectStatus)
    ? target.probe.expectStatus.map((value) => Number(value)).filter((value) => Number.isFinite(value))
    : [200];
  const timeoutMs = clampInt(target && target.probe && target.probe.timeoutMs, TRAVEL_HTTP_TIMEOUT_MS, 500, 15000);
  try {
    const response = await requestUrl(target.url, {
      method: "GET",
      timeoutMs,
      headers: {
        accept: "text/html,application/json;q=0.9,*/*;q=0.8",
        "user-agent": "exposure-control/1.0",
      },
    });
    const statusCode = Number(response.statusCode || 0);
    const ok = expectedStatuses.includes(statusCode);
    return {
      ...target,
      statusCode,
      state: ok ? "ready" : "degraded",
      detail: ok
        ? "HTTP " + statusCode + " matched expected response."
        : "HTTP " + statusCode + " did not match expected response.",
    };
  } catch (err) {
    return {
      ...target,
      statusCode: 0,
      state: "blocked",
      detail: err.message,
    };
  }
}

function summarizeTravelTargets(targets) {
  const summary = {
    ready: 0,
    degraded: 0,
    blocked: 0,
    unknown: 0,
  };
  for (const target of targets || []) {
    summary[normalizeTravelState(target.state)] += 1;
  }
  return summary;
}

const tuningUiCache = { promise: null, snapshot: null, ts: 0 };
const TUNING_UI_CACHE_TTL_MS = 10_000;

async function getResourceAdvisorUi() {
  const now = Date.now();
  if (tuningUiCache.snapshot && now - tuningUiCache.ts < TUNING_UI_CACHE_TTL_MS) {
    return tuningUiCache.snapshot;
  }
  if (!tuningUiCache.promise) {
    tuningUiCache.promise = requestUrl(RESOURCE_ADVISOR_UI_URL, {
      headers: {
        accept: "application/json",
        "user-agent": "exposure-control/1.0",
      },
    }).then((res) => {
      if (res.statusCode !== 200) {
        throw new Error("resource advisor ui request failed (" + res.statusCode + ")");
      }
      const parsed = JSON.parse(res.body || "{}");
      tuningUiCache.snapshot = parsed;
      tuningUiCache.ts = Date.now();
      return parsed;
    }).finally(() => { tuningUiCache.promise = null; });
  }
  return tuningUiCache.promise;
}

// Named queries are the only Prometheus surface exposed to the browser. Keep
// scrape selection aligned with the monitoring dashboards to avoid duplicate
// kubelet /metrics/resource and /metrics/cadvisor samples.
// CPU in cores per workload: a pod's generated suffix is cut so that restarts and
// replicas stay on one line. Only the day's 80 busiest are kept, and values are
// rounded, so that a day of them fits the response budget.
function workloadCpu(range) {
  const pod = "(.+?)(?:-[a-f0-9]{6,10}-[a-z0-9]{5}|-[a-z0-9]{5}|-[0-9]{1,3})?";
  return 'sum by(namespace,workload)(label_replace(rate(container_cpu_usage_seconds_total{job="kubelet",metrics_path="/metrics/cadvisor",container!="",container!="POD"}' + range + '), "workload", "$1", "pod", "' + pod + '"))';
}

const METRIC_QUERIES = Object.freeze(Object.fromEntries(Object.entries({
  cluster_watts: { expr: 'homelab:cluster_estimated_power_watts', kind: "range" },
  homelab_watts: { expr: 'homelab:estimated_power_watts', kind: "range" },
  node_watts: { expr: 'homelab:node_estimated_power_watts', kind: "range", labels: "node" },
  node_cpu: { expr: 'homelab:node_host_cpu_utilization:ratio', kind: "range", labels: "node" },
  node_mem: { expr: 'homelab:node_host_memory_utilization:ratio', kind: "range", labels: "node" },
  node_req_cpu: { expr: 'homelab:node_requested_cpu_utilization:ratio', labels: "node" },
  node_req_mem: { expr: 'homelab:node_requested_memory_utilization:ratio', labels: "node" },
  node_info: { expr: 'kube_node_info', labels: "node internal_ip kernel_version kubelet_version os_image container_runtime_version" },
  node_hardware: { expr: 'max by(node,machine)(label_replace(node_uname_info{job="node-exporter"}, "node", "$1", "nodename", "(.+)"))', labels: "node machine" },
  node_role: { expr: 'kube_node_role', labels: "node role" },
  node_ready: { expr: 'kube_node_status_condition{condition="Ready",status="true"}', labels: "node" },
  node_pods: { expr: 'count by(node)(kube_pod_info{node!=""})', labels: "node" },
  rpi_low_voltage: { expr: 'homelab:node_rpi_low_voltage_alarm', labels: "node" },
  tariff: { expr: 'homelab:singapore_household_tariff_sgd_per_kwh' },
  restarts_1h: { expr: 'sum(increase(kube_pod_container_status_restarts_total[1h]))', kind: "range" },
  pvc_util: { expr: 'homelab:pvc_utilization:ratio', labels: "namespace persistentvolumeclaim storageclass node" },
  pvc_used: { expr: 'homelab:pvc_used_bytes', labels: "namespace persistentvolumeclaim storageclass node" },
  pvc_capacity: { expr: 'homelab:pvc_capacity_bytes', labels: "namespace persistentvolumeclaim storageclass node" },
  pvc_class: { expr: 'kube_persistentvolumeclaim_info', labels: "namespace persistentvolumeclaim storageclass volumename" },
  pvc_requested: { expr: 'kube_persistentvolumeclaim_resource_requests_storage_bytes', labels: "namespace persistentvolumeclaim" },
  pvc_util_7d: { expr: 'round(homelab:pvc_utilization:ratio, 0.0001)', kind: "range", fixedRangeHours: 168, minStep: 10800, labels: "namespace persistentvolumeclaim storageclass node" },
  workload_cpu: { expr: 'round(' + workloadCpu("[20m]") + ' and topk(80, ' + workloadCpu("[24h] @ end()") + '), 0.0001)', kind: "range", fixedRangeHours: 24, minStep: 1200, labels: "namespace workload" },
  pod_info: { expr: 'kube_pod_info{node!=""}', labels: "namespace pod node created_by_kind created_by_name" },
  pod_mem_request: { expr: 'sum by(namespace,pod)(kube_pod_container_resource_requests{resource="memory",unit="byte"})', labels: "namespace pod" },
  pod_mem_usage: { expr: 'sum by(namespace,pod)(container_memory_working_set_bytes{job="kubelet",metrics_path="/metrics/cadvisor",container!="",container!="POD"})', labels: "namespace pod" },
  pod_restarts_24h: { expr: 'sum by(namespace,pod)(increase(kube_pod_container_status_restarts_total[24h]))', labels: "namespace pod" },
  pod_phase: { expr: 'kube_pod_status_phase{phase!="Succeeded"} == 1', labels: "namespace pod phase" },
  flux_reconciles: { expr: 'sum by(controller,result)(increase(controller_runtime_reconcile_total{job="monitoring/flux-controllers",result=~"success|error|requeue|requeue_after"}[5m]))', kind: "range", labels: "controller result" },
  flux_errors: { expr: 'sum by(controller)(increase(controller_runtime_reconcile_errors_total{job="monitoring/flux-controllers"}[5m]))', kind: "range", labels: "controller" },
}).map(([name, query]) => [name, Object.freeze({ kind: "instant", defaultRangeHours: 24, ...query })])));

const metricsQueryCache = new Map();
const metricsInFlight = new Map();
const metricsQueryQueue = [];
let metricsActiveQueries = 0;

function parseMetricsRange(value = "24h") {
  const match = /^(\d{1,9})(h|d)$/.exec(value);
  if (!match) throw new Error("range must be an integer followed by h or d");
  const hours = Number(match[1]) * (match[2] === "d" ? 24 : 1);
  return Math.max(1, Math.min(METRICS_MAX_RANGE_HOURS, hours));
}

function metricsStepFor(rangeSeconds, minStep = 300) {
  // Prometheus includes both endpoints: 300 points means 299 intervals.
  return Math.max(minStep, 300, Math.ceil(rangeSeconds / (METRICS_MAX_POINTS - 1) / 60) * 60);
}

function parseMetricsRequest(searchParams) {
  for (const key of searchParams.keys()) {
    if (key !== "names" && key !== "range") throw new Error("unsupported parameter: " + key);
    if (searchParams.getAll(key).length !== 1) throw new Error("duplicate parameter: " + key);
  }
  const rawNames = searchParams.get("names") || "";
  if (!rawNames || rawNames.length > 1024) throw new Error("names must be a comma-separated metric list");
  const names = rawNames.split(",");
  if (names.length > Object.keys(METRIC_QUERIES).length) throw new Error("too many metric names");
  for (const name of names) {
    if (!Object.hasOwn(METRIC_QUERIES, name)) throw new Error("unknown metric: " + name.slice(0, 80));
  }
  return { names: [...new Set(names)], rangeHours: parseMetricsRange(searchParams.get("range") ?? "24h") };
}

async function withMetricsQuerySlot(worker) {
  if (metricsActiveQueries < 4) {
    metricsActiveQueries += 1;
  } else {
    if (metricsQueryQueue.length >= 64) throw new Error("metrics query queue is full");
    await new Promise((resolve, reject) => {
      const entry = { resolve: () => { clearTimeout(timer); resolve(); } };
      const timer = setTimeout(() => {
        const index = metricsQueryQueue.indexOf(entry);
        if (index >= 0) metricsQueryQueue.splice(index, 1);
        reject(new Error("metrics query queue timed out"));
      }, METRICS_HTTP_TIMEOUT_MS);
      metricsQueryQueue.push(entry);
    });
  }
  try {
    return await worker();
  } finally {
    const next = metricsQueryQueue.shift();
    if (next) next.resolve();
    else metricsActiveQueries -= 1;
  }
}

function metricUnavailable(query, state, detail, rangeHours) {
  const rangeSeconds = query.kind === "range" ? rangeHours * 3600 : 0;
  return {
    state, kind: query.kind, detail, series: [],
    rangeSeconds, step: query.kind === "range" ? metricsStepFor(rangeSeconds, query.minStep) : 0,
  };
}

function normalizePrometheusMetric(query, payload, rangeHours) {
  const expectedType = query.kind === "range" ? "matrix" : "vector";
  if (payload.status !== "success" || payload.data?.resultType !== expectedType || !Array.isArray(payload.data.result)) {
    throw new Error("invalid Prometheus response");
  }
  if (payload.data.result.length > 500) throw new Error("metric exceeded series limit");
  let finiteValues = 0;
  const series = payload.data.result.map((row) => {
    const labels = {};
    for (const name of (query.labels || "").split(" ").filter(Boolean)) {
      const value = row?.metric?.[name];
      if (value === undefined) continue;
      if (typeof value !== "string" || value.length > 512) throw new Error("invalid Prometheus label");
      labels[name] = value;
    }
    const samples = query.kind === "range" ? row?.values : [row?.value];
    if (!Array.isArray(samples) || samples.length > METRICS_MAX_POINTS) throw new Error("metric exceeded point limit");
    const values = samples.map((sample) => {
      if (!Array.isArray(sample) || sample.length !== 2 || !Number.isFinite(sample[0]) || typeof sample[1] !== "string") {
        throw new Error("invalid Prometheus sample");
      }
      const number = sample[1].trim() ? Number(sample[1]) : NaN;
      const value = Number.isFinite(number) ? number : null;
      if (value !== null) finiteValues += 1;
      return [sample[0], value];
    });
    return { labels, values };
  });
  const result = {
    ...metricUnavailable(query, finiteValues ? "live" : "unavailable", "", rangeHours),
    series,
  };
  if (finiteValues) delete result.detail;
  else result.detail = "No samples available for this window.";
  if (Buffer.byteLength(JSON.stringify(result)) > METRICS_MAX_RESPONSE_BYTES - 2048) {
    throw new Error("metric exceeded response size limit");
  }
  return result;
}

async function queryPrometheus(name, requestedRangeHours) {
  const query = METRIC_QUERIES[name];
  const rangeHours = Math.min(METRICS_MAX_RANGE_HOURS, query.fixedRangeHours || requestedRangeHours);
  const key = name + "|" + (query.kind === "range" ? rangeHours : "instant");
  const cached = metricsQueryCache.get(key);
  if (cached && Date.now() - cached.at < METRICS_CACHE_TTL_SECONDS * 1000) {
    metrics.metricsProxyCacheHits += 1;
    return cached.value;
  }
  if (metricsInFlight.has(key)) return metricsInFlight.get(key);
  const promise = withMetricsQuerySlot(async () => {
    const url = new URL(query.kind === "range" ? "/api/v1/query_range" : "/api/v1/query", PROMETHEUS_URL);
    url.searchParams.set("query", query.expr);
    if (query.kind === "range") {
      const rangeSeconds = rangeHours * 3600;
      const end = Math.floor(Date.now() / 1000);
      url.searchParams.set("start", String(end - rangeSeconds));
      url.searchParams.set("end", String(end));
      url.searchParams.set("step", String(metricsStepFor(rangeSeconds, query.minStep)));
    }
    const response = await requestUrl(url.toString(), {
      headers: { accept: "application/json", "user-agent": "exposure-control/1.0" },
      timeoutMs: METRICS_HTTP_TIMEOUT_MS,
      totalTimeoutMs: METRICS_HTTP_TIMEOUT_MS,
      maxBodyBytes: METRICS_MAX_UPSTREAM_BYTES,
    });
    if (response.statusCode !== 200) throw new Error("prometheus request failed (" + response.statusCode + ")");
    const result = normalizePrometheusMetric(query, JSON.parse(response.body), rangeHours);
    metrics.metricsProxyRequests.success += 1;
    return result;
  }).catch((error) => {
    metrics.metricsProxyRequests.error += 1;
    return metricUnavailable(query, "degraded", String(error.message).slice(0, 160), rangeHours);
  }).then((value) => {
    if (metricsQueryCache.size >= METRICS_MAX_CACHE_ENTRIES) metricsQueryCache.delete(metricsQueryCache.keys().next().value);
    metricsQueryCache.set(key, { at: Date.now(), value });
    return value;
  }).finally(() => metricsInFlight.delete(key));
  metricsInFlight.set(key, promise);
  return promise;
}

async function getMetricsSnapshot(names, rangeHours) {
  const results = [];
  await mapWithConcurrency(names, 4, async (name, index) => {
    results[index] = await queryPrometheus(name, rangeHours);
  });
  const snapshot = { at: nowIso(), range: rangeHours + "h", step: metricsStepFor(rangeHours * 3600), metrics: {} };
  // Reserve room for every requested metric's status. Oversized batches degrade
  // individual names explicitly; never silently truncate time series or claims.
  for (const name of names) {
    snapshot.metrics[name] = metricUnavailable(METRIC_QUERIES[name], "degraded", "Batch exceeded response size limit; request this metric separately.", Math.min(METRICS_MAX_RANGE_HOURS, METRIC_QUERIES[name].fixedRangeHours || rangeHours));
  }
  let bytes = Buffer.byteLength(JSON.stringify(snapshot));
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index];
    const nextBytes = bytes - Buffer.byteLength(JSON.stringify(snapshot.metrics[name])) + Buffer.byteLength(JSON.stringify(results[index]));
    if (nextBytes <= METRICS_MAX_RESPONSE_BYTES) {
      snapshot.metrics[name] = results[index];
      bytes = nextBytes;
    }
  }
  return snapshot;
}

function resourceAdvisorArtifactUrl(pathname) {
  const target = new URL(RESOURCE_ADVISOR_UI_URL);
  target.pathname = pathname;
  target.search = "";
  return target.toString();
}

async function getResourceAdvisorArtifact(pathname, acceptHeader) {
  const res = await requestUrl(resourceAdvisorArtifactUrl(pathname), {
    headers: {
      accept: acceptHeader || "*/*",
      "user-agent": "exposure-control/1.0",
    },
  });
  if (res.statusCode !== 200) {
    throw new Error(
      "resource advisor artifact request failed (" + res.statusCode + ")",
    );
  }
  return res;
}

async function registryRequest(urlString, repository, tokenState, options) {
  const opts = options || {};
  let currentUrl = urlString;
  let redirects = 0;
  while (true) {
    const currentOrigin = new URL(currentUrl).origin;
    const headers = {
      accept: "application/json",
      "user-agent": "exposure-control/1.0",
      ...(opts.headers || {}),
    };
    if (
      tokenState &&
      tokenState.token &&
      (!tokenState.origin || tokenState.origin === currentOrigin)
    ) {
      headers.authorization = "Bearer " + tokenState.token;
    }

    const res = await requestHttps(currentUrl, {
      ...opts,
      headers,
    });

    if (
      (res.statusCode === 301 ||
        res.statusCode === 302 ||
        res.statusCode === 303 ||
        res.statusCode === 307 ||
        res.statusCode === 308) &&
      res.headers.location &&
      redirects < 5
    ) {
      currentUrl = new URL(res.headers.location, currentUrl).toString();
      redirects += 1;
      continue;
    }

    if (res.statusCode === 401) {
      if (tokenState && tokenState.token && tokenState.origin === currentOrigin) {
        throw new Error("registry authentication failed");
      }
      const challenge = parseWwwAuthenticate(res.headers["www-authenticate"]);
      const token = await fetchRegistryBearerToken(challenge, repository);
      if (!tokenState) {
        throw new Error("registry authentication state unavailable");
      }
      tokenState.token = token;
      tokenState.origin = currentOrigin;
      continue;
    }

    return { ...res, finalUrl: currentUrl };
  }
}

async function fetchRegistryBearerToken(challenge, repository) {
  if (!challenge || challenge.scheme !== "bearer") {
    throw new Error("unsupported registry auth scheme");
  }
  const realm = challenge.params.realm;
  if (!realm) throw new Error("missing registry auth realm");
  const tokenUrl = new URL(realm);
  if (challenge.params.service) {
    tokenUrl.searchParams.set("service", challenge.params.service);
  }
  tokenUrl.searchParams.set(
    "scope",
    challenge.params.scope || ("repository:" + repository + ":pull"),
  );
  const res = await requestHttps(tokenUrl.toString(), {
    headers: {
      accept: "application/json",
      "user-agent": "exposure-control/1.0",
    },
  });
  if (res.statusCode !== 200) {
    throw new Error("token request failed (" + res.statusCode + ")");
  }
  const parsed = JSON.parse(res.body || "{}");
  const token = parsed.token || parsed.access_token || "";
  if (!token) throw new Error("registry token missing in response");
  return token;
}

async function listRegistryTags(imageRef) {
  const lookupImageRef = normalizeTagListingImageRef(imageRef);
  const cacheKey = lookupImageRef.registry + "/" + lookupImageRef.repository;
  const cached = registryTagCache.get(cacheKey);
  const now = Date.now();
  if (cached && now - cached.ts < 6 * 60 * 60 * 1000) return cached.tags;

  const apiHost =
    lookupImageRef.registry === "docker.io"
      ? "registry-1.docker.io"
      : lookupImageRef.registry;
  const base = "https://" + apiHost;
  let nextUrl = base + "/v2/" + lookupImageRef.repository + "/tags/list?n=200";
  const tokenState = { token: "" };
  const tags = [];
  const seen = new Set();
  async function collectTagPages(startUrl) {
    let pageCount = 0;
    let pageUrl = startUrl;
    while (pageUrl && pageCount < IMAGE_UPDATE_TAG_PAGE_LIMIT) {
      pageCount += 1;
      const res = await registryRequest(
        pageUrl,
        lookupImageRef.repository,
        tokenState,
        {},
      );
      if (res.statusCode !== 200) {
        throw new Error("tags request failed (" + res.statusCode + ")");
      }

      const payload = JSON.parse(res.body || "{}");
      if (Array.isArray(payload.tags)) {
        for (const tag of payload.tags) {
          const value = String(tag || "").trim();
          if (!value || seen.has(value)) continue;
          seen.add(value);
          tags.push(value);
        }
      }
      pageUrl = nextLinkUrl(res.headers.link, res.finalUrl || pageUrl);
    }
  }

  await collectTagPages(nextUrl);

  // Very large repositories can place the deployed tag beyond the global
  // page limit. Continue from that tag so nearby newer releases are still
  // visible without downloading the repository's entire tag history.
  if (lookupImageRef.tag && !seen.has(lookupImageRef.tag)) {
    nextUrl =
      base +
      "/v2/" +
      lookupImageRef.repository +
      "/tags/list?n=200&last=" +
      encodeURIComponent(lookupImageRef.tag);
    await collectTagPages(nextUrl);
  }

  registryTagCache.set(cacheKey, { ts: now, tags });
  return tags;
}

async function getNodePlatform(nodeName) {
  const key = String(nodeName || "").trim();
  if (!key) return { os: "linux", architecture: "" };
  if (kubeNodePlatformCache.has(key)) return kubeNodePlatformCache.get(key);

  const node = await kubeGetJson("/api/v1/nodes/" + key);
  const labels = (node && node.metadata && node.metadata.labels) || {};
  const platform = {
    os: String(labels["kubernetes.io/os"] || "linux").toLowerCase(),
    architecture: String(labels["kubernetes.io/arch"] || "").toLowerCase(),
  };
  kubeNodePlatformCache.set(key, platform);
  return platform;
}

async function fetchRegistryManifestDigest(imageRef, tag, platform) {
  const cacheKey = imageRef.registry + "/" + imageRef.repository + ":" + tag + ":" + ((platform && platform.os) || "linux") + ":" + ((platform && platform.architecture) || "");
  const cached = registryManifestCache.get(cacheKey);
  const now = Date.now();
  if (cached && now - cached.ts < 6 * 60 * 60 * 1000) return cached.value;

  const apiHost =
    imageRef.registry === "docker.io"
      ? "registry-1.docker.io"
      : imageRef.registry;
  const url = "https://" + apiHost + "/v2/" + imageRef.repository + "/manifests/" + encodeURIComponent(tag);
  const tokenState = { token: "" };
  const res = await registryRequest(url, imageRef.repository, tokenState, {
    headers: {
      accept: [
        "application/vnd.oci.image.index.v1+json",
        "application/vnd.docker.distribution.manifest.list.v2+json",
        "application/vnd.oci.image.manifest.v1+json",
        "application/vnd.docker.distribution.manifest.v2+json",
        "application/vnd.docker.distribution.manifest.v1+json",
      ].join(", "),
    },
  });
  if (res.statusCode !== 200) {
    throw new Error("manifest request failed (" + res.statusCode + ")");
  }

  const headerDigest = extractImageDigest(
    res.headers["docker-content-digest"] || "",
  );
  let platformDigest = "";
  const contentType = res.headers["content-type"];
  if (isManifestListContentType(contentType)) {
    const payload = JSON.parse(res.body || "{}");
    const selected = selectManifestForPlatform(payload.manifests, platform);
    platformDigest = extractImageDigest(selected && selected.digest);
  }
  const value = {
    indexDigest: headerDigest,
    platformDigest,
    digest: headerDigest || platformDigest,
  };

  registryManifestCache.set(cacheKey, { ts: now, value });
  return value;
}

function digestMatchesRemote(currentDigest, remoteManifest) {
  const current = extractImageDigest(currentDigest);
  if (!current || !remoteManifest) return false;
  if (typeof remoteManifest === "string") {
    return current === extractImageDigest(remoteManifest);
  }
  return Boolean(
    (remoteManifest.indexDigest && current === remoteManifest.indexDigest) ||
    (remoteManifest.platformDigest && current === remoteManifest.platformDigest),
  );
}

// One instant query for the restart list, labels kept; it shares the metrics slots.
async function prometheusRows(expr) {
  return withMetricsQuerySlot(async () => {
    const url = new URL("/api/v1/query", PROMETHEUS_URL);
    url.searchParams.set("query", expr);
    const response = await requestUrl(url.toString(), {
      headers: { accept: "application/json", "user-agent": "exposure-control/1.0" },
      timeoutMs: METRICS_HTTP_TIMEOUT_MS,
      totalTimeoutMs: METRICS_HTTP_TIMEOUT_MS,
      maxBodyBytes: METRICS_MAX_UPSTREAM_BYTES,
    });
    if (response.statusCode !== 200) throw new Error("prometheus request failed (" + response.statusCode + ")");
    const payload = JSON.parse(response.body);
    if (payload.status !== "success" || payload.data?.resultType !== "vector" || !Array.isArray(payload.data.result)) {
      throw new Error("invalid Prometheus response");
    }
    if (payload.data.result.length > 500) throw new Error("restart query exceeded series limit");
    return payload.data.result;
  });
}

// The same, over a range: start and end in seconds, step in seconds.
async function prometheusRangeRows(expr, start, end, step) {
  return withMetricsQuerySlot(async () => {
    const url = new URL("/api/v1/query_range", PROMETHEUS_URL);
    url.searchParams.set("query", expr);
    url.searchParams.set("start", String(start));
    url.searchParams.set("end", String(end));
    url.searchParams.set("step", String(step));
    const response = await requestUrl(url.toString(), {
      headers: { accept: "application/json", "user-agent": "exposure-control/1.0" },
      timeoutMs: METRICS_HTTP_TIMEOUT_MS,
      totalTimeoutMs: METRICS_HTTP_TIMEOUT_MS,
      maxBodyBytes: METRICS_MAX_UPSTREAM_BYTES,
    });
    if (response.statusCode !== 200) throw new Error("prometheus request failed (" + response.statusCode + ")");
    const payload = JSON.parse(response.body);
    if (payload.status !== "success" || payload.data?.resultType !== "matrix" || !Array.isArray(payload.data.result) || payload.data.result.length > 50) {
      throw new Error("invalid Prometheus response");
    }
    if (payload.data.result.some((row) => (row?.values?.length || 0) > METRICS_MAX_POINTS)) throw new Error("memory trace exceeded point limit");
    return payload.data.result;
  });
}

const restarts = createRestarts({
  query: prometheusRows,
  queryRange: prometheusRangeRows,
  kubeGetJson,
  kubeRequest,
  grafanaUrl: GRAFANA_URL,
});

function kubeApiAvailable() {
  return (
    Boolean(KUBE_SERVICE_HOST) &&
    fs.existsSync(KUBE_TOKEN_FILE) &&
    fs.existsSync(KUBE_CA_FILE)
  );
}

function kubeAuthContext() {
  const token = fs.readFileSync(KUBE_TOKEN_FILE, "utf8").trim();
  const ca = fs.readFileSync(KUBE_CA_FILE);
  return { token, ca };
}

async function kubeGetJson(pathname) {
  const res = await kubeRequest(pathname);
  if (res.statusCode === 404) return null;
  if (res.statusCode !== 200) {
    throw new Error("kubernetes api request failed (" + res.statusCode + ")");
  }
  return JSON.parse(res.body || "{}");
}

async function kubeRequest(pathname, options) {
  if (!kubeApiAvailable()) throw new Error("kubernetes api unavailable");
  const auth = kubeAuthContext();
  const opts = options || {};
  const url = "https://" + KUBE_SERVICE_HOST + ":" + KUBE_SERVICE_PORT + pathname;
  const res = await requestHttps(url, {
    ca: auth.ca,
    method: opts.method || "GET",
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    headers: {
      accept: "application/json",
      authorization: "Bearer " + auth.token,
      "content-type": opts.contentType || "application/json",
      "user-agent": "exposure-control/1.0",
      ...(opts.headers || {}),
    },
  });
  return res;
}

async function kubeUpsertConfigMap(namespace, name, data, labels) {
  const existing = await kubeGetJson(
    "/api/v1/namespaces/" + namespace + "/configmaps/" + name,
  );
  const mergedLabels = {
    ...((existing && existing.metadata && existing.metadata.labels) || {}),
    ...(labels || {}),
  };
  const payload = {
    apiVersion: "v1",
    kind: "ConfigMap",
    metadata: {
      name,
      namespace,
      labels: mergedLabels,
    },
    data,
  };

  if (!existing) {
    const created = await kubeRequest("/api/v1/namespaces/" + namespace + "/configmaps", {
      method: "POST",
      body: payload,
    });
    if (created.statusCode !== 201) {
      throw new Error("failed to create configmap " + name + " (" + created.statusCode + ")");
    }
    return JSON.parse(created.body || "{}");
  }

  payload.metadata.resourceVersion =
    existing.metadata && existing.metadata.resourceVersion;
  if (existing.metadata && existing.metadata.annotations) {
    payload.metadata.annotations = existing.metadata.annotations;
  }
  const updated = await kubeRequest(
    "/api/v1/namespaces/" + namespace + "/configmaps/" + name,
    {
      method: "PUT",
      body: payload,
    },
  );
  if (updated.statusCode !== 200) {
    throw new Error("failed to update configmap " + name + " (" + updated.statusCode + ")");
  }
  return JSON.parse(updated.body || "{}");
}

const POWER_LEDGER_CONFIGMAP = "power-cost-ledger-snapshot";
let powerLedgerCache = null;
let powerLedgerRequest = null;
async function getPowerLedgerSnapshot() {
  if (powerLedgerCache && powerLedgerCache.expires > Date.now()) return powerLedgerCache.value;
  if (powerLedgerRequest) return powerLedgerRequest;
  powerLedgerRequest = (async () => {
    const cm = await kubeGetJson("/api/v1/namespaces/default/configmaps/" + POWER_LEDGER_CONFIGMAP);
    const raw = cm?.data?.["ledger.json"];
    const value = raw ? { state: "recorded", ...powerLedger.validateSnapshot(JSON.parse(raw)) } : { state: "empty", months: [], recordedAt: null };
    powerLedgerCache = { value, expires: Date.now() + 300000 };
    return value;
  })().finally(() => { powerLedgerRequest = null; });
  return powerLedgerRequest;
}

async function prometheusVector(expr, atMs) {
  const url = new URL("/api/v1/query", PROMETHEUS_URL);
  url.searchParams.set("query", expr);
  url.searchParams.set("time", (atMs / 1000).toFixed(3));
  const response = await withMetricsQuerySlot(() => requestUrl(url.toString(), {
    headers: { accept: "application/json", "user-agent": "exposure-control/1.0" },
    timeoutMs: METRICS_HTTP_TIMEOUT_MS,
    totalTimeoutMs: METRICS_HTTP_TIMEOUT_MS,
    maxBodyBytes: METRICS_MAX_UPSTREAM_BYTES,
  }));
  if (response.statusCode !== 200) throw new Error("prometheus request failed (" + response.statusCode + ")");
  const payload = JSON.parse(response.body);
  if (payload.status !== "success" || payload.data?.resultType !== "vector" || !Array.isArray(payload.data.result) || payload.data.result.length > 500) {
    throw new Error("invalid Prometheus response");
  }
  return payload.data.result.map((row) => Number(row?.value?.[1]));
}

// Overview's headline: saved ledger total plus raw samples after its checkpoint.
let powerMonthCache = null;
let powerMonthRequest = null;
async function getPowerMonthToDate() {
  if (powerMonthCache && powerMonthCache.expires > Date.now()) return powerMonthCache.value;
  if (powerMonthRequest) return powerMonthRequest;
  powerMonthRequest = (async () => {
    const window = powerLedger.monthToDateWindow(await getPowerLedgerSnapshot(), Date.now());
    const span = Math.floor(window.now - window.from);
    let live = { costPerHourSum: 0, samples: 0, series: 0 };
    if (span > 0) {
      const selector = "homelab:node_estimated_cost_sgd_per_hour[" + span + "ms]";
      const [sums, counts] = await Promise.all([
        prometheusVector("sum(sum_over_time(" + selector + "))", window.now),
        prometheusVector("count_over_time(" + selector + ")", window.now),
      ]);
      if (![...sums, ...counts].every((value) => Number.isFinite(value) && value >= 0)) throw new Error("invalid power cost samples");
      live = { costPerHourSum: sums[0] ?? 0, samples: counts.reduce((sum, value) => sum + value, 0), series: counts.length };
    }
    const value = powerLedger.monthToDate(window, live);
    powerMonthCache = { value, expires: Date.now() + 60000 };
    return value;
  })().finally(() => { powerMonthRequest = null; });
  return powerMonthRequest;
}

const jellyfin = createJellyfin({ url: JELLYFIN_URL, token: JELLYFIN_API_KEY, requestUrl });

function streamPlayback(res) {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-store, no-transform",
    "x-accel-buffering": "no",
    ...SECURITY_HEADERS,
  });
  res.write("retry: 2000\n\n");
  const unsubscribe = jellyfin.subscribe((value) => {
    const frame = value === undefined ? ": keepalive" : "data: " + JSON.stringify(value);
    if (!res.write(frame + "\n\n")) res.destroy();
  });
  res.once("close", unsubscribe);
}

function managedJobPath(job, suffix) {
  return "/apis/batch/v1/namespaces/" +
    encodeURIComponent(job.namespace) +
    suffix;
}

function sanitizeCronSchedule(value) {
  const schedule = String(value || "").trim().replace(/\s+/g, " ");
  const parts = schedule.split(" ");
  if (parts.length !== 5) return null;
  if (!parts.every((part) => /^[A-Za-z0-9*,/:-]+$/.test(part))) return null;
  if (schedule.length > 80) return null;
  return schedule;
}

function sanitizeTimeZone(value) {
  const zone = String(value || "").trim();
  if (!zone) return null;
  if (zone.length > 64) return null;
  if (!/^[A-Za-z0-9_+\-./]+$/.test(zone)) return null;
  return zone;
}

function assertManagedJob(id) {
  const normalized = String(id || "").trim();
  const job = MANAGED_JOB_BY_ID.get(normalized);
  if (!job) throw new Error("managed job not found");
  return job;
}

function k8sObjectMeta(obj) {
  const metadata = (obj && obj.metadata) || {};
  return {
    name: metadata.name || "",
    namespace: metadata.namespace || "",
    createdAt: metadata.creationTimestamp || null,
    labels: metadata.labels || {},
    annotations: metadata.annotations || {},
  };
}

function jobStatus(job) {
  const status = (job && job.status) || {};
  const conditions = Array.isArray(status.conditions) ? status.conditions : [];
  const failed = conditions.find((item) => item && item.type === "Failed" && item.status === "True");
  const complete = conditions.find((item) => item && item.type === "Complete" && item.status === "True");
  const active = Number(status.active || 0);
  if (failed) return "failed";
  if (complete || Number(status.succeeded || 0) > 0) return "succeeded";
  if (active > 0) return "running";
  return "pending";
}

function summarizeJob(job, pods, logs) {
  const status = (job && job.status) || {};
  const spec = (job && job.spec) || {};
  const meta = k8sObjectMeta(job);
  const startedAt = status.startTime || meta.createdAt || null;
  const completedAt = status.completionTime || null;
  return {
    ...meta,
    status: jobStatus(job),
    startedAt,
    completedAt,
    durationSeconds:
      startedAt && completedAt
        ? Math.max(0, Math.round((Date.parse(completedAt) - Date.parse(startedAt)) / 1000))
        : null,
    succeeded: Number(status.succeeded || 0),
    failed: Number(status.failed || 0),
    active: Number(status.active || 0),
    backoffLimit: spec.backoffLimit ?? null,
    podNames: (pods || []).map((pod) => pod && pod.metadata && pod.metadata.name).filter(Boolean),
    logs: logs || "",
  };
}

function sortJobsNewestFirst(items) {
  return items.slice().sort((left, right) => {
    const leftStatus = (left && left.status) || {};
    const rightStatus = (right && right.status) || {};
    const leftMeta = (left && left.metadata) || {};
    const rightMeta = (right && right.metadata) || {};
    const leftTs = Date.parse(leftStatus.startTime || leftMeta.creationTimestamp || "") || 0;
    const rightTs = Date.parse(rightStatus.startTime || rightMeta.creationTimestamp || "") || 0;
    return rightTs - leftTs;
  });
}

async function listPodsForJob(namespace, jobName) {
  const pods = await kubeGetJson(
    "/api/v1/namespaces/" +
      encodeURIComponent(namespace) +
      "/pods?labelSelector=" +
      encodeURIComponent("job-name=" + jobName),
  );
  return pods && Array.isArray(pods.items) ? pods.items : [];
}

async function getPodLogTail(namespace, pod, tailLines) {
  const podName = pod && pod.metadata && pod.metadata.name;
  if (!podName) return "";
  const containers = (pod && pod.spec && pod.spec.containers) || [];
  const basePath =
    "/api/v1/namespaces/" +
    encodeURIComponent(namespace) +
    "/pods/" +
    encodeURIComponent(podName) +
    "/log?tailLines=" +
    encodeURIComponent(String(tailLines || MANAGED_JOB_LOG_TAIL_LINES));
  let res = await kubeRequest(basePath);
  if (res.statusCode === 200) return res.body || "";
  if (containers.length > 0) {
    res = await kubeRequest(
      basePath + "&container=" + encodeURIComponent(containers[0].name),
    );
    if (res.statusCode === 200) return res.body || "";
  }
  return "";
}

async function getJobLogTail(namespace, jobName, tailLines) {
  const pods = await listPodsForJob(namespace, jobName);
  if (!pods.length) return { pods: [], logs: "" };
  const picked = pods.slice().sort((left, right) => podTimestampMs(right) - podTimestampMs(left))[0];
  const logs = await getPodLogTail(namespace, picked, tailLines);
  return { pods, logs };
}

function cronJobStatus(cronJob) {
  const spec = (cronJob && cronJob.spec) || {};
  const status = (cronJob && cronJob.status) || {};
  return {
    schedule: spec.schedule || "",
    timeZone: spec.timeZone || "",
    suspend: Boolean(spec.suspend),
    concurrencyPolicy: spec.concurrencyPolicy || "Allow",
    activeCount: Array.isArray(status.active) ? status.active.length : 0,
    lastScheduleTime: status.lastScheduleTime || null,
    lastSuccessfulTime: status.lastSuccessfulTime || null,
  };
}

function jobBelongsToCronJob(item, cronJob) {
  const labels = (item && item.metadata && item.metadata.labels) || {};
  const owners = (item && item.metadata && item.metadata.ownerReferences) || [];
  return (
    labels["cronjob-name"] === cronJob ||
    labels["batch.kubernetes.io/cronjob-name"] === cronJob ||
    owners.some((owner) => owner && owner.kind === "CronJob" && owner.name === cronJob)
  );
}

async function managedJobSnapshot(job) {
  const cronJob = await kubeGetJson(managedJobPath(job, "/cronjobs/" + encodeURIComponent(job.cronJob)));
  if (!cronJob) {
    return {
      ...job,
      found: false,
      status: "missing",
      cronJobStatus: null,
      recentRuns: [],
    };
  }

  const jobsList = await kubeGetJson(
    managedJobPath(job, "/jobs"),
  );
  const recentJobs = sortJobsNewestFirst(
    (Array.isArray(jobsList && jobsList.items) ? jobsList.items : [])
      .filter((item) => jobBelongsToCronJob(item, job.cronJob)),
  ).slice(0, 8);
  const recentRuns = [];
  for (const item of recentJobs) {
    const name = item && item.metadata && item.metadata.name;
    const podLog = name ? await getJobLogTail(job.namespace, name, MANAGED_JOB_LOG_TAIL_LINES).catch(() => ({ pods: [], logs: "" })) : { pods: [], logs: "" };
    recentRuns.push(summarizeJob(item, podLog.pods, podLog.logs));
  }

  return {
    ...job,
    found: true,
    status: cronJobStatus(cronJob),
    recentRuns,
    checkedAt: nowIso(),
  };
}

async function listManagedJobsSnapshot() {
  const items = await Promise.all(MANAGED_JOBS.map((job) => managedJobSnapshot(job)));
  return {
    checkedAt: nowIso(),
    items,
    summary: {
      total: items.length,
      found: items.filter((item) => item.found).length,
      suspended: items.filter((item) => item.status && item.status.suspend).length,
      running: items.reduce((sum, item) => sum + Number(item.status && item.status.activeCount || 0), 0),
    },
  };
}

function yamlQuoted(value) {
  return JSON.stringify(String(value ?? ""));
}

function repoTimeZoneValue(timeZone) {
  const normalized = String(timeZone || "").trim();
  if (normalized === "Asia/Singapore") return "${TIMEZONE}";
  return normalized;
}

function updateCronJobRepoYaml(content, spec) {
  let next = String(content || "");
  if (spec.schedule) {
    if (!/^\s{2}schedule:\s*.+$/m.test(next)) throw new Error("cronjob yaml does not contain spec.schedule");
    next = next.replace(/^(\s{2}schedule:\s*).+$/m, "$1" + yamlQuoted(spec.schedule));
  }
  if (spec.timeZone) {
    const repoZone = repoTimeZoneValue(spec.timeZone);
    if (/^\s{2}timeZone:\s*.+$/m.test(next)) {
      next = next.replace(/^(\s{2}timeZone:\s*).+$/m, "$1" + yamlQuoted(repoZone));
    } else if (/^\s{2}schedule:\s*.+$/m.test(next)) {
      next = next.replace(/^(\s{2}schedule:\s*.+)$/m, "$1\n  timeZone: " + yamlQuoted(repoZone));
    } else {
      throw new Error("cronjob yaml does not contain a schedule anchor for timeZone");
    }
  }
  if (Object.prototype.hasOwnProperty.call(spec, "suspend")) {
    const line = "  suspend: " + (spec.suspend ? "true" : "false");
    if (/^\s{2}suspend:\s*(true|false)\s*$/m.test(next)) {
      next = next.replace(/^\s{2}suspend:\s*(true|false)\s*$/m, line);
    } else if (/^\s{2}concurrencyPolicy:\s*.+$/m.test(next)) {
      next = next.replace(/^(\s{2}concurrencyPolicy:\s*.+)$/m, line + "\n$1");
    } else if (/^\s{2}timeZone:\s*.+$/m.test(next)) {
      next = next.replace(/^(\s{2}timeZone:\s*.+)$/m, "$1\n" + line);
    } else {
      throw new Error("cronjob yaml does not contain a spec anchor for suspend");
    }
  }
  return next;
}

async function patchManagedJob(id, body) {
  const job = assertManagedJob(id);
  const spec = {};
  if (Object.prototype.hasOwnProperty.call(body || {}, "suspend")) {
    spec.suspend = Boolean(body.suspend);
  }
  if (Object.prototype.hasOwnProperty.call(body || {}, "schedule")) {
    const schedule = sanitizeCronSchedule(body.schedule);
    if (!schedule) throw new Error("schedule must be a 5-field cron expression");
    spec.schedule = schedule;
  }
  if (Object.prototype.hasOwnProperty.call(body || {}, "timeZone")) {
    const timeZone = sanitizeTimeZone(body.timeZone);
    if (!timeZone) throw new Error("timeZone is invalid");
    spec.timeZone = timeZone;
  }
  if (Object.keys(spec).length === 0) throw new Error("no supported job config fields provided");

  if (!job.repoPath || !job.fluxKustomization) {
    throw new Error("managed job is missing GitOps metadata");
  }
  const file = await githubFileInfo(job.repoPath);
  const nextText = updateCronJobRepoYaml(file.text, spec);
  if (nextText === file.text) {
    return { ...(await managedJobSnapshot(job)), gitops: { changed: false } };
  }
  const result = await githubPutFileText(
    job.repoPath,
    nextText,
    "jobs: update " + job.id,
    file.sha,
  );
  const requestedAt = await reconcileFluxKustomization(job.fluxKustomization);
  appendAuditEntry({ action: "managed-job-config", serviceId: job.namespace + "/" + job.cronJob });
  return {
    ...(await managedJobSnapshot(job)),
    gitops: {
      changed: true,
      commitSha: result && result.commit && result.commit.sha ? result.commit.sha : null,
      requestedAt,
      repoPath: job.repoPath,
    },
  };
}

async function runManagedJobNow(id) {
  const job = assertManagedJob(id);
  const cronJob = await kubeGetJson(managedJobPath(job, "/cronjobs/" + encodeURIComponent(job.cronJob)));
  if (!cronJob) throw new Error("cronjob not found");
  const templateSpec = JSON.parse(JSON.stringify((((cronJob.spec || {}).jobTemplate || {}).spec) || {}));
  if (!templateSpec.template) throw new Error("cronjob jobTemplate is missing a pod template");

  const suffix = Date.now().toString(36);
  const jobName = (job.cronJob + "-manual-" + suffix).slice(0, 63).replace(/-+$/, "");
  const labels = {
    ...((((cronJob.spec || {}).jobTemplate || {}).metadata || {}).labels || {}),
    "app.kubernetes.io/managed-by": "exposure-control",
    "controlpanel.khzaw.dev/job-id": job.id,
    "cronjob-name": job.cronJob,
  };
  templateSpec.ttlSecondsAfterFinished = templateSpec.ttlSecondsAfterFinished || 21600;
  const payload = {
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: {
      name: jobName,
      namespace: job.namespace,
      labels,
      annotations: {
        "controlpanel.khzaw.dev/triggered-at": nowIso(),
        "controlpanel.khzaw.dev/source-cronjob": job.cronJob,
      },
    },
    spec: templateSpec,
  };
  payload.spec.template.metadata = payload.spec.template.metadata || {};
  payload.spec.template.metadata.labels = {
    ...(payload.spec.template.metadata.labels || {}),
    "controlpanel.khzaw.dev/job-id": job.id,
  };

  const created = await kubeRequest(managedJobPath(job, "/jobs"), {
    method: "POST",
    body: payload,
  });
  if (created.statusCode !== 201) {
    throw new Error("failed to create manual job " + jobName + " (" + created.statusCode + ")");
  }
  appendAuditEntry({ action: "managed-job-run", serviceId: job.namespace + "/" + job.cronJob });
  return {
    jobName,
    namespace: job.namespace,
    createdAt: nowIso(),
    snapshot: await managedJobSnapshot(job),
  };
}

async function listNamespacePods(namespace) {
  const key = namespace + "|running";
  if (kubePodsCache.has(key)) return kubePodsCache.get(key);
  const qs = "?fieldSelector=" + encodeURIComponent("status.phase=Running");
  const list = await kubeGetJson("/api/v1/namespaces/" + namespace + "/pods" + qs);
  const items = Array.isArray(list && list.items) ? list.items : [];
  kubePodsCache.set(key, items);
  return items;
}

function podRank(pod) {
  const phase = pod && pod.status && pod.status.phase;
  if (phase === "Running") return 2;
  if (phase === "Pending") return 1;
  return 0;
}

function podTimestampMs(pod) {
  const ts = Date.parse((pod && pod.metadata && pod.metadata.creationTimestamp) || "");
  return Number.isFinite(ts) ? ts : 0;
}

function isBetterPod(candidate, current) {
  if (!current) return true;
  const rankDiff = podRank(candidate) - podRank(current);
  if (rankDiff !== 0) return rankDiff > 0;
  return podTimestampMs(candidate) > podTimestampMs(current);
}

function inferWorkloadId(pod) {
  const labels = (pod && pod.metadata && pod.metadata.labels) || {};
  const instance = labels["app.kubernetes.io/instance"];
  const appName = labels["app.kubernetes.io/name"];
  if (instance) {
    if (appName && appName !== instance) {
      const combined = appName.startsWith(instance) ? appName : instance + "-" + appName;
      return combined;
    }
    return instance;
  }
  if (appName) return appName;

  const owner = (pod && pod.metadata && pod.metadata.ownerReferences && pod.metadata.ownerReferences[0]) || null;
  if (owner && owner.kind === "StatefulSet" && owner.name) return owner.name;
  if (owner && owner.kind === "ReplicaSet" && owner.name) {
    return owner.name.replace(/-[a-f0-9]{9,10}$/i, "");
  }
  if (owner && owner.name) return owner.name;

  const name = (pod && pod.metadata && pod.metadata.name) || "";
  if (!name) return "";
  return name.replace(/-[a-z0-9]{5}$/i, "");
}

function isLikelySidecarContainer(name) {
  const lower = String(name || "").trim().toLowerCase();
  if (!lower) return false;
  return (
    lower === "litestream" ||
    lower === "config-reloader" ||
    lower === "gluetun-webui" ||
    lower === "info" ||
    lower.endsWith("-sidecar") ||
    lower.includes("-sc-")
  );
}

function pickPrimaryContainer(pod, workloadId) {
  const containers = (pod && pod.spec && pod.spec.containers) || [];
  if (containers.length === 0) return null;
  if (containers.length === 1) return containers[0];

  const exactPreferred = containers.find((container) => {
    const name = String((container && container.name) || "").toLowerCase();
    return name === "main" || name === "app";
  });
  if (exactPreferred) return exactPreferred;

  const workload = String(workloadId || "").trim().toLowerCase();
  if (workload) {
    const byWorkload = containers.find((container) => {
      const name = String((container && container.name) || "").toLowerCase();
      return Boolean(name) && (name === workload || workload.endsWith("-" + name));
    });
    if (byWorkload) return byWorkload;
  }

  return (
    containers.find((container) => !isLikelySidecarContainer(container && container.name)) ||
    containers[0]
  );
}

function findContainerStatus(pod, containerName) {
  const statuses = (pod && pod.status && pod.status.containerStatuses) || [];
  return (
    statuses.find((status) => status && status.name === containerName) || null
  );
}

async function mapWithConcurrency(items, limit, worker) {
  const maxWorkers = Math.max(1, Math.min(limit, items.length || 1));
  let cursor = 0;
  const runners = [];
  for (let i = 0; i < maxWorkers; i++) {
    runners.push((async () => {
      while (true) {
        const index = cursor;
        cursor += 1;
        if (index >= items.length) return;
        await worker(items[index], index);
      }
    })());
  }
  await Promise.all(runners);
}

function resolveLatestSemver(currentTag, tags) {
  const current = parseSemverTag(currentTag);
  if (!current || current.prerelease) return null;
  // Large registry tag sets can be truncated by the page limit. Start from
  // the deployed version so a partial listing can never suggest a downgrade.
  let best = current;
  for (const tag of tags || []) {
    const parsed = parseSemverTag(tag);
    if (!parsed || parsed.prerelease) continue;
    if (compareSemver(parsed, best) > 0) best = parsed;
  }
  const updateAvailable = compareSemver(best, current) > 0;
  return {
    latestTag: best.raw,
    updateAvailable,
  };
}

function resolveLatestComparableTag(currentTag, tags) {
  const current = parseComparableTag(currentTag);
  if (!current) return null;

  let best = current;
  for (const tag of tags || []) {
    const parsed = parseComparableTag(tag);
    if (!parsed || !sameComparableTagFamily(current, parsed)) continue;
    if (compareComparableTags(parsed, best) > 0) best = parsed;
  }

  return {
    latestTag: best.raw,
    updateAvailable: compareComparableTags(best, current) > 0,
  };
}

function loadImageUpdateCache() {
  const cached = readJsonFile(IMAGE_UPDATES_CACHE_FILE);
  if (!cached || !Array.isArray(cached.items)) return null;
  return cached;
}

function imageUpdateNextCheckAt(checkedAt) {
  const ts = Date.parse(checkedAt || "");
  if (!Number.isFinite(ts)) return null;
  return new Date(
    ts + IMAGE_UPDATE_CACHE_TTL_HOURS * 60 * 60 * 1000,
  ).toISOString();
}

function isImageUpdateCacheFresh(cached) {
  const nextCheckAt = imageUpdateNextCheckAt(cached && cached.checkedAt);
  if (!nextCheckAt) return false;
  return Date.parse(nextCheckAt) > Date.now();
}

// A registry answer keeps for hours; what runs in the cluster does not. Every
// response restates the cached answers against the cluster as it is now, so an
// update leaves the list when it is live rather than at the next check.
const RUNNING_TTL_MS = 30 * 1000;

function memoized(ttlMs, read) {
  let at = 0;
  let pending = null;
  return () => {
    if (!pending || Date.now() - at > ttlMs) {
      at = Date.now();
      pending = read();
      pending.catch(() => { at = 0; });
    }
    return pending;
  };
}

async function selectWorkloadPods() {
  const selectedPods = new Map();
  for (const namespace of IMAGE_UPDATE_NAMESPACES) {
    kubePodsCache.delete(namespace + "|running");
    const pods = await listNamespacePods(namespace);
    for (const pod of pods) {
      const workloadId = inferWorkloadId(pod);
      if (!workloadId) continue;
      if (IMAGE_UPDATE_EXCLUDED_WORKLOADS.has(workloadId.toLowerCase())) continue;
      const key = namespace + "/" + workloadId;
      if (isBetterPod(pod, selectedPods.get(key))) selectedPods.set(key, pod);
    }
  }
  return selectedPods;
}

function runningImage(pod, workloadId) {
  const container = pickPrimaryContainer(pod, workloadId);
  if (!container || !container.image) return null;
  const status = findContainerStatus(pod, container.name);
  return {
    pod: String((pod.metadata && pod.metadata.name) || ""),
    image: container.image,
    digest: extractImageDigest((status && status.imageID) || ""),
    node: String((pod.spec && pod.spec.nodeName) || ""),
  };
}

const getRunningImages = memoized(RUNNING_TTL_MS, async () => {
  const pods = await selectWorkloadPods();
  return new Map([...pods].map(([key, pod]) => [key, runningImage(pod, key.slice(key.indexOf("/") + 1))]));
});

const getHelmReleases = memoized(RUNNING_TTL_MS, listAllHelmReleases);

function rowVerdict(row, updateAvailable) {
  return {
    ...row,
    updateAvailable,
    status: updateAvailable ? "update" : "current",
    statusText: updateAvailable ? "Update available" : "Up to date",
  };
}

// `running` is absent while a pod is being replaced; the row then holds still.
function restateImageRow(row, running) {
  const ref = running && parseImageReference(running.image);
  if (!ref || (running.image === row.image && (!row.digest || row.digest === running.digest))) return row;
  const moved = { ...row, ...running, imageRepo: ref.registry + "/" + ref.repository, currentVersion: ref.tag || null };
  if (moved.imageRepo === row.imageRepo && row.latestVersion) {
    const latest = resolveLatestSemver(ref.tag, [row.latestVersion]) || resolveLatestComparableTag(ref.tag, [row.latestVersion]);
    if (latest) return rowVerdict({ ...moved, latestVersion: latest.latestTag }, latest.updateAvailable);
    if (ref.tag === row.latestVersion) {
      return rowVerdict(moved, Boolean(row.latestDigests) && !row.latestDigests.includes(running.digest));
    }
  }
  return { ...moved, latestVersion: null, updateAvailable: false, status: "unknown", statusText: "Unknown", detail: "Changed since the last registry check.", tries: 0 };
}

function restateHelmRow(row, release) {
  if (!release) return row;
  const { currentVersion, specVersion } = helmReleaseVersions(release);
  const moved = { ...row, currentVersion, specVersion };
  if (row.status === "unknown") return moved;
  const newer = (best, version) => {
    const [a, b] = [helmSemverParse(version), helmSemverParse(best)];
    return a && b && helmSemverCompare(a, b) > 0 ? version : best;
  };
  const latestVersion = [row.latestVersion, specVersion].reduce(newer, currentVersion);
  return rowVerdict({ ...moved, latestVersion }, latestVersion !== currentVersion);
}

const rowKey = (row) => row.namespace + "/" + row.id;

// When each available version was first seen, so a release Renovate has passed
// over is not taken for one that came out after its last run. A failed lookup
// carries the last version seen, so the clock does not restart after it.
function withFirstSeen(items, previous, checkedAt) {
  const before = new Map(((previous && previous.items) || []).map((item) => [rowKey(item), item]));
  return items.map((item) => {
    const known = before.get(rowKey(item));
    const seen = known && (known.status === "update"
      ? { latestVersion: known.latestVersion, detail: known.detail, at: known.latestSeenAt || previous.checkedAt }
      : known.status === "unknown" ? known.lastSeen : null);
    if (item.status === "unknown") return seen ? { ...item, lastSeen: seen } : item;
    if (item.status !== "update") return item;
    const same = seen && seen.latestVersion === item.latestVersion && seen.detail === item.detail;
    return { ...item, latestSeenAt: same ? seen.at : checkedAt };
  });
}

// Fills each row with what its registry answers. A row left without an answer
// counts its tries, which sets when it is asked for again.
async function lookUpRows(rows, concurrency, resolve) {
  await mapWithConcurrency(rows, concurrency, async (row) => {
    let answer;
    try {
      answer = await resolve(row);
    } catch (err) {
      answer = { status: "unknown", statusText: "Registry error", detail: err.message || err.code || "" };
    }
    const failed = answer.status === "unknown";
    Object.assign(row, answer, {
      tries: failed ? (row.tries || 0) + 1 : undefined,
      triedAt: failed ? nowIso() : undefined,
      lastSeen: undefined,
    });
  });
}

const LOOKUP_RETRY_MS = 5 * 60 * 1000;

// Five minutes after a failure, then twice as long each time: a brief outage
// clears at once, and a registry that limits requests is left alone.
function lookupDue(row, now) {
  if (row.status !== "unknown") return false;
  return !row.tries || now - Date.parse(row.triedAt) >= LOOKUP_RETRY_MS * 2 ** (row.tries - 1);
}

// Asks again only for the rows of a report that have no answer. The report
// keeps its age, because the rest of it is as old as it was.
async function retryLookups({ load, restate, resolve, concurrency, file }) {
  const report = load();
  if (!report) return;
  const rows = (await restate(report)).items.filter((row) => lookupDue(row, Date.now())).map((row) => ({ ...row }));
  if (!rows.length) return;
  await lookUpRows(rows, concurrency, resolve);
  const latest = load();
  // A full check that finished in the meantime has the newer answers.
  if (!latest || latest.checkedAt !== report.checkedAt) return;
  const answers = new Map(withFirstSeen(rows, latest, nowIso()).map((row) => [rowKey(row), row]));
  writeJsonFile(file, { ...latest, items: latest.items.map((row) => answers.get(rowKey(row)) || row) });
}

async function restated(payload, readRunning, restateRow) {
  try {
    const running = await readRunning();
    return { ...payload, items: payload.items.map((row) => restateRow(row, running)) };
  } catch (err) {
    return { ...payload, error: payload.error || "Showing the last check; the cluster did not answer (" + err.message + ")" };
  }
}

const restatedImages = (payload) => restated(payload, getRunningImages, (row, running) => restateImageRow(row, running.get(rowKey(row))));

const restatedCharts = (payload) => restated(payload, async () => new Map((await getHelmReleases()).map((release) =>
  [release.metadata.namespace + "/" + release.metadata.name, release])), (row, releases) => restateHelmRow(row, releases.get(rowKey(row))));

async function buildImageUpdateSnapshot() {
  kubeNodePlatformCache.clear();
  registryTagCache.clear();
  registryManifestCache.clear();
  const selectedPods = await selectWorkloadPods();
  const selectedKeys = Array.from(selectedPods.keys()).slice(
    0,
    IMAGE_UPDATE_MAX_WORKLOADS,
  );

  const items = [];
  const lookups = [];
  let orderIndex = 0;

  for (const key of selectedKeys) {
    const pod = selectedPods.get(key);
    const slash = key.indexOf("/");
    const namespace = slash >= 0 ? key.slice(0, slash) : "default";
    const workloadId = slash >= 0 ? key.slice(slash + 1) : key;
    const podName = String((pod && pod.metadata && pod.metadata.name) || "");
    const running = runningImage(pod, workloadId);

    const base = {
      id: workloadId,
      namespace,
      name: workloadId,
      pod: podName,
      currentVersion: null,
      latestVersion: null,
      image: null,
      imageRepo: null,
      updateAvailable: false,
      status: "unknown",
      statusText: "Unknown",
      detail: "",
      order: orderIndex++,
    };

    if (!running) {
      items.push({
        ...base,
        statusText: "No image",
        detail: "Pod has no primary container image.",
      });
      continue;
    }

    const imageRef = parseImageReference(running.image);
    if (!imageRef) {
      items.push({
        ...base,
        image: running.image,
        statusText: "Invalid image",
        detail: "Could not parse image reference.",
      });
      continue;
    }

    const row = {
      ...base,
      ...running,
      imageRepo: imageRef.registry + "/" + imageRef.repository,
      currentVersion: imageRef.tag || null,
    };
    items.push(row);
    lookups.push(row);
  }

  await lookUpRows(lookups, IMAGE_UPDATE_CONCURRENCY, resolveImageRow);

  items.sort(function(a, b) {
    const aPriority = a.status === "update" ? 0 : 1;
    const bPriority = b.status === "update" ? 0 : 1;
    if (aPriority !== bPriority) return aPriority - bPriority;
    return (a.order || 0) - (b.order || 0);
  });
  for (const item of items) delete item.order;

  const checkedAt = nowIso();
  return {
    checkedAt,
    ttlHours: IMAGE_UPDATE_CACHE_TTL_HOURS,
    items: withFirstSeen(items, loadImageUpdateCache(), checkedAt),
  };
}

async function getImageUpdates(forceRefresh) {
  const cached = loadImageUpdateCache();
  const hasFreshCache = cached && isImageUpdateCacheFresh(cached);

  if (!forceRefresh && hasFreshCache) {
    return {
      ...cached,
      source: "cache",
      stale: false,
      refreshInProgress: Boolean(imageUpdateRefreshPromise),
      nextCheckAt: imageUpdateNextCheckAt(cached.checkedAt),
    };
  }

  if (!imageUpdateRefreshPromise) {
    imageUpdateRefreshPromise = (async () => {
      const snapshot = await buildImageUpdateSnapshot();
      writeJsonFile(IMAGE_UPDATES_CACHE_FILE, snapshot);
      return snapshot;
    })().finally(() => {
      imageUpdateRefreshPromise = null;
    });
    // Nobody awaits a background refresh, and an unhandled rejection exits.
    imageUpdateRefreshPromise.catch((err) => console.warn("image report refresh failed: " + err.message));
  }

  if (!forceRefresh && cached) {
    return {
      ...cached,
      source: "cache",
      stale: true,
      refreshInProgress: true,
      nextCheckAt: imageUpdateNextCheckAt(cached.checkedAt),
    };
  }

  try {
    const fresh = await imageUpdateRefreshPromise;
    return {
      ...fresh,
      source: "live",
      stale: false,
      refreshInProgress: false,
      nextCheckAt: imageUpdateNextCheckAt(fresh.checkedAt),
    };
  } catch (err) {
    if (cached) {
      return {
        ...cached,
        source: "cache",
        stale: true,
        refreshInProgress: false,
        error: err.message,
        nextCheckAt: imageUpdateNextCheckAt(cached.checkedAt),
      };
    }
    throw err;
  }
}

function resolveImageRow(row) {
  const imageRef = parseImageReference(row.image);
  if (!imageRef) return { status: "unknown", statusText: row.statusText, detail: row.detail };
  const semver = parseSemverTag(imageRef.tag);
  const released = semver && !semver.prerelease;
  return resolveImageUpdateFields({
    imageRef,
    currentDigest: row.digest,
    podNodeName: row.node,
    strategy: released ? "semver" : parseComparableTag(imageRef.tag) ? "comparable" : "digest",
  });
}

async function resolveImageUpdateFields(task) {
  if (task.strategy === "semver") {
    const tags = await listRegistryTags(task.imageRef);
    const latest = resolveLatestSemver(task.imageRef.tag, tags);
    if (!latest) {
      return { status: "unknown", statusText: "Unknown", detail: "No stable semver tags found in registry." };
    }
    return {
      latestVersion: latest.latestTag,
      updateAvailable: latest.updateAvailable,
      status: latest.updateAvailable ? "update" : "current",
      statusText: latest.updateAvailable ? "Update available" : "Up to date",
      detail: latest.updateAvailable
        ? "New version " + latest.latestTag + " available."
        : "Running latest known stable version.",
    };
  }

  if (task.strategy === "comparable") {
    const tags = await listRegistryTags(task.imageRef);
    const latest = resolveLatestComparableTag(task.imageRef.tag, tags);
    if (latest) {
      return {
        latestVersion: latest.latestTag,
        updateAvailable: latest.updateAvailable,
        status: latest.updateAvailable ? "update" : "current",
        statusText: latest.updateAvailable ? "Update available" : "Up to date",
        detail: latest.updateAvailable
          ? "New matching tag " + latest.latestTag + " available."
          : "Running latest known matching tag.",
      };
    }
  }

  if (!task.currentDigest) {
    return {
      status: "unknown",
      statusText: "Unknown",
      detail:
        "Current tag '" +
        task.imageRef.tag +
        "' is not version-sortable and pod image digest is unavailable.",
    };
  }

  const platform = task.podNodeName
    ? await getNodePlatform(task.podNodeName)
    : { os: "linux", architecture: "" };
  const remoteManifest = await fetchRegistryManifestDigest(task.imageRef, task.imageRef.tag, platform);
  const remoteDigest = remoteManifest && remoteManifest.digest;
  if (!remoteDigest) {
    return {
      status: "unknown",
      statusText: "Unknown",
      detail:
        "Current tag '" +
        task.imageRef.tag +
        "' could not be compared against a registry digest.",
    };
  }

  const updateAvailable = !digestMatchesRemote(task.currentDigest, remoteManifest);
  return {
    latestVersion: task.imageRef.tag,
    latestDigests: [remoteManifest.indexDigest, remoteManifest.platformDigest].filter(Boolean),
    updateAvailable,
    status: updateAvailable ? "update" : "current",
    statusText: updateAvailable ? "Update available" : "Up to date",
    detail: updateAvailable
      ? "Tag '" + task.imageRef.tag + "' now points to " + shortDigest(remoteDigest) + "."
      : "Registry digest matches running tag '" + task.imageRef.tag + "'.",
  };
}

// ---------------------------------------------------------------------------
// Helm chart update tracker
// ---------------------------------------------------------------------------

async function listAllHelmReleases() {
  const list = await kubeGetJson(
    "/apis/helm.toolkit.fluxcd.io/v2/helmreleases",
  );
  return Array.isArray(list && list.items) ? list.items : [];
}

async function listAllHelmRepositories() {
  const list = await kubeGetJson(
    "/apis/source.toolkit.fluxcd.io/v1/helmrepositories",
  );
  const repos = Array.isArray(list && list.items) ? list.items : [];
  return new Map(
    repos.map((repo) => [
      ((repo.metadata && repo.metadata.namespace) || "") + "/" + ((repo.metadata && repo.metadata.name) || ""),
      repo,
    ]),
  );
}

function helmSemverParse(tag) {
  const match = String(tag || "")
    .trim()
    .match(/^v?(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] || "",
  };
}

function helmSemverCompare(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (!a.prerelease && b.prerelease) return 1;
  if (a.prerelease && !b.prerelease) return -1;
  if (a.prerelease < b.prerelease) return -1;
  if (a.prerelease > b.prerelease) return 1;
  return 0;
}

async function fetchHelmRepoIndex(repoUrl) {
  const trimmed = String(repoUrl || "").replace(/\/+$/, "");
  if (!trimmed) return null;
  if (trimmed.startsWith("oci://")) return null;

  // A failure is kept for a minute, so the releases that share a repository do
  // not each wait on it, and a later retry asks again.
  const known = helmRepoIndexCache.get(trimmed);
  if (known && (known.index || Date.now() - known.at < 60 * 1000)) return known.index;
  const remember = (index) => {
    helmRepoIndexCache.set(trimmed, { index, at: Date.now() });
    return index;
  };

  let currentUrl = trimmed + "/index.yaml";
  try {
    let res = null;
    for (let redirects = 0; redirects < 5; redirects += 1) {
      res = await requestUrl(currentUrl, {
        method: "GET",
        headers: { accept: "application/x-yaml, text/yaml, text/plain" },
        timeoutMs: HELM_UPDATE_HTTP_TIMEOUT_MS,
      });
      if (
        (res.statusCode === 301 ||
          res.statusCode === 302 ||
          res.statusCode === 303 ||
          res.statusCode === 307 ||
          res.statusCode === 308) &&
        res.headers.location
      ) {
        currentUrl = new URL(res.headers.location, currentUrl).toString();
        continue;
      }
      break;
    }
    return remember(res && res.statusCode === 200 ? parseHelmRepoIndex(res.body) : null);
  } catch {
    return remember(null);
  }
}

function parseHelmRepoIndex(body) {
  const entries = {};
  const text = String(body || "");
  const lines = text.split(/\r?\n/);
  let currentChart = null;
  let inEntries = false;
  let chartIndent = null;
  let propIndent = null;

  for (const line of lines) {
    const trimmed = line.trimEnd();
    if (!trimmed || /^\s*#/.test(trimmed)) continue;
    if (/^entries:\s*$/.test(trimmed)) {
      inEntries = true;
      continue;
    }
    if (!inEntries) continue;
    if (/^\S/.test(trimmed)) break;

    const indentMatch = trimmed.match(/^(\s+)/);
    const indent = indentMatch ? indentMatch[1].length : 0;

    if (chartIndent === null || indent === chartIndent) {
      const chartMatch = trimmed.match(/^\s+["']?([a-zA-Z0-9._-]+)["']?:\s*$/);
      if (chartMatch) {
        chartIndent = indent;
        currentChart = chartMatch[1];
        propIndent = null;
        if (!entries[currentChart]) entries[currentChart] = [];
        continue;
      }
    }

    if (!currentChart) continue;

    const itemMatch = trimmed.match(/^(\s+)-\s+(.*)$/);
    if (
      itemMatch &&
      itemMatch[1].length >= chartIndent &&
      (propIndent === null || itemMatch[1].length + 2 === propIndent)
    ) {
      propIndent = itemMatch[1].length + 2;
      const inlineVersion = itemMatch[2].match(/^version:\s*["']?([^"'\s]+)["']?\s*$/);
      if (inlineVersion) {
        entries[currentChart].push(inlineVersion[1]);
      }
      continue;
    }

    if (propIndent !== null && indent === propIndent) {
      const versionMatch = trimmed.match(/^\s+version:\s*["']?([^"'\s]+)["']?\s*$/);
      if (versionMatch) {
        entries[currentChart].push(versionMatch[1]);
      }
    }
  }
  return entries;
}

function findLatestHelmVersion(chartName, repoIndex, currentVersion) {
  if (!repoIndex || !repoIndex[chartName]) return null;
  const versions = repoIndex[chartName];
  const current = helmSemverParse(currentVersion);
  if (!current) return null;

  let best = null;
  let bestParsed = null;
  for (const v of versions) {
    const parsed = helmSemverParse(v);
    if (!parsed) continue;
    if (parsed.prerelease) continue;
    if (parsed.major !== current.major) continue;
    if (!bestParsed || helmSemverCompare(parsed, bestParsed) > 0) {
      best = v;
      bestParsed = parsed;
    }
  }
  if (!bestParsed) return null;
  if (helmSemverCompare(bestParsed, current) < 0) return currentVersion;
  return best;
}

async function fetchOciChartTags(ociUrl, chartName, currentVersion) {
  const trimmed = String(ociUrl || "").replace(/^oci:\/\//, "").replace(/\/+$/, "");
  if (!trimmed) return [];
  const registry = trimmed.split("/")[0];
  const repoPath = trimmed.slice(registry.length + 1);
  const fullRepo = repoPath ? repoPath + "/" + chartName : chartName;

  try {
    return await listRegistryTags({
      registry,
      repository: fullRepo,
      tag: String(currentVersion || "").trim(),
    });
  } catch {
    return [];
  }
}

function findLatestFromTags(tags, currentVersion) {
  const current = helmSemverParse(currentVersion);
  if (!current) return null;
  let best = null;
  let bestParsed = null;
  for (const tag of tags) {
    const parsed = helmSemverParse(tag);
    if (!parsed) continue;
    if (parsed.prerelease) continue;
    if (parsed.major !== current.major) continue;
    if (!bestParsed || helmSemverCompare(parsed, bestParsed) > 0) {
      best = tag;
      bestParsed = parsed;
    }
  }
  if (!bestParsed) return null;
  if (helmSemverCompare(bestParsed, current) < 0) return currentVersion;
  return best;
}

// The version that is live is the newest one Helm finished deploying. An attempt
// in progress, or one that failed, is not it.
function helmReleaseVersions(release) {
  const status = release.status || {};
  const specVersion = String(((((release.spec || {}).chart || {}).spec) || {}).version || "").trim();
  const deployed = (Array.isArray(status.history) ? status.history : []).find((entry) => entry && entry.status === "deployed");
  const live = (deployed && deployed.chartVersion) || status.lastAppliedRevision || status.lastAttemptedRevision || specVersion;
  return { specVersion, currentVersion: String(live).replace(/^[^/]*\//, "").split(/[@+]/)[0] };
}

async function resolveHelmUpdateFields(row) {
  if (!row.repoUrl) {
    return { status: "unknown", statusText: "No repo", detail: "HelmRepository source not found." };
  }

  if (row.repoUrl.startsWith("oci://")) {
    const tags = await fetchOciChartTags(row.repoUrl, row.chart, row.currentVersion);
    if (!tags.length) {
      return { status: "unknown", statusText: "Unknown", detail: "Could not fetch OCI tags for " + row.chart + "." };
    }
    const latest = findLatestFromTags(tags, row.currentVersion);
    if (!latest) {
      return { status: "unknown", statusText: "Unknown", detail: "No compatible version found in OCI tags." };
    }
    const currentParsed = helmSemverParse(row.currentVersion);
    const latestParsed = helmSemverParse(latest);
    const updateAvailable = Boolean(currentParsed && latestParsed && helmSemverCompare(latestParsed, currentParsed) > 0);
    return {
      latestVersion: latest,
      updateAvailable,
      status: updateAvailable ? "update" : "current",
      statusText: updateAvailable ? "Update available" : "Up to date",
      detail: updateAvailable
        ? "New chart version " + latest + " available."
        : "Running latest chart version in this major.",
    };
  }

  const index = await fetchHelmRepoIndex(row.repoUrl);
  if (!index) {
    return { status: "unknown", statusText: "Unknown", detail: "Could not fetch repo index from " + row.repoUrl + "." };
  }
  const latest = findLatestHelmVersion(row.chart, index, row.currentVersion);
  if (!latest) {
    return { status: "unknown", statusText: "Unknown", detail: "No compatible version found for chart " + row.chart + "." };
  }
  const currentParsed = helmSemverParse(row.currentVersion);
  const latestParsed = helmSemverParse(latest);
  const updateAvailable = Boolean(currentParsed && latestParsed && helmSemverCompare(latestParsed, currentParsed) > 0);
  return {
    latestVersion: latest,
    updateAvailable,
    status: updateAvailable ? "update" : "current",
    statusText: updateAvailable ? "Update available" : "Up to date",
    detail: updateAvailable
      ? "New chart version " + latest + " available."
      : "Running latest chart version in this major.",
  };
}

async function buildHelmUpdateSnapshot() {
  helmRepoIndexCache.clear();
  const helmReleases = await listAllHelmReleases();
  const helmRepos = await listAllHelmRepositories();

  const items = helmReleases.map((hr) => {
    const meta = hr.metadata || {};
    const spec = hr.spec || {};
    const chart = spec.chart || {};
    const chartSpec = chart.spec || {};
    const sourceRef = chartSpec.sourceRef || {};
    const { currentVersion, specVersion } = helmReleaseVersions(hr);
    const chartName = String(chartSpec.chart || "").trim();
    const repoName = String(sourceRef.name || "").trim();
    const repoNamespace = String(sourceRef.namespace || meta.namespace || "flux-system").trim();
    const repoKey = repoNamespace + "/" + repoName;
    const repo = helmRepos.get(repoKey);
    const repoUrl = repo && repo.spec ? String(repo.spec.url || "").trim() : "";

    return {
      id: String(meta.name || ""),
      namespace: String(meta.namespace || "default"),
      name: String(meta.name || ""),
      chart: chartName,
      repo: repoName,
      repoUrl: repoUrl,
      currentVersion,
      specVersion,
      latestVersion: null,
      updateAvailable: false,
      status: "unknown",
      statusText: "Unknown",
      detail: "",
    };
  });

  await lookUpRows(items, HELM_UPDATE_CONCURRENCY, resolveHelmUpdateFields);

  items.sort(function(a, b) {
    const aPriority = a.status === "update" ? 0 : 1;
    const bPriority = b.status === "update" ? 0 : 1;
    if (aPriority !== bPriority) return aPriority - bPriority;
    return (a.name || "").localeCompare(b.name || "");
  });

  const checkedAt = nowIso();
  return {
    checkedAt,
    ttlHours: HELM_UPDATE_CACHE_TTL_HOURS,
    items: withFirstSeen(items, loadHelmUpdateCache(), checkedAt),
  };
}

function helmUpdateNextCheckAt(checkedAt) {
  const ts = Date.parse(checkedAt || "");
  if (!Number.isFinite(ts)) return null;
  return new Date(ts + HELM_UPDATE_CACHE_TTL_HOURS * 60 * 60 * 1000).toISOString();
}

function loadHelmUpdateCache() {
  const cached = readJsonFile(HELM_UPDATES_CACHE_FILE);
  if (!cached || !Array.isArray(cached.items)) return null;
  return cached;
}

function isHelmUpdateCacheFresh(cached) {
  const nextCheckAt = helmUpdateNextCheckAt(cached && cached.checkedAt);
  if (!nextCheckAt) return false;
  return Date.parse(nextCheckAt) > Date.now();
}

async function getHelmUpdates(forceRefresh) {
  const cached = loadHelmUpdateCache();
  const hasFreshCache = cached && isHelmUpdateCacheFresh(cached);

  if (!forceRefresh && hasFreshCache) {
    return {
      ...cached,
      source: "cache",
      stale: false,
      refreshInProgress: Boolean(helmUpdateRefreshPromise),
      nextCheckAt: helmUpdateNextCheckAt(cached.checkedAt),
    };
  }

  if (!helmUpdateRefreshPromise) {
    helmUpdateRefreshPromise = (async () => {
      const snapshot = await buildHelmUpdateSnapshot();
      writeJsonFile(HELM_UPDATES_CACHE_FILE, snapshot);
      return snapshot;
    })().finally(() => {
      helmUpdateRefreshPromise = null;
    });
    // Nobody awaits a background refresh, and an unhandled rejection exits.
    helmUpdateRefreshPromise.catch((err) => console.warn("chart report refresh failed: " + err.message));
  }

  if (!forceRefresh && cached) {
    return {
      ...cached,
      source: "cache",
      stale: true,
      refreshInProgress: true,
      nextCheckAt: helmUpdateNextCheckAt(cached.checkedAt),
    };
  }

  try {
    const fresh = await helmUpdateRefreshPromise;
    return {
      ...fresh,
      source: "live",
      stale: false,
      refreshInProgress: false,
      nextCheckAt: helmUpdateNextCheckAt(fresh.checkedAt),
    };
  } catch (err) {
    if (cached) {
      return {
        ...cached,
        source: "cache",
        stale: true,
        refreshInProgress: false,
        error: err.message,
        nextCheckAt: helmUpdateNextCheckAt(cached.checkedAt),
      };
    }
    throw err;
  }
}

async function getTransmissionVpnControlConfig() {
  const cm = await kubeGetJson(
    "/api/v1/namespaces/" + TRANSMISSION_VPN_NAMESPACE + "/configmaps/" + TRANSMISSION_VPN_CONTROL_CONFIGMAP,
  );
  if (!cm || !cm.data) {
    throw new Error("transmission vpn control configmap not found");
  }

  const defaultMode =
    normalizeTransmissionVpnMode(cm.data["default-mode"]) || "direct";
  const runtimeConfigMap =
    String(cm.data["runtime-configmap"] || "").trim() ||
    TRANSMISSION_VPN_RUNTIME_CONFIGMAP_FALLBACK;
  const directValues = String(cm.data["direct-values.yaml"] || "").trim();
  const vpnValues = String(cm.data["vpn-values.yaml"] || "").trim();
  if (!directValues || !vpnValues) {
    throw new Error("transmission vpn control configmap is missing mode templates");
  }

  return {
    namespace: TRANSMISSION_VPN_NAMESPACE,
    defaultMode,
    runtimeConfigMap,
    directValues,
    vpnValues,
    provider: String(cm.data.provider || "custom").trim() || "custom",
    vpnType: String(cm.data["vpn-type"] || "wireguard").trim() || "wireguard",
    placeholderConfig:
      String(cm.data["placeholder-config"] || "").toLowerCase() === "true",
  };
}

function transmissionVpnConfigMapLabels() {
  return {
    "reconcile.fluxcd.io/watch": "Enabled",
    "app.kubernetes.io/name": "transmission",
    "app.kubernetes.io/component": "vpn-state",
  };
}

function transmissionVpnValuesForMode(config, mode) {
  return mode === "vpn" ? config.vpnValues : config.directValues;
}

async function ensureTransmissionVpnState() {
  const config = await getTransmissionVpnControlConfig();
  const path = "/api/v1/namespaces/" + config.namespace + "/configmaps/" + config.runtimeConfigMap;
  let cm = await kubeGetJson(path);
  if (!cm || !cm.data) {
    cm = await kubeUpsertConfigMap(
      config.namespace,
      config.runtimeConfigMap,
      {
        mode: config.defaultMode,
        "values.yaml": transmissionVpnValuesForMode(config, config.defaultMode),
        updatedAt: nowIso(),
        source: "default-seed",
      },
      transmissionVpnConfigMapLabels(),
    );
  }
  return { config, cm };
}

function selectTransmissionPod(pods) {
  return (pods || [])
    .filter((pod) => String(inferWorkloadId(pod) || "").toLowerCase() === "transmission")
    .reduce((best, pod) => isBetterPod(pod, best) ? pod : best, null);
}

async function getTransmissionVpnStatus() {
  const { config, cm } = await ensureTransmissionVpnState();
  const data = (cm && cm.data) || {};
  const desiredMode =
    normalizeTransmissionVpnMode(data.mode) || config.defaultMode;
  const updatedAt = data.updatedAt || null;
  let effectiveMode = desiredMode;
  let rolloutPending = false;
  let podName = null;
  let podPhase = null;

  try {
    const pods = await listNamespacePods(config.namespace);
    const pod = selectTransmissionPod(pods);
    if (pod) {
      podName = (pod.metadata && pod.metadata.name) || null;
      podPhase = (pod.status && pod.status.phase) || null;
      const containerNames = ((pod.spec && pod.spec.containers) || [])
        .map((container) => String(container.name || "").toLowerCase());
      effectiveMode = containerNames.includes("gluetun") ? "vpn" : "direct";
      rolloutPending = effectiveMode !== desiredMode || podPhase !== "Running";
    } else {
      rolloutPending = true;
      effectiveMode = null;
    }
  } catch (err) {
    rolloutPending = true;
  }

  return {
    desiredMode,
    effectiveMode,
    enabled: desiredMode === "vpn",
    defaultMode: config.defaultMode,
    provider: config.provider,
    vpnType: config.vpnType,
    placeholderConfig: config.placeholderConfig,
    runtimeConfigMap: config.runtimeConfigMap,
    updatedAt,
    rolloutPending,
    podName,
    podPhase,
  };
}

async function setTransmissionVpnMode(mode) {
  const normalizedMode = normalizeTransmissionVpnMode(mode);
  if (!normalizedMode) throw new Error("invalid transmission vpn mode");

  const { config } = await ensureTransmissionVpnState();
  await kubeUpsertConfigMap(
    config.namespace,
    config.runtimeConfigMap,
    {
      mode: normalizedMode,
      "values.yaml": transmissionVpnValuesForMode(config, normalizedMode),
      updatedAt: nowIso(),
      source: "control-panel",
    },
    transmissionVpnConfigMapLabels(),
  );
  kubePodsCache.delete(config.namespace + "|running");
  appendAuditEntry({
    action: "transmission-vpn-set",
    serviceId: "transmission",
    mode: normalizedMode,
  });
  return getTransmissionVpnStatus();
}

const services = loadServices();
const travelConfig = loadTravelConfig();
const accessVerifier = CF_ACCESS_TEAM_DOMAIN
  ? createAccessVerifier({
    teamDomain: CF_ACCESS_TEAM_DOMAIN,
    fetchJson: async (url) => {
      const response = await requestUrl(url, {
        headers: { accept: "application/json" }, timeoutMs: 5000, totalTimeoutMs: 8000,
        maxBodyBytes: 256 * 1024,
      });
      if (response.statusCode !== 200) throw new Error("certs endpoint returned " + response.statusCode);
      return JSON.parse(response.body);
    },
  })
  : null;

const dnsUsage = createDnsUsage({
  token: CLOUDFLARE_DNS_READ_TOKEN,
  zoneName: DNS_USAGE_ZONE,
  fetchJson: async (url, headers) => {
    const response = await requestUrl(url, {
      headers: { accept: "application/json", ...headers }, timeoutMs: 5000, totalTimeoutMs: 8000,
      maxBodyBytes: 256 * 1024,
    });
    return JSON.parse(response.body);
  },
});

async function checkAccessToken(svc, token) {
  if (!accessVerifier) {
    return { status: 403, message: "cloudflare access verification is not configured" };
  }
  try {
    await accessVerifier.verify(token, { audience: svc.accessAud });
    return null;
  } catch (error) {
    const status = error instanceof AccessTokenError ? error.status : 503;
    console.warn("cloudflare access token rejected for " + svc.id + ": " + describeError(error));
    return status === 503
      ? { status, message: "cloudflare access verification unavailable" }
      : { status: 403, message: "cloudflare access token rejected" };
  }
}
const serviceById = new Map(services.map((svc) => [svc.id, svc]));
const serviceByHost = new Map(
  services.map((svc) => [servicePublicHost(svc), svc]),
);
const exposureCore = createExposureCore({
  services,
  initialState: loadState(services),
  saveState,
  appendAuditEntry,
  publicHost: servicePublicHost,
  defaultExpiryHours: DEFAULT_EXPIRY_HOURS,
  defaultAuthMode: DEFAULT_AUTH_MODE,
});

async function buildTravelSnapshot() {
  const connector = await getTravelConnectorStatus(travelConfig);
  const transmission = await getTransmissionVpnStatus().catch((err) => ({
    desiredMode: null,
    effectiveMode: null,
    rolloutPending: true,
    error: err.message,
    placeholderConfig: false,
  }));
  const probedTargets = await Promise.all(
    travelConfig.targets
      .slice()
      .sort((left, right) => Number(left.priority || 0) - Number(right.priority || 0))
      .map((target) => probeTravelTarget(target)),
  );
  const bundles = travelConfig.bundles.map((bundle) => {
    const targets = probedTargets.filter((target) => target.bundle === bundle.id);
    return {
      ...bundle,
      state: worstTravelState(targets.map((target) => target.state)),
      targets,
    };
  });
  const activeShares = snapshotServices()
    .filter((item) => item.enabled && item.kind !== "agent")
    .map((item) => ({
      id: item.id,
      name: item.name,
      publicUrl: item.publicUrl,
      authMode: item.authMode,
      expiresAt: item.expiresAt,
    }));
  const privateTargets = probedTargets.filter((target) => target.access === "tailnet-private");
  const privateProbeState = worstTravelState(privateTargets.map((target) => target.state));
  const privateAccessState =
    connector.state === "blocked"
      ? "blocked"
      : worstTravelState([connector.state, privateProbeState]);
  const exitNodeState = !connector.ready
    ? "blocked"
    : connector.expectsExitNode && !connector.exitNode
      ? "degraded"
      : "ready";
  const shareState = activeShares.length > 0 ? "degraded" : "ready";
  const transmissionState =
    transmission && transmission.rolloutPending
      ? "degraded"
      : transmission && transmission.placeholderConfig && transmission.desiredMode === "vpn"
        ? "degraded"
        : transmission && transmission.desiredMode
          ? "ready"
          : "unknown";
  const summaryState = worstTravelState([
    privateAccessState,
    exitNodeState,
    shareState,
    transmissionState,
  ]);
  const notes = [
    {
      level: "info",
      code: "client-tailnet-required",
      message: "Connect to Tailscale for private hosts.",
    },
    {
      level: "info",
      code: "client-exit-node-required",
      message: "Select the exit node on your device.",
    },
    transmission && transmission.placeholderConfig && {
      level: transmission.desiredMode === "vpn" ? "warn" : "info",
      code: "transmission-placeholder-vpn",
      message: "Transmission needs WireGuard credentials.",
    },
    activeShares.length > 0 && {
      level: "warn",
      code: "active-public-shares",
      message:
        String(activeShares.length) +
        " temporary public share" +
        (activeShares.length === 1 ? " is" : "s are") +
        " active.",
    },
    connector.state !== "ready" && {
      level: "warn",
      code: "connector-degraded",
      message: "Check ConnectorReady and advertised /32 routes.",
    },
  ].filter(Boolean);

  metrics.travelLastSnapshotTimestampSeconds = Math.floor(Date.now() / 1000);
  metrics.travelSummaryState = summaryState;
  metrics.travelConnectorReady = connector.ready ? 1 : 0;
  metrics.travelConnectorRoutesOk = connector.expectedRoutesOk ? 1 : 0;

  return {
    checkedAt: nowIso(),
    summary: {
      state: summaryState,
      headline: travelHeadline(summaryState, connector, activeShares, transmission),
    },
    connector,
    privateAccess: {
      state: privateAccessState,
      ...summarizeTravelTargets(privateTargets),
    },
    exitNode: {
      state: exitNodeState,
      detail: connector.ready
        ? connector.exitNode
          ? "Connector is configured as an exit node."
          : "Connector is healthy, but exit-node mode is not enabled."
        : "Connector is not ready, so exit-node travel egress is not available.",
    },
    transmission: {
      ...transmission,
      state: transmissionState,
      webUiUrl: TRANSMISSION_VPN_WEBUI_URL,
    },
    exposures: {
      state: shareState,
      activeCount: activeShares.length,
      items: activeShares,
    },
    bundles,
    notes,
  };
}

async function getTravelSnapshot(forceRefresh) {
  const now = Date.now();
  if (
    !forceRefresh &&
    travelSnapshotCache.snapshot &&
    now - travelSnapshotCache.ts < TRAVEL_CACHE_TTL_SECONDS * 1000
  ) {
    return travelSnapshotCache.snapshot;
  }
  if (!travelSnapshotCache.promise) {
    travelSnapshotCache.promise = buildTravelSnapshot()
      .then((snapshot) => {
        travelSnapshotCache.snapshot = snapshot;
        travelSnapshotCache.ts = Date.now();
        return snapshot;
      })
      .finally(() => {
        travelSnapshotCache.promise = null;
      });
  }
  return travelSnapshotCache.promise;
}

// Startup and periodic reconciliation use the same policy as manual writes.
const expiredOnStartup = exposureCore.expire("startup");
console.log(
  "state: recovered " + services.length + " services, " + exposureCore.activeCount() +
  " active, " + expiredOnStartup + " expired on startup",
);

if (kubeApiAvailable()) {
  getTransmissionVpnStatus()
    .then((status) => {
      console.log(
        "transmission-vpn: desired=" + status.desiredMode + " default=" + status.defaultMode,
      );
    })
    .catch((err) => {
      console.error("transmission-vpn: bootstrap failed:", err.message);
    });
}

function snapshotServices() {
  return exposureCore.list();
}

function disableExpiredExposures() {
  try {
    metrics.expiredDisableTotal += exposureCore.expire();
    metrics.lastReconcileTimestampSeconds = Math.floor(Date.now() / 1000);
  } catch (err) {
    metrics.reconcileErrorsTotal += 1;
    console.error("reconcile error:", err.message);
  }
}

const IMAGE_REPORT = {
  read: getImageUpdates,
  load: loadImageUpdateCache,
  restate: restatedImages,
  resolve: resolveImageRow,
  concurrency: IMAGE_UPDATE_CONCURRENCY,
  file: IMAGE_UPDATES_CACHE_FILE,
};

const HELM_REPORT = {
  read: getHelmUpdates,
  load: loadHelmUpdateCache,
  restate: restatedCharts,
  resolve: resolveHelmUpdateFields,
  concurrency: HELM_UPDATE_CONCURRENCY,
  file: HELM_UPDATES_CACHE_FILE,
};

function startBackgroundTimers() {
  setInterval(
    disableExpiredExposures,
    Math.max(RECONCILE_INTERVAL_SECONDS, 15) * 1000,
  ).unref();
  setInterval(
    () => {
      const now = Date.now();
      const windowMs = SHARE_RATE_LIMIT_WINDOW_SECONDS * 1000;
      for (const [key, entry] of rateLimits.entries()) {
        if (now - entry.startMs > windowMs * 2) rateLimits.delete(key);
      }
    },
    Math.max(SHARE_RATE_LIMIT_WINDOW_SECONDS, 15) * 1000,
  ).unref();
  // Reading an expired report starts its refresh, so nobody has to open the
  // page for the next visit to find a recent one. A report still in date only
  // has its missing answers asked for again.
  const refreshReports = () => {
    for (const report of [IMAGE_REPORT, HELM_REPORT]) {
      report.read(false)
        .then((payload) => payload.refreshInProgress ? undefined : retryLookups(report))
        .catch((err) => console.warn("update lookups failed: " + err.message));
    }
  };
  setTimeout(refreshReports, 60 * 1000).unref();
  setInterval(refreshReports, 2 * 60 * 1000).unref();
}

function activeExposureCount() {
  return exposureCore.activeCount();
}

function renderMetrics() {
  return [
    "# HELP exposure_control_metrics_proxy_requests_total Prometheus upstream requests by result.",
    "# TYPE exposure_control_metrics_proxy_requests_total counter",
    'exposure_control_metrics_proxy_requests_total{result="success"} ' + metrics.metricsProxyRequests.success,
    'exposure_control_metrics_proxy_requests_total{result="error"} ' + metrics.metricsProxyRequests.error,
    "# HELP exposure_control_metrics_proxy_cache_hits_total Named metric cache hits.",
    "# TYPE exposure_control_metrics_proxy_cache_hits_total counter",
    "exposure_control_metrics_proxy_cache_hits_total " + metrics.metricsProxyCacheHits,
    "# HELP exposure_control_active_exposures Number of currently active temporary public exposures.",
    "# TYPE exposure_control_active_exposures gauge",
    "exposure_control_active_exposures " + activeExposureCount(),
    "# HELP exposure_control_enable_total Number of manual enable operations.",
    "# TYPE exposure_control_enable_total counter",
    "exposure_control_enable_total " + metrics.enableTotal,
    "# HELP exposure_control_update_total Number of edits to live shares.",
    "# TYPE exposure_control_update_total counter",
    "exposure_control_update_total " + metrics.updateTotal,
    "# HELP exposure_control_disable_total Number of manual disable operations.",
    "# TYPE exposure_control_disable_total counter",
    "exposure_control_disable_total " + metrics.disableTotal,
    "# HELP exposure_control_emergency_disable_total Number of exposures disabled via emergency shutdown.",
    "# TYPE exposure_control_emergency_disable_total counter",
    "exposure_control_emergency_disable_total " + metrics.emergencyDisableTotal,
    "# HELP exposure_control_expired_disable_total Number of exposures auto-disabled due to expiry.",
    "# TYPE exposure_control_expired_disable_total counter",
    "exposure_control_expired_disable_total " + metrics.expiredDisableTotal,
    "# HELP exposure_control_share_allowed_total Number of share requests forwarded to upstreams.",
    "# TYPE exposure_control_share_allowed_total counter",
    "exposure_control_share_allowed_total " + metrics.shareAllowedTotal,
    "# HELP exposure_control_share_denied_disabled_total Number of share requests denied because exposure was disabled.",
    "# TYPE exposure_control_share_denied_disabled_total counter",
    "exposure_control_share_denied_disabled_total " + metrics.shareDeniedDisabledTotal,
    "# HELP exposure_control_share_denied_auth_total Number of share requests denied due to a missing or unverified Cloudflare Access token.",
    "# TYPE exposure_control_share_denied_auth_total counter",
    "exposure_control_share_denied_auth_total " + metrics.shareDeniedAuthTotal,
    "# HELP exposure_control_share_denied_rate_limited_total Number of share requests denied by rate limit.",
    "# TYPE exposure_control_share_denied_rate_limited_total counter",
    "exposure_control_share_denied_rate_limited_total " + metrics.shareDeniedRateLimitedTotal,
    "# HELP exposure_control_reconcile_errors_total Number of errors in expiry reconciliation.",
    "# TYPE exposure_control_reconcile_errors_total counter",
    "exposure_control_reconcile_errors_total " + metrics.reconcileErrorsTotal,
    "# HELP exposure_control_last_reconcile_timestamp_seconds Unix timestamp of the last successful reconciliation loop.",
    "# TYPE exposure_control_last_reconcile_timestamp_seconds gauge",
    "exposure_control_last_reconcile_timestamp_seconds " + metrics.lastReconcileTimestampSeconds,
    "# HELP exposure_control_travel_last_snapshot_timestamp_seconds Unix timestamp of the last travel snapshot.",
    "# TYPE exposure_control_travel_last_snapshot_timestamp_seconds gauge",
    "exposure_control_travel_last_snapshot_timestamp_seconds " + metrics.travelLastSnapshotTimestampSeconds,
    "# HELP exposure_control_travel_connector_ready Whether the travel connector is ready in the last snapshot.",
    "# TYPE exposure_control_travel_connector_ready gauge",
    "exposure_control_travel_connector_ready " + metrics.travelConnectorReady,
    "# HELP exposure_control_travel_connector_routes_ok Whether expected travel routes matched in the last snapshot.",
    "# TYPE exposure_control_travel_connector_routes_ok gauge",
    "exposure_control_travel_connector_routes_ok " + metrics.travelConnectorRoutesOk,
    "# HELP exposure_control_travel_summary_state Travel summary state from the last snapshot.",
    "# TYPE exposure_control_travel_summary_state gauge",
    'exposure_control_travel_summary_state{state="ready"} ' + (metrics.travelSummaryState === "ready" ? 1 : 0),
    'exposure_control_travel_summary_state{state="degraded"} ' + (metrics.travelSummaryState === "degraded" ? 1 : 0),
    'exposure_control_travel_summary_state{state="blocked"} ' + (metrics.travelSummaryState === "blocked" ? 1 : 0),
    'exposure_control_travel_summary_state{state="unknown"} ' + (metrics.travelSummaryState === "unknown" ? 1 : 0),
    "",
  ].join("\n");
}

async function listAllKustomizations() {
  const list = await kubeGetJson(
    "/apis/kustomize.toolkit.fluxcd.io/v1/kustomizations",
  );
  return Array.isArray(list && list.items) ? list.items : [];
}

async function activityCommitFileNames(sha) {
  if (activityCommitFiles.has(sha)) return activityCommitFiles.get(sha);
  const detail = await githubRequest(
    githubRepositoryPath() + "/commits/" + encodeURIComponent(sha),
  );
  const files = (Array.isArray(detail && detail.files) ? detail.files : [])
    .flatMap((file) => [file && file.filename, file && file.previous_filename])
    .filter(Boolean)
    .map(String);
  activityCommitFiles.set(sha, files);
  return files;
}

async function listActivityGit() {
  const since = new Date(
    Date.now() - activityFeed.WINDOW_HOURS * 3600000,
  ).toISOString();
  const listing = await githubRequest(
    githubRepositoryPath() +
      "/commits?sha=" + encodeURIComponent(ACTIVITY_BRANCH) +
      "&since=" + encodeURIComponent(since) +
      "&per_page=100",
  );
  const commits = Array.isArray(listing) ? listing : [];
  const current = new Set(
    commits.map((commit) => String((commit && commit.sha) || "").toLowerCase()),
  );
  for (const sha of activityCommitFiles.keys()) {
    if (!current.has(sha)) activityCommitFiles.delete(sha);
  }
  const files = new Map();
  await mapWithConcurrency([...current].filter(Boolean), 6, async (sha) => {
    // A commit whose files cannot be read still appears, without an area.
    files.set(sha, await activityCommitFileNames(sha).catch(() => []));
  });
  return { commits, files };
}

// Run summaries only: the Jobs page owns pods and log tails.
async function listManagedJobRuns() {
  const namespaces = [...new Set(MANAGED_JOBS.map((job) => job.namespace))];
  const jobsByNamespace = new Map(
    await Promise.all(
      namespaces.map(async (namespace) => {
        const list = await kubeGetJson(
          "/apis/batch/v1/namespaces/" + encodeURIComponent(namespace) + "/jobs",
        );
        return [namespace, Array.isArray(list && list.items) ? list.items : []];
      }),
    ),
  );
  return MANAGED_JOBS.map((job) => ({
    job,
    runs: jobsByNamespace
      .get(job.namespace)
      .filter((item) => jobBelongsToCronJob(item, job.cronJob))
      .map((item) => summarizeJob(item, [], "")),
  }));
}

async function buildActivitySnapshot() {
  const unavailable = (message) => Promise.reject(new Error(message));
  const kube = kubeApiAvailable();
  const git = githubConfigured();
  const [gitData, helmReleases, kustomizations, jobRuns] = await Promise.allSettled([
    git ? listActivityGit() : unavailable("GitHub integration is not configured."),
    kube ? listAllHelmReleases() : unavailable("kubernetes api unavailable"),
    kube ? listAllKustomizations() : unavailable("kubernetes api unavailable"),
    kube ? listManagedJobRuns() : unavailable("kubernetes api unavailable"),
  ]);
  const settled = (result, fallback) =>
    result.status === "fulfilled" ? result.value : fallback;
  const sourceState = (result) =>
    result.status === "fulfilled" ? "live" : "unavailable";
  const fluxAvailable =
    helmReleases.status === "fulfilled" && kustomizations.status === "fulfilled";
  const feed = activityFeed.buildFeed({
    commits: settled(gitData, { commits: [] }).commits,
    commitFiles: settled(gitData, { files: new Map() }).files,
    helmReleases: settled(helmReleases, []),
    kustomizations: settled(kustomizations, []),
    audit: loadAuditEntries(200),
    jobs: MANAGED_JOBS,
    jobRuns: settled(jobRuns, []),
    repository: GITHUB_REPOSITORY,
    rootKustomization: ACTIVITY_ROOT_KUSTOMIZATION,
    panelAuthor: SECRET_EDITOR_GIT_AUTHOR_NAME,
    gitAvailable: gitData.status === "fulfilled",
    fluxAvailable,
  });
  return {
    ...feed,
    sources: {
      git: git ? sourceState(gitData) : "unconfigured",
      flux: fluxAvailable ? "live" : "unavailable",
      jobs: sourceState(jobRuns),
      panel: "live",
    },
    checkedAt: nowIso(),
  };
}

async function getActivityFeed(forceRefresh) {
  const cacheAgeMs = Date.now() - activityCache.ts;
  if (
    !forceRefresh &&
    activityCache.snapshot &&
    cacheAgeMs < ACTIVITY_CACHE_TTL_SECONDS * 1000
  ) {
    return activityCache.snapshot;
  }

  if (!activityCache.promise) {
    activityCache.promise = (async () => {
      const snapshot = await buildActivitySnapshot();
      activityCache.snapshot = snapshot;
      activityCache.ts = Date.now();
      return snapshot;
    })().finally(() => {
      activityCache.promise = null;
    });
  }

  return await activityCache.promise;
}

async function handleApi(req, res, parsedUrl) {
  const pathname = parsedUrl.pathname;
  if (req.method === "GET" && pathname === "/api/services") {
    return sendJson(res, 200, { services: snapshotServices() });
  }

  const enableMatch = pathname.match(/^\/api\/services\/([a-z0-9-]+)\/enable$/);
  if (req.method === "POST" && enableMatch) {
    const id = enableMatch[1];
    const svc = serviceById.get(id);
    if (!svc) return sendJson(res, 404, { error: "service not found" });

    let body = {};
    try {
      body = await parseBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }

    const service = exposureCore.enable(id, body);
    metrics.enableTotal += 1;
    return sendJson(res, 200, { service });
  }

  const updateMatch = pathname.match(/^\/api\/services\/([a-z0-9-]+)\/update$/);
  if (req.method === "POST" && updateMatch) {
    let body = {};
    try {
      body = await parseBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
    const service = exposureCore.update(updateMatch[1], body);
    metrics.updateTotal += 1;
    return sendJson(res, 200, { service });
  }

  const disableMatch = pathname.match(/^\/api\/services\/([a-z0-9-]+)\/disable$/);
  if (req.method === "POST" && disableMatch) {
    const service = exposureCore.disable(disableMatch[1]);
    metrics.disableTotal += 1;
    return sendJson(res, 200, { service });
  }

  if (req.method === "POST" && pathname === "/api/admin/disable-all") {
    const result = exposureCore.disableAll();
    metrics.emergencyDisableTotal += result.disabled;
    return sendJson(res, 200, result);
  }

  if (req.method === "GET" && pathname === "/api/transmission-vpn") {
    try {
      const status = await getTransmissionVpnStatus();
      return sendJson(res, 200, status);
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/transmission-vpn") {
    let body = {};
    try {
      body = await parseBody(req);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }

    const mode =
      normalizeTransmissionVpnMode(body.mode) ||
      (typeof body.enabled === "boolean"
        ? body.enabled
          ? "vpn"
          : "direct"
        : null);
    if (!mode) {
      return sendJson(res, 400, { error: "mode must be direct or vpn" });
    }

    try {
      const status = await setTransmissionVpnMode(mode);
      return sendJson(res, 200, status);
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/audit") {
    const entries = loadAuditEntries(100);
    return sendJson(res, 200, { entries });
  }

  if (req.method === "GET" && pathname === "/api/secrets") {
    const force =
      parsedUrl.searchParams.get("force") === "1" ||
      parsedUrl.searchParams.get("refresh") === "1";
    try {
      const payload = await listManagedSecrets(force);
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/secrets") {
    try {
      const body = await parseBody(req);
      const namespace = assertSecretNamespace(body.namespace);
      const name = assertSecretName(body.name);
      const result = await upsertManagedSecret(namespace, name, body.stringData || {}, {
        type: body.type || "Opaque",
      });
      invalidateSecretInventoryCache();
      appendAuditEntry({ action: "secret-upsert", serviceId: namespace + "/" + name });
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  const secretMatch = pathname.match(/^\/api\/secrets\/([^/]+)\/([^/]+)$/);
  if (secretMatch && req.method === "GET") {
    try {
      const namespace = assertSecretNamespace(decodeURIComponent(secretMatch[1]));
      const name = assertSecretName(decodeURIComponent(secretMatch[2]));
      const secret = await getKubeSecret(namespace, name);
      if (!secret) return sendJson(res, 404, { error: "secret not found in cluster" });
      return sendJson(res, 200, {
        namespace,
        name,
        repoPath: secretFilePath(namespace, name),
        type: String(secret.type || "Opaque"),
        stringData: decodeSecretData(secret),
      });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (secretMatch && req.method === "PUT") {
    try {
      const body = await parseBody(req);
      const namespace = assertSecretNamespace(decodeURIComponent(secretMatch[1]));
      const name = assertSecretName(decodeURIComponent(secretMatch[2]));
      const result = await upsertManagedSecret(namespace, name, body.stringData || {}, {
        type: body.type || "Opaque",
      });
      invalidateSecretInventoryCache();
      appendAuditEntry({ action: "secret-upsert", serviceId: namespace + "/" + name });
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (secretMatch && req.method === "DELETE") {
    try {
      const namespace = assertSecretNamespace(decodeURIComponent(secretMatch[1]));
      const name = assertSecretName(decodeURIComponent(secretMatch[2]));
      const result = await deleteManagedSecret(namespace, name);
      invalidateSecretInventoryCache();
      appendAuditEntry({ action: "secret-delete", serviceId: namespace + "/" + name });
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/site-deployments") {
    try {
      const payload = await listSiteDeploymentsSnapshot();
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/site-deployments/run") {
    try {
      const payload = await runAllSiteDeploymentsNow();
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  const siteDeployRunMatch = pathname.match(/^\/api\/site-deployments\/([^/]+)\/run$/);
  if (siteDeployRunMatch && req.method === "POST") {
    try {
      const id = decodeURIComponent(siteDeployRunMatch[1]);
      const payload = await runSiteDeploymentNow(id);
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/image-updates") {
    const force =
      parsedUrl.searchParams.get("force") === "1" ||
      parsedUrl.searchParams.get("refresh") === "1";
    try {
      const payload = await restatedImages(await getImageUpdates(force));
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/helm-updates") {
    const force =
      parsedUrl.searchParams.get("force") === "1" ||
      parsedUrl.searchParams.get("refresh") === "1";
    try {
      const payload = await restatedCharts(await getHelmUpdates(force));
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/renovate") {
    const force =
      parsedUrl.searchParams.get("force") === "1" ||
      parsedUrl.searchParams.get("refresh") === "1";
    try {
      const payload = await getRenovateStatus(force);
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/renovate/run") {
    try {
      const payload = await runRenovateWorkflow();
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/activity") {
    const force =
      parsedUrl.searchParams.get("force") === "1" ||
      parsedUrl.searchParams.get("refresh") === "1";
    try {
      const payload = await getActivityFeed(force);
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/dns-usage") {
    const force = parsedUrl.searchParams.get("force") === "1";
    return sendJson(res, 200, await dnsUsage.get(force));
  }

  if (req.method === "GET" && pathname === "/api/travel") {
    const force =
      parsedUrl.searchParams.get("force") === "1" ||
      parsedUrl.searchParams.get("refresh") === "1";
    try {
      const payload = await getTravelSnapshot(force);
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/jobs") {
    try {
      const payload = await listManagedJobsSnapshot();
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  const managedJobMatch = pathname.match(/^\/api\/jobs\/([^/]+)$/);
  if (managedJobMatch && req.method === "PATCH") {
    try {
      const id = decodeURIComponent(managedJobMatch[1]);
      const body = await parseBody(req);
      const payload = await patchManagedJob(id, body);
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  const managedJobRunMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/run$/);
  if (managedJobRunMatch && req.method === "POST") {
    try {
      const id = decodeURIComponent(managedJobRunMatch[1]);
      const payload = await runManagedJobNow(id);
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  const managedJobLogsMatch = pathname.match(/^\/api\/jobs\/([^/]+)\/runs\/([^/]+)\/logs$/);
  if (managedJobLogsMatch && req.method === "GET") {
    try {
      const job = assertManagedJob(decodeURIComponent(managedJobLogsMatch[1]));
      const jobName = decodeURIComponent(managedJobLogsMatch[2]);
      if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(jobName)) {
        return sendJson(res, 400, { error: "invalid job name" });
      }
      const payload = await getJobLogTail(job.namespace, jobName, MANAGED_JOB_LOG_TAIL_LINES);
      return sendJson(res, 200, {
        namespace: job.namespace,
        jobName,
        podNames: payload.pods.map((pod) => pod && pod.metadata && pod.metadata.name).filter(Boolean),
        logs: payload.logs || "",
      });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (pathname === "/api/power-cost-ledger" && req.method === "POST") {
    try {
      const body = await parseBody(req);
      if (!powerLedger.authorized(body.token, process.env.POWER_LEDGER_SNAPSHOT_TOKEN)) {
        return sendJson(res, 403, { error: "Forbidden" });
      }
      const snapshot = powerLedger.validateSnapshot(body);
      const previous = await getPowerLedgerSnapshot();
      if (previous.recordedAt && Date.parse(previous.recordedAt) > Date.parse(snapshot.recordedAt)) {
        return sendJson(res, 409, { error: "Older snapshot rejected" });
      }
      await kubeUpsertConfigMap("default", POWER_LEDGER_CONFIGMAP, { "ledger.json": JSON.stringify(snapshot) }, { "app.kubernetes.io/managed-by": "power-cost-ledger" });
      powerLedgerCache = null;
      powerMonthCache = null;
      return sendJson(res, 200, { saved: true });
    } catch {
      return sendJson(res, 400, { error: "Monthly ledger snapshot could not be saved" });
    }
  }

  if (pathname.startsWith("/api/jellyfin/") && req.method === "GET") {
    if ([...parsedUrl.searchParams].length) return sendJson(res, 400, { error: "No query parameters supported" });
    if (pathname === "/api/jellyfin/now-playing/events") return streamPlayback(res);
    try {
      if (pathname === "/api/jellyfin/now-playing") return sendJson(res, 200, await jellyfin.snapshot());
      if (pathname.startsWith("/api/jellyfin/posters/")) {
        const image = await jellyfin.poster(pathname);
        if (image) return sendBody(res, 200, image, "image/jpeg");
      }
      return sendJson(res, 404, { error: "Not found" });
    } catch {
      return sendJson(res, 503, { error: "Jellyfin playback unavailable" });
    }
  }

  if (pathname === "/api/power-month-to-date" && req.method === "GET") {
    if ([...parsedUrl.searchParams].length) return sendJson(res, 400, { error: "No query parameters supported" });
    try {
      return sendJson(res, 200, await getPowerMonthToDate());
    } catch {
      return sendJson(res, 503, { state: "unavailable", costSgd: null, error: "Month-to-date cost unavailable" });
    }
  }

  if (pathname === "/api/power-cost-ledger" && req.method === "GET") {
    if ([...parsedUrl.searchParams].length) return sendJson(res, 400, { error: "No query parameters supported" });
    try {
      return sendJson(res, 200, await getPowerLedgerSnapshot());
    } catch {
      return sendJson(res, 503, { state: "unavailable", months: [], recordedAt: null, error: "Saved monthly totals unavailable" });
    }
  }

  if (req.method === "GET" && pathname === "/api/restarts") {
    if ([...parsedUrl.searchParams.keys()].length) return sendJson(res, 400, { error: "unsupported parameter" });
    return sendJson(res, 200, await restarts.snapshot());
  }

  if (req.method === "GET" && pathname === "/api/restarts/log") {
    const params = parsedUrl.searchParams;
    const names = ["namespace", "pod", "container"];
    if ([...params.keys()].some((key) => !names.includes(key)) || names.some((key) => params.getAll(key).length !== 1)) {
      return sendJson(res, 400, { error: "namespace, pod and container are required once each" });
    }
    try {
      return sendJson(res, 200, await restarts.log(Object.fromEntries(names.map((key) => [key, params.get(key)]))));
    } catch (err) {
      return sendJson(res, err instanceof RestartsError ? err.status : 502, { error: String(err.message).slice(0, 160) });
    }
  }

  if (req.method === "GET" && pathname === "/api/metrics") {
    let request;
    try {
      request = parseMetricsRequest(parsedUrl.searchParams);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
    return sendJson(res, 200, await getMetricsSnapshot(request.names, request.rangeHours));
  }

  if (req.method === "GET" && pathname === "/api/tuning") {
    try {
      const payload = await getResourceAdvisorUi();
      return sendJson(res, 200, payload);
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/tuning/latest.json") {
    try {
      const payload = await getResourceAdvisorArtifact(
        "/latest.json",
        "application/json",
      );
      return sendBody(
        res,
        200,
        payload.body,
        "application/json; charset=utf-8",
      );
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/tuning/latest.md") {
    try {
      const payload = await getResourceAdvisorArtifact(
        "/latest.md",
        "text/markdown, text/plain",
      );
      return sendBody(res, 200, payload.body, "text/markdown; charset=utf-8");
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === "GET" && pathname === "/api/tuning/metrics") {
    try {
      const payload = await getResourceAdvisorArtifact(
        "/metrics",
        "text/plain",
      );
      return sendBody(res, 200, payload.body, "text/plain; charset=utf-8");
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  return sendJson(res, 404, { error: "not found" });
}

function proxyRequest(req, res, target) {
  const host = getHost(req);
  const targetUrl = new URL(req.url || "/", target);
  const client = targetUrl.protocol === "https:" ? https : http;
  const headers = { ...req.headers };
  headers.host = targetUrl.host;
  headers["x-forwarded-host"] = host;
  headers["x-forwarded-proto"] = "https";

  const upstream = client.request(
    targetUrl,
    { method: req.method, headers },
    (upstreamRes) => {
      const responseHeaders = { ...upstreamRes.headers };
      delete responseHeaders["content-security-policy-report-only"];
      res.writeHead(upstreamRes.statusCode || 502, responseHeaders);
      upstreamRes.pipe(res);
    },
  );

  upstream.on("error", (err) => {
    sendText(res, 502, "upstream error: " + err.message);
  });

  req.pipe(upstream);
}

const CONTROL_PANEL_UI_TEMPLATE = path.join(APP_DIR, "index.html");
const CONTROL_PANEL_ASSETS = new Map([
  ["/assets/styles.css", {
    filePath: path.join(APP_DIR, "styles.css"),
    contentType: "text/css; charset=utf-8",
  }],
  ["/assets/looks.css", {
    filePath: path.join(APP_DIR, "looks.css"),
    contentType: "text/css; charset=utf-8",
  }],
  ["/assets/looks.js", {
    filePath: path.join(APP_DIR, "looks.js"),
    contentType: "application/javascript; charset=utf-8",
  }],
  ["/assets/update-policy.js", {
    filePath: path.join(APP_DIR, "update-policy.js"),
    contentType: "application/javascript; charset=utf-8",
  }],
  ["/assets/updates-view.js", {
    filePath: path.join(APP_DIR, "updates-view.js"),
    contentType: "application/javascript; charset=utf-8",
  }],
  ["/assets/pulse.js", {
    filePath: path.join(APP_DIR, "pulse.js"),
    contentType: "application/javascript; charset=utf-8",
  }],
  ["/assets/tuning.js", {
    filePath: path.join(APP_DIR, "tuning.js"),
    contentType: "application/javascript; charset=utf-8",
  }],
  ["/assets/fx.js", {
    filePath: path.join(APP_DIR, "fx.js"),
    contentType: "application/javascript; charset=utf-8",
  }],
  ["/assets/feed.js", {
    filePath: path.join(APP_DIR, "feed.js"),
    contentType: "application/javascript; charset=utf-8",
  }],
  ["/assets/exposure-client.js", {
    filePath: path.join(APP_DIR, "exposure-client.js"),
    contentType: "application/javascript; charset=utf-8",
  }],
  ["/assets/app.js", {
    filePath: path.join(APP_DIR, "app.js"),
    contentType: "application/javascript; charset=utf-8",
  }],
  ["/assets/panel-sans.woff2", {
    filePath: path.join(APP_DIR, "panel-sans.woff2"),
    contentType: "font/woff2",
    compressible: false,
  }],
  ["/apple-touch-icon.png", {
    filePath: path.join(APP_DIR, "apple-touch-icon.png"),
    contentType: "image/png",
    compressible: false,
  }],
  ["/apple-touch-icon-precomposed.png", {
    filePath: path.join(APP_DIR, "apple-touch-icon.png"),
    contentType: "image/png",
    compressible: false,
  }],
  ["/icon-512.png", {
    filePath: path.join(APP_DIR, "icon-512.png"),
    contentType: "image/png",
    compressible: false,
  }],
  ["/manifest.webmanifest", {
    filePath: path.join(APP_DIR, "manifest.webmanifest"),
    contentType: "application/manifest+json; charset=utf-8",
  }],
]);

const staticAssetCache = new Map();

function compressAssetBody(body) {
  return {
    gzip: zlib.gzipSync(body, { level: 9 }),
    brotli: zlib.brotliCompressSync(body, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length,
      },
    }),
  };
}

function loadStaticAsset(filePath, options = {}) {
  const compressible = options.compressible !== false;
  const stat = fs.statSync(filePath);
  const cached = staticAssetCache.get(filePath);
  if (
    cached &&
    cached.mtimeMs === stat.mtimeMs &&
    cached.size === stat.size &&
    cached.compressible === compressible
  ) {
    return cached;
  }
  const body = fs.readFileSync(filePath);
  const digest = crypto.createHash("sha256").update(body).digest("hex");
  const entry = {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    compressible,
    body,
    version: digest.slice(0, 12),
    etag: '"' + digest.slice(0, 32) + '"',
    inlineScriptHashes: compressible
      ? collectInlineScriptHashes(body.toString("utf8"))
      : [],
    ...(compressible ? compressAssetBody(body) : { gzip: null, brotli: null }),
  };
  staticAssetCache.set(filePath, entry);
  return entry;
}

function collectInlineScriptHashes(html) {
  const hashes = [];
  const scriptPattern = /<script(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptPattern.exec(html)) !== null) {
    if (!match[1]) continue;
    hashes.push(
      "'sha256-" +
        crypto.createHash("sha256").update(match[1], "utf8").digest("base64") +
        "'",
    );
  }
  return hashes;
}

function negotiateEncoding(req) {
  const accept = String(req.headers["accept-encoding"] || "");
  if (/\bbr\b/.test(accept)) return "br";
  if (/\bgzip\b/.test(accept)) return "gzip";
  return "identity";
}

function sendCachedAsset(req, res, entry, contentType, cacheControl) {
  const compressible = Boolean(entry.brotli && entry.gzip);
  const headers = {
    "cache-control": cacheControl,
    etag: entry.etag,
    ...(compressible ? { vary: "accept-encoding" } : {}),
    ...securityHeadersFor(contentType, entry.inlineScriptHashes),
  };
  if (req.headers["if-none-match"] === entry.etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  headers["content-type"] = contentType;
  let body = entry.body;
  if (compressible) {
    const encoding = negotiateEncoding(req);
    if (encoding === "br") {
      headers["content-encoding"] = "br";
      body = entry.brotli;
    } else if (encoding === "gzip") {
      headers["content-encoding"] = "gzip";
      body = entry.gzip;
    }
  }
  headers["content-length"] = body.length;
  res.writeHead(200, headers);
  if (req.method === "HEAD") return res.end();
  return res.end(body);
}

function sendControlPanelAsset(req, res, parsed, asset) {
  const entry = loadStaticAsset(asset.filePath, {
    compressible: asset.compressible,
  });
  const version = parsed.searchParams.get("v");
  const cacheControl =
    version && version === entry.version
      ? "public, max-age=31536000, immutable"
      : "no-cache";
  return sendCachedAsset(req, res, entry, asset.contentType, cacheControl);
}

function renderCombinedCockpitHtml(template) {
  return template
    .replace(/__SHARE_HOST_PREFIX__/g, escapeHtml(SHARE_HOST_PREFIX))
    .replace(/__PUBLIC_DOMAIN__/g, escapeHtml(PUBLIC_DOMAIN))
    .replace(/__DEFAULT_EXPIRY_HOURS__/g, escapeHtml(String(DEFAULT_EXPIRY_HOURS)))
    .replace(
      /__TRANSMISSION_VPN_WEBUI_URL__/g,
      escapeHtml(TRANSMISSION_VPN_WEBUI_URL),
    )
    .replace(
      /(?:\/assets\/(?:styles\.css|looks\.css|looks\.js|update-policy\.js|updates-view\.js|pulse\.js|tuning\.js|fx\.js|feed\.js|exposure-client\.js|app\.js|panel-sans\.woff2)|\/apple-touch-icon\.png|\/manifest\.webmanifest)/g,
      (match) => {
        const asset = CONTROL_PANEL_ASSETS.get(match);
        if (!asset) return match;
        return (
          match +
          "?v=" +
          loadStaticAsset(asset.filePath, {
            compressible: asset.compressible,
          }).version
        );
      },
    );
}

let cockpitHtmlCache = null;

function loadCockpitHtml() {
  const stat = fs.statSync(CONTROL_PANEL_UI_TEMPLATE);
  const assetVersions = Array.from(
    CONTROL_PANEL_ASSETS.values(),
    (asset) =>
      loadStaticAsset(asset.filePath, {
        compressible: asset.compressible,
      }).version,
  ).join(",");
  if (
    cockpitHtmlCache &&
    cockpitHtmlCache.mtimeMs === stat.mtimeMs &&
    cockpitHtmlCache.assetVersions === assetVersions
  ) {
    return cockpitHtmlCache;
  }
  const body = Buffer.from(
    renderCombinedCockpitHtml(
      fs.readFileSync(CONTROL_PANEL_UI_TEMPLATE, "utf8"),
    ),
    "utf8",
  );
  const digest = crypto.createHash("sha256").update(body).digest("hex");
  cockpitHtmlCache = {
    mtimeMs: stat.mtimeMs,
    assetVersions,
    body,
    etag: '"' + digest.slice(0, 32) + '"',
    inlineScriptHashes: collectInlineScriptHashes(body.toString("utf8")),
    ...compressAssetBody(body),
  };
  return cockpitHtmlCache;
}

const server = http.createServer(async (req, res) => {
  try {
    const host = getHost(req);
    const parsed = new URL(req.url || "/", "http://" + (host || "localhost"));
    const isControlPanelHost =
      host === CONTROL_PANEL_HOST ||
      host === "localhost" ||
      host === "127.0.0.1";
    const svc = serviceByHost.get(host);

    if (parsed.pathname === "/healthz") {
      return sendJson(res, 200, { ok: true, time: nowIso() });
    }

    if (parsed.pathname === "/metrics") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      return res.end(renderMetrics());
    }

    if (isControlPanelHost) {
      const asset = CONTROL_PANEL_ASSETS.get(parsed.pathname);
      if (asset) return sendControlPanelAsset(req, res, parsed, asset);
    }

    if (svc) {
      const exposure = exposureCore.get(svc.id);
      if (!exposure.enabled) {
        metrics.shareDeniedDisabledTotal += 1;
        return sendText(res, 403, "exposure is disabled or expired");
      }
      if (!checkShareRateLimit(req, svc.id)) {
        metrics.shareDeniedRateLimitedTotal += 1;
        return sendText(res, 429, "rate limited");
      }
      const authMode = exposure.authMode;
      if (authMode === "cloudflare-access") {
        const cfJwt = req.headers["cf-access-jwt-assertion"];
        if (!cfJwt) {
          metrics.shareDeniedAuthTotal += 1;
          return sendText(res, 403, "cloudflare access token required");
        }
        const denied = await checkAccessToken(svc, String(cfJwt));
        if (denied) {
          metrics.shareDeniedAuthTotal += 1;
          return sendText(res, denied.status, denied.message);
        }
      }
      metrics.shareAllowedTotal += 1;
      return proxyRequest(req, res, svc.target);
    }

    if (parsed.pathname.startsWith("/api/")) {
      if (!isControlPanelHost) {
        return sendJson(res, 403, {
          error: "api access is restricted to control panel host",
        });
      }
      return await handleApi(req, res, parsed);
    }

    if (isControlPanelHost && parsed.pathname === "/") {
      return sendCachedAsset(
        req,
        res,
        loadCockpitHtml(),
        "text/html; charset=utf-8",
        "no-cache",
      );
    }

    if (isControlPanelHost && parsed.pathname === "/status") {
      return sendJson(res, 200, {
        app: "exposure-control",
        mode: "control-panel",
        defaultExpiryHours: DEFAULT_EXPIRY_HOURS,
        services: snapshotServices(),
      });
    }
    return sendText(res, 404, "not found");
  } catch (err) {
    if (err instanceof ExposureError) return sendJson(res, err.status, { error: err.message });
    console.error("request handling error:", err);
    return sendJson(res, 500, { error: "internal error" });
  }
});

if (require.main === module) {
  startBackgroundTimers();
  server.listen(PORT, "0.0.0.0", () => {
    console.log("exposure-control backend listening on :" + server.address().port);
    console.log(accessVerifier
      ? "cloudflare access tokens verified against " + accessVerifier.certsUrl
      : "CF_ACCESS_TEAM_DOMAIN unset: cloudflare-access shares reject all requests");
    if (accessVerifier) {
      const warmKeys = async () => {
        const failure = await accessVerifier.warm();
        if (failure) console.warn("cloudflare access key refresh failed: " + failure);
      };
      warmKeys();
      setInterval(warmKeys, 30 * 60 * 1000).unref();
    }
    console.log(dnsUsage.configured
      ? "dns record usage read for zone " + DNS_USAGE_ZONE
      : "CLOUDFLARE_DNS_READ_TOKEN unset: overview shows no DNS record usage");
  });
}

module.exports = {
  conditionSummary,
  digestMatchesRemote,
  findLatestFromTags,
  findLatestHelmVersion,
  getRenovateStatus,
  helmReleaseVersions,
  lookupDue,
  parseComparableTag,
  parseHelmRepoIndex,
  pickPrimaryContainer,
  renderPlainSecretYaml,
  resolveLatestComparableTag,
  restateHelmRow,
  restateImageRow,
  retryLookups,
  withFirstSeen,
};
