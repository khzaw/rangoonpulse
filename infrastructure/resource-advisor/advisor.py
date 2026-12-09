#!/usr/bin/env python3

import base64
import datetime as dt
import json
import math
import os
import re
import ssl
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from restart_policy import RestartClassifier, evidence_unchanged


APP_TEMPLATE_RELEASE_FILE_MAP = {
    "adguard": "apps/adguard/primary/helmrelease.yaml",
    "adguard-secondary": "apps/adguard/secondary/helmrelease.yaml",
    "anki-server": "apps/anki-server/helmrelease.yaml",
    "audiobookshelf": "apps/audiobookshelf/helmrelease.yaml",
    "autobrr": "apps/autobrr/helmrelease.yaml",
    "bazarr": "apps/bazarr/helmrelease.yaml",
    "bentopdf": "apps/bentopdf/helmrelease.yaml",
    "shelfmark": "apps/shelfmark/helmrelease.yaml",
    "chartsdb": "apps/chartsdb/helmrelease.yaml",
    "comicarr": "apps/comicarr/helmrelease.yaml",
    "docs": "apps/docs/helmrelease.yaml",
    "exposure-control": "apps/exposure-control/helmrelease.yaml",
    "flaresolverr": "apps/flaresolverr/helmrelease.yaml",
    "dynacat": "apps/dynacat/helmrelease.yaml",
    "isponsorblock-tv": "apps/isponsorblock-tv/helmrelease.yaml",
    "interview-prep": "apps/interview-prep/helmrelease.yaml",
    "profilarr": "apps/profilarr/helmrelease.yaml",
    "tracerr": "apps/tracerr/helmrelease.yaml",
    "jackett": "apps/jackett/helmrelease.yaml",
    "jellyfin": "apps/jellyfin/helmrelease.yaml",
    "jellyseerr": "apps/seerr/helmrelease.yaml",
    "seerrng": "apps/seerrng/helmrelease.yaml",
    "nodecast-tv": "apps/nodecast-tv/helmrelease.yaml",
    "miniflux": "apps/miniflux/helmrelease.yaml",
    "obsidian-livesync": "apps/obsidian-livesync/helmrelease.yaml",
    "prowlarr": "apps/prowlarr/helmrelease.yaml",
    "radarr": "apps/radarr/helmrelease.yaml",
    "reactive-resume": "apps/reactive-resume/helmrelease.yaml",
    "romm": "apps/romm/helmrelease.yaml",
    "sabnzbd": "apps/sabnzbd/helmrelease.yaml",
    "sonarr": "apps/sonarr/helmrelease.yaml",
    "speedtest": "apps/speedtest/helmrelease.yaml",
    "bookorbit": "apps/bookorbit/helmrelease.yaml",
    "transmission": "apps/transmission/helmrelease.yaml",
    "tunarr": "apps/tunarr/helmrelease.yaml",
    "gatus": "apps/gatus/helmrelease.yaml",
    "vaultwarden": "apps/vaultwarden/helmrelease.yaml",
}

DEFAULT_APPLY_ALLOWLIST = tuple(APP_TEMPLATE_RELEASE_FILE_MAP.keys())
DEFAULT_DOWNSCALE_EXCLUDE = (
    "jellyfin",
    "romm",
    "immich",
    "immich-postgres",
    "machine-learning",
    "prometheus",
    "kube-prometheus-stack",
)
BURST_REQUEST_FLOOR_PROFILE = "burst_request_floor"
DEFAULT_SERVICE_TUNING_POLICIES = {
    # These services are bursty during manual search/request flows. Let the
    # advisor remove excess headroom after a later upsize, but never tune below
    # the known-good interactive floors captured in the manifests.
    "jellyseerr": {
        "profile": BURST_REQUEST_FLOOR_PROFILE,
        "min_request_cpu_m": 100.0,
        "min_request_memory_mi": 576.0,
        "min_downsize_cpu_m_total": 100.0,
        "min_downsize_memory_mi_total": 256.0,
    },
    "seerrng": {
        "profile": BURST_REQUEST_FLOOR_PROFILE,
        "min_request_cpu_m": 100.0,
        "min_request_memory_mi": 576.0,
        "min_downsize_cpu_m_total": 100.0,
        "min_downsize_memory_mi_total": 256.0,
    },
    "sonarr": {
        "profile": BURST_REQUEST_FLOOR_PROFILE,
        "min_request_cpu_m": 100.0,
        "min_request_memory_mi": 512.0,
        "min_downsize_cpu_m_total": 100.0,
        "min_downsize_memory_mi_total": 256.0,
    },
    "radarr": {
        "profile": BURST_REQUEST_FLOOR_PROFILE,
        "min_request_cpu_m": 100.0,
        "min_request_memory_mi": 320.0,
        "min_downsize_cpu_m_total": 100.0,
        "min_downsize_memory_mi_total": 256.0,
    },
    "prowlarr": {
        "profile": BURST_REQUEST_FLOOR_PROFILE,
        "min_request_cpu_m": 100.0,
        "min_request_memory_mi": 234.0,
        "min_downsize_cpu_m_total": 100.0,
        "min_downsize_memory_mi_total": 256.0,
    },
    "jackett": {
        "profile": BURST_REQUEST_FLOOR_PROFILE,
        "min_request_cpu_m": 75.0,
        "min_request_memory_mi": 222.0,
        "min_downsize_cpu_m_total": 100.0,
        "min_downsize_memory_mi_total": 256.0,
    },
    "flaresolverr": {
        "profile": BURST_REQUEST_FLOOR_PROFILE,
        "min_request_cpu_m": 84.0,
        "min_request_memory_mi": 800.0,
        "min_downsize_cpu_m_total": 100.0,
        "min_downsize_memory_mi_total": 256.0,
    },
    "sabnzbd": {
        "profile": BURST_REQUEST_FLOOR_PROFILE,
        "min_request_cpu_m": 84.0,
        "min_request_memory_mi": 480.0,
        "min_downsize_cpu_m_total": 100.0,
        "min_downsize_memory_mi_total": 256.0,
    },
}


def log(message: str) -> None:
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    print(f"[{now}] {message}", flush=True)


def env_list(name: str, default: str) -> list[str]:
    value = os.getenv(name, default)
    return [item.strip() for item in value.split(",") if item.strip()]


def env_float(name: str, default: float) -> float:
    value = os.getenv(name)
    if not value:
        return default
    try:
        return float(value)
    except ValueError:
        log(f"Invalid float for {name}: {value!r}; using default {default}")
        return default


def env_int(name: str, default: int) -> int:
    value = os.getenv(name)
    if not value:
        return default
    try:
        return int(value)
    except ValueError:
        log(f"Invalid int for {name}: {value!r}; using default {default}")
        return default


def env_bool(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None or value.strip() == "":
        return default
    normalized = value.strip().lower()
    if normalized in ("1", "true", "yes", "on"):
        return True
    if normalized in ("0", "false", "no", "off"):
        return False
    log(f"Invalid bool for {name}: {value!r}; using default {default}")
    return default


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(value, high))


def safe_int(value: object, default: int = 1) -> int:
    try:
        parsed = int(value)  # type: ignore[arg-type]
    except Exception:
        return default
    return parsed if parsed > 0 else default


def count_by(items: list[dict], key: str) -> dict[str, int]:
    counts: dict[str, int] = {}
    for item in items:
        value = str(item.get(key) or "unknown")
        counts[value] = counts.get(value, 0) + 1
    return counts


def append_note(notes: list[str], note: str) -> None:
    if note not in notes:
        notes.append(note)


def service_tuning_policy(release: str) -> dict:
    return DEFAULT_SERVICE_TUNING_POLICIES.get(release, {})


def policy_float(policy: dict, key: str, default: float) -> float:
    value = policy.get(key)
    if value is None:
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def apply_service_tuning_policy(
    release: str,
    notes: list[str],
    cur_req_cpu: float,
    cur_req_mem: float,
    cur_lim_cpu: float,
    cur_lim_mem: float,
    rec_req_cpu: float,
    rec_req_mem: float,
    rec_lim_cpu: float,
    rec_lim_mem: float,
) -> tuple[float, float, float, float]:
    policy = service_tuning_policy(release)
    if not policy:
        return rec_req_cpu, rec_req_mem, rec_lim_cpu, rec_lim_mem

    profile = str(policy.get("profile") or "")
    if profile != BURST_REQUEST_FLOOR_PROFILE:
        return rec_req_cpu, rec_req_mem, rec_lim_cpu, rec_lim_mem

    append_note(notes, "profile_burst_request_floor")
    request_floor_guard = False
    limit_guard = False

    min_req_cpu = max(0.0, policy_float(policy, "min_request_cpu_m", 0.0))
    min_req_mem = max(0.0, policy_float(policy, "min_request_memory_mi", 0.0))

    if rec_req_cpu < cur_req_cpu and rec_req_cpu < min_req_cpu:
        rec_req_cpu = min(cur_req_cpu, max(rec_req_cpu, min_req_cpu))
        request_floor_guard = True
    if rec_req_mem < cur_req_mem and rec_req_mem < min_req_mem:
        rec_req_mem = min(cur_req_mem, max(rec_req_mem, min_req_mem))
        request_floor_guard = True

    if rec_lim_cpu < cur_lim_cpu:
        rec_lim_cpu = cur_lim_cpu
        limit_guard = True
    if rec_lim_mem < cur_lim_mem:
        rec_lim_mem = cur_lim_mem
        limit_guard = True

    if request_floor_guard:
        append_note(notes, "request_floor_guard")
    if limit_guard:
        append_note(notes, "profile_limit_downsize_guard")

    return rec_req_cpu, rec_req_mem, rec_lim_cpu, rec_lim_mem


def parse_cpu_to_m(value: str | None) -> float:
    if not value:
        return 0.0
    value = str(value).strip().strip('"').strip("'")
    if value.endswith("m"):
        return float(value[:-1])
    return float(value) * 1000.0


def parse_mem_to_mi(value: str | None) -> float:
    if not value:
        return 0.0
    value = str(value).strip().strip('"').strip("'")

    unit_map = {
        "Ki": 1 / 1024,
        "Mi": 1,
        "Gi": 1024,
        "Ti": 1024 * 1024,
        "Pi": 1024 * 1024 * 1024,
        "K": 1000 / (1024 * 1024),
        "M": 1000 * 1000 / (1024 * 1024),
        "G": 1000 * 1000 * 1000 / (1024 * 1024),
        "T": 1000 * 1000 * 1000 * 1000 / (1024 * 1024),
    }

    for unit, factor in unit_map.items():
        if value.endswith(unit):
            return float(value[: -len(unit)]) * factor

    return float(value) / (1024 * 1024)


def fmt_cpu_m(value: float) -> str:
    return f"{max(0, int(round(value)))}m"


def fmt_mem_mi(value: float) -> str:
    return f"{max(0, int(round(value)))}Mi"


def pct_delta(old: float, new: float) -> float:
    if old <= 0:
        return 100.0 if new > 0 else 0.0
    return ((new - old) / old) * 100.0


def is_material_delta(
    delta_percent: float,
    delta_absolute: float,
    deadband_percent: float,
    deadband_absolute: float,
) -> bool:
    pct_threshold = max(0.0, deadband_percent)
    abs_threshold = max(0.0, deadband_absolute)
    return abs(delta_percent) >= pct_threshold or abs(delta_absolute) >= abs_threshold


def leading_spaces(line: str) -> int:
    return len(line) - len(line.lstrip(" "))


def block_end(lines: list[str], start_idx: int, indent: int) -> int:
    for i in range(start_idx + 1, len(lines)):
        stripped = lines[i].strip()
        if not stripped:
            continue
        if leading_spaces(lines[i]) <= indent:
            return i
    return len(lines)


def find_key_line(lines: list[str], start: int, end: int, indent: int, key: str) -> int | None:
    pattern = re.compile(rf"^ {{{indent}}}{re.escape(key)}:\s*$")
    for i in range(start, min(end, len(lines))):
        if pattern.match(lines[i]):
            return i
    return None


def resources_block(indent: int, req_cpu: str, req_mem: str, lim_cpu: str, lim_mem: str) -> list[str]:
    return [
        " " * indent + "resources:\n",
        " " * (indent + 2) + "requests:\n",
        " " * (indent + 4) + f'cpu: "{req_cpu}"\n',
        " " * (indent + 4) + f'memory: "{req_mem}"\n',
        " " * (indent + 2) + "limits:\n",
        " " * (indent + 4) + f'cpu: "{lim_cpu}"\n',
        " " * (indent + 4) + f'memory: "{lim_mem}"\n',
    ]


def patch_app_template_resources(
    content: str,
    container_name: str,
    req_cpu: str,
    req_mem: str,
    lim_cpu: str,
    lim_mem: str,
) -> tuple[str, bool, str]:
    lines = content.splitlines(keepends=True)

    idx_values = None
    values_indent = 0
    for i, line in enumerate(lines):
        if line.strip() == "values:":
            idx_values = i
            values_indent = leading_spaces(line)
            break

    if idx_values is None:
        return content, False, "values_not_found"

    values_end = block_end(lines, idx_values, values_indent)

    idx_controllers = find_key_line(lines, idx_values + 1, values_end, values_indent + 2, "controllers")
    if idx_controllers is None:
        return content, False, "controllers_not_found"

    controllers_end = block_end(lines, idx_controllers, values_indent + 2)

    idx_main = find_key_line(lines, idx_controllers + 1, controllers_end, values_indent + 4, "main")
    if idx_main is None:
        return content, False, "controllers_main_not_found"

    main_end = block_end(lines, idx_main, values_indent + 4)

    idx_containers = find_key_line(lines, idx_main + 1, main_end, values_indent + 6, "containers")
    if idx_containers is None:
        return content, False, "containers_not_found"

    containers_end = block_end(lines, idx_containers, values_indent + 6)

    idx_container = find_key_line(
        lines,
        idx_containers + 1,
        containers_end,
        values_indent + 8,
        container_name,
    )
    if idx_container is None:
        return content, False, f"container_{container_name}_not_found"

    container_indent = values_indent + 8
    container_end = block_end(lines, idx_container, container_indent)

    idx_resources = find_key_line(
        lines,
        idx_container + 1,
        container_end,
        container_indent + 2,
        "resources",
    )

    if idx_resources is None:
        new_block = resources_block(container_indent + 2, req_cpu, req_mem, lim_cpu, lim_mem)
        lines[container_end:container_end] = new_block
        return "".join(lines), True, "resources_inserted"

    resources_indent = container_indent + 2
    resource_value_indent = resources_indent + 4
    changed = False

    def set_scalar(start: int, end: int, key: str, value: str) -> bool:
        pattern = re.compile(rf"^ {{{resource_value_indent}}}{re.escape(key)}:\s*.*$")
        new_line = " " * resource_value_indent + f'{key}: "{value}"\n'
        for idx in range(start, end):
            if pattern.match(lines[idx]):
                if lines[idx] == new_line:
                    return False
                lines[idx] = new_line
                return True
        lines[end:end] = [new_line]
        return True

    def ensure_subblock(key: str, cpu: str, memory: str) -> bool:
        sub_changed = False
        resources_end = block_end(lines, idx_resources, resources_indent)
        idx_sub = find_key_line(lines, idx_resources + 1, resources_end, resources_indent + 2, key)

        if idx_sub is None:
            insert_at = resources_end
            if key == "requests":
                idx_limits = find_key_line(lines, idx_resources + 1, resources_end, resources_indent + 2, "limits")
                if idx_limits is not None:
                    insert_at = idx_limits
            lines[insert_at:insert_at] = [
                " " * (resources_indent + 2) + f"{key}:\n",
                " " * resource_value_indent + f'cpu: "{cpu}"\n',
                " " * resource_value_indent + f'memory: "{memory}"\n',
            ]
            return True

        sub_end = block_end(lines, idx_sub, resources_indent + 2)
        sub_changed = set_scalar(idx_sub + 1, sub_end, "cpu", cpu) or sub_changed
        sub_end = block_end(lines, idx_sub, resources_indent + 2)
        sub_changed = set_scalar(idx_sub + 1, sub_end, "memory", memory) or sub_changed
        return sub_changed

    changed = ensure_subblock("requests", req_cpu, req_mem) or changed
    changed = ensure_subblock("limits", lim_cpu, lim_mem) or changed

    if not changed:
        return content, False, "resources_unchanged"

    return "".join(lines), True, "resources_updated"


class KubeClient:
    def __init__(self, *, timeout: float = 30) -> None:
        self.timeout = timeout
        self.host = os.getenv("KUBERNETES_SERVICE_HOST", "kubernetes.default.svc")
        self.port = os.getenv("KUBERNETES_SERVICE_PORT", "443")
        self.base = f"https://{self.host}:{self.port}"

        token_path = Path("/var/run/secrets/kubernetes.io/serviceaccount/token")
        ca_path = Path("/var/run/secrets/kubernetes.io/serviceaccount/ca.crt")
        self.token = token_path.read_text().strip() if token_path.exists() else ""

        self.ssl_context = (
            ssl.create_default_context(cafile=str(ca_path))
            if ca_path.exists()
            else ssl.create_default_context()
        )

    def request_json(self, method: str, path: str, body: dict | None = None) -> tuple[int, dict]:
        url = f"{self.base}{path}"
        headers = {"Accept": "application/json"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"

        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode("utf-8")

        req = urllib.request.Request(url=url, method=method, headers=headers, data=data)
        try:
            with urllib.request.urlopen(req, context=self.ssl_context, timeout=self.timeout) as resp:
                raw = resp.read().decode("utf-8")
                return resp.getcode(), json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            try:
                return exc.code, json.loads(detail)
            except Exception:
                return exc.code, {"message": detail}

    def list_workloads(self, namespace: str, kind: str) -> list[dict]:
        status, payload = self.request_json("GET", f"/apis/apps/v1/namespaces/{namespace}/{kind}")
        if status != 200:
            log(f"Failed to list {kind} in {namespace}: {status} {payload}")
            return []
        return payload.get("items", [])

    def list_nodes(self) -> list[dict]:
        status, payload = self.request_json("GET", "/api/v1/nodes")
        if status != 200:
            log(f"Failed to list nodes: {status} {payload}")
            return []
        return payload.get("items", [])

    def list_pods(self, namespace: str | None = None) -> list[dict]:
        if namespace:
            path = f"/api/v1/namespaces/{namespace}/pods"
        else:
            path = "/api/v1/pods"

        status, payload = self.request_json("GET", path)
        if status != 200:
            ns = namespace or "*"
            log(f"Failed to list pods in {ns}: {status} {payload}")
            return []
        return payload.get("items", [])

    def get_configmap_data(self, namespace: str, name: str) -> dict[str, str]:
        status, payload = self.request_json("GET", f"/api/v1/namespaces/{namespace}/configmaps/{name}")
        if status != 200:
            return {}
        data = (payload or {}).get("data", {}) or {}
        return {str(key): str(value) for key, value in data.items()}

    def upsert_configmap(self, namespace: str, name: str, data: dict[str, str]) -> None:
        get_status, get_payload = self.request_json("GET", f"/api/v1/namespaces/{namespace}/configmaps/{name}")

        if get_status == 404:
            body = {
                "apiVersion": "v1",
                "kind": "ConfigMap",
                "metadata": {"name": name, "namespace": namespace},
                "data": data,
            }
            create_status, create_payload = self.request_json(
                "POST", f"/api/v1/namespaces/{namespace}/configmaps", body
            )
            if create_status not in (200, 201):
                log(f"Failed to create configmap {namespace}/{name}: {create_status} {create_payload}")
                return
            log(f"Created configmap {namespace}/{name}")
            return

        if get_status != 200:
            log(f"Failed to get configmap {namespace}/{name}: {get_status} {get_payload}")
            return

        metadata = get_payload.get("metadata", {})
        body = {
            "apiVersion": "v1",
            "kind": "ConfigMap",
            "metadata": {
                "name": name,
                "namespace": namespace,
                "resourceVersion": metadata.get("resourceVersion"),
            },
            "data": data,
        }
        put_status, put_payload = self.request_json(
            "PUT", f"/api/v1/namespaces/{namespace}/configmaps/{name}", body
        )
        if put_status != 200:
            log(f"Failed to update configmap {namespace}/{name}: {put_status} {put_payload}")
            return
        log(f"Updated configmap {namespace}/{name}")


class PromClient:
    def __init__(self, base_url: str) -> None:
        self.base = base_url.rstrip("/")

    def query_vector(self, query: str) -> list[dict] | None:
        encoded = urllib.parse.urlencode({"query": query})
        url = f"{self.base}/api/v1/query?{encoded}"
        try:
            with urllib.request.urlopen(url, timeout=45) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")
            log(f"Prometheus query failed ({exc.code}): {detail}")
            return None
        except Exception as exc:
            log(f"Prometheus query failed: {exc}")
            return None

        if payload.get("status") != "success":
            log(f"Prometheus returned non-success: {payload}")
            return None

        data = payload.get("data", {})
        if data.get("resultType") != "vector" or not isinstance(data.get("result"), list):
            return None
        return data["result"]

    def query_scalar(self, query: str) -> float | None:
        results = self.query_vector(query)
        if not results:
            return None

        values = []
        for item in results:
            value = item.get("value", [])
            if len(value) >= 2:
                try:
                    parsed = float(value[1])
                    if not math.isfinite(parsed):
                        return None
                    values.append(parsed)
                except (TypeError, ValueError):
                    return None

        if not values:
            return None
        return max(values)


def pod_regex_for_workload(workload: str, kind: str) -> str:
    escaped = re.escape(workload).replace("\\-", "-")
    if kind == "statefulsets":
        return f"{escaped}-[0-9]+"
    return f"{escaped}-.+"


def recommend(current: float, target: float, max_step_percent: float) -> float:
    if current <= 0:
        return target
    step = max_step_percent / 100.0
    low = current * (1.0 - step)
    high = current * (1.0 + step)
    return clamp(target, low, high)


def pod_effective_requests(pod: dict) -> tuple[float, float]:
    """Return the pod's effective CPU(m) and memory(Mi) requests.

    Include restartable init sidecars, pod-level requests, and pod overhead.
    """

    spec = pod.get("spec", {}) or {}

    def sum_requests(containers: list[dict] | None) -> tuple[float, float]:
        cpu_m = 0.0
        mem_mi = 0.0
        for c in containers or []:
            resources = c.get("resources") or {}
            req = {**(resources.get("limits") or {}), **(resources.get("requests") or {})}
            cpu_m += parse_cpu_to_m(req.get("cpu"))
            mem_mi += parse_mem_to_mi(req.get("memory"))
        return cpu_m, mem_mi

    cont_cpu_m, cont_mem_mi = sum_requests(spec.get("containers"))
    side_cpu = side_mem = init_cpu_m = init_mem_mi = 0.0
    for container in spec.get("initContainers") or []:
        resources = container.get("resources") or {}
        req = {**(resources.get("limits") or {}), **(resources.get("requests") or {})}
        cpu = parse_cpu_to_m(req.get("cpu"))
        memory = parse_mem_to_mi(req.get("memory"))
        if container.get("restartPolicy") == "Always":
            side_cpu += cpu
            side_mem += memory
            init_cpu_m = max(init_cpu_m, side_cpu)
            init_mem_mi = max(init_mem_mi, side_mem)
        else:
            init_cpu_m = max(init_cpu_m, side_cpu + cpu)
            init_mem_mi = max(init_mem_mi, side_mem + memory)
    pod_requests = (spec.get("resources") or {}).get("requests") or {}
    overhead = spec.get("overhead", {}) or {}
    return (
        max(cont_cpu_m + side_cpu, init_cpu_m, parse_cpu_to_m(pod_requests.get("cpu"))) + parse_cpu_to_m(overhead.get("cpu")),
        max(cont_mem_mi + side_mem, init_mem_mi, parse_mem_to_mi(pod_requests.get("memory"))) + parse_mem_to_mi(overhead.get("memory")),
    )


def active_pod(pod: dict) -> bool:
    return str((pod.get("status") or {}).get("phase") or "").lower() not in ("succeeded", "failed")


def pod_target_node(pod: dict, node_alloc: dict) -> str:
    spec = pod.get("spec") or {}
    node = spec.get("nodeName") or (spec.get("nodeSelector") or {}).get("kubernetes.io/hostname")
    return str(node) if node in node_alloc else ""


def cpu_headroom_snapshot(
    node_alloc: dict[str, dict[str, float]],
    pods: list[dict],
    cpu_overrides: dict[tuple[str, str, str], float],
    min_free_cpu_m: float,
    job_cpu_m: float,
) -> dict:
    """Budget all proposed CPU increases without spending unmerged downsizes.

    Reserve one replacement pod plus a job on each node, with an absolute floor.
    Init-dominated pods are conservatively charged the full container increase.
    """
    rows = {
        name: {"current_cpu_m": 0.0, "cpu_after_upsizes_m": 0.0, "largest_replacement_cpu_m": 0.0}
        for name in node_alloc
    }
    unknown_placement = False
    for pod in pods:
        if not active_pod(pod):
            continue
        current_cpu, _ = pod_effective_requests(pod)
        node = pod_target_node(pod, node_alloc)
        if not node:
            unknown_placement = unknown_placement or current_cpu > 0.0
            continue
        meta = pod.get("metadata") or {}
        namespace = str(meta.get("namespace") or "default")
        release = (meta.get("labels") or {}).get("app.kubernetes.io/instance", "")
        growth = 0.0
        for container in (pod.get("spec") or {}).get("containers") or []:
            current = parse_cpu_to_m(((container.get("resources") or {}).get("requests") or {}).get("cpu"))
            desired = cpu_overrides.get((namespace, release, container.get("name", "")), current)
            growth += max(0.0, desired - current)
        row = rows[node]
        row["current_cpu_m"] += current_cpu
        row["cpu_after_upsizes_m"] += current_cpu + growth
        row["largest_replacement_cpu_m"] = max(row["largest_replacement_cpu_m"], current_cpu + growth)

    return summarize_cpu_headroom(node_alloc, rows, min_free_cpu_m, job_cpu_m, unknown_placement)


def summarize_cpu_headroom(node_alloc, rows, min_free_cpu_m, job_cpu_m, unknown_placement=False):
    rows = {name: dict(row) for name, row in rows.items()}
    for name, row in rows.items():
        row["required_cpu_headroom_m"] = max(min_free_cpu_m, row["largest_replacement_cpu_m"] + job_cpu_m)
        row["free_cpu_after_upsizes_m"] = node_alloc[name]["cpu_m"] - row["cpu_after_upsizes_m"]
        row["shortfall_cpu_m"] = max(0.0, row["required_cpu_headroom_m"] - row["free_cpu_after_upsizes_m"])
        rows[name] = {key: round(value, 1) for key, value in row.items()}
    return {
        "min_free_cpu_m_per_node": min_free_cpu_m,
        "job_cpu_reserve_m_per_node": job_cpu_m,
        "unknown_placement": unknown_placement,
        "fit_ok": bool(rows) and not unknown_placement and all(row["shortfall_cpu_m"] <= 0.01 for row in rows.values()),
        "nodes": rows,
    }


def pod_has_container_name(pod: dict, container_name: str) -> bool:
    spec = pod.get("spec", {}) or {}
    for c in spec.get("containers", []) or []:
        if c.get("name") == container_name:
            return True
    return False


def build_pod_placement_index(pods: list[dict]) -> dict[tuple[str, str], dict[str, int]]:
    """Return (release, container) -> {nodeName: pod_count} for scheduled pods."""

    index: dict[tuple[str, str], dict[str, int]] = {}
    for pod in pods:
        if not active_pod(pod):
            continue
        spec = pod.get("spec", {}) or {}
        node = spec.get("nodeName")
        if not node:
            continue

        meta = pod.get("metadata", {}) or {}
        labels = meta.get("labels", {}) or {}
        release = labels.get("app.kubernetes.io/instance") or ""
        if not release:
            continue

        for c in spec.get("containers", []) or []:
            name = c.get("name") or ""
            if not name:
                continue
            key = (release, name)
            index.setdefault(key, {})
            index[key][node] = index[key].get(node, 0) + 1
    return index


def build_node_request_footprint(pods: list[dict]) -> tuple[dict[str, dict[str, float]], float, float]:
    """Return per-node request totals and cluster totals (CPU m, Memory Mi)."""

    per_node: dict[str, dict[str, float]] = {}
    total_cpu_m = 0.0
    total_mem_mi = 0.0

    for pod in pods:
        spec = pod.get("spec", {}) or {}
        node = spec.get("nodeName")
        if not node:
            continue

        status = pod.get("status", {}) or {}
        phase = (status.get("phase") or "").lower()
        if phase in ("succeeded", "failed"):
            continue

        cpu_m, mem_mi = pod_effective_requests(pod)
        per_node.setdefault(node, {"cpu_m": 0.0, "mem_mi": 0.0})
        per_node[node]["cpu_m"] += cpu_m
        per_node[node]["mem_mi"] += mem_mi
        total_cpu_m += cpu_m
        total_mem_mi += mem_mi

    return per_node, total_cpu_m, total_mem_mi


def write_outputs(report: dict, markdown: str, extras: dict[str, str] | None = None) -> None:
    output_dir = Path(os.getenv("OUTPUT_DIR", "/tmp/resource-advisor"))
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "latest.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    (output_dir / "latest.md").write_text(markdown)
    for filename, content in (extras or {}).items():
        (output_dir / filename).write_text(content)
    log(f"Wrote local outputs to {output_dir}")


def github_request(method: str, url: str, token: str, payload: dict | None = None) -> tuple[int, dict]:
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")

    req = urllib.request.Request(
        url=url,
        method=method,
        data=data,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "X-GitHub-Api-Version": "2022-11-28",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw = resp.read().decode("utf-8")
            return resp.getcode(), json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        try:
            return exc.code, json.loads(detail)
        except Exception:
            return exc.code, {"message": detail}


def ensure_branch(repository: str, base_branch: str, branch: str, token: str) -> bool:
    base_ref_url = (
        f"https://api.github.com/repos/{repository}/git/ref/heads/{urllib.parse.quote(base_branch, safe='')}"
    )
    status, payload = github_request("GET", base_ref_url, token)
    if status != 200:
        log(f"Failed to fetch base branch ref {base_branch}: {status} {payload}")
        return False

    base_sha = payload.get("object", {}).get("sha")
    if not base_sha:
        log(f"Missing SHA for base branch {base_branch}")
        return False

    branch_ref_url = (
        f"https://api.github.com/repos/{repository}/git/ref/heads/{urllib.parse.quote(branch, safe='')}"
    )
    status, payload = github_request("GET", branch_ref_url, token)
    if status == 200:
        current_sha = payload.get("object", {}).get("sha")
        if current_sha == base_sha:
            return True

        # Force-reset the working branch to the latest base so every run starts from current master.
        update_url = (
            f"https://api.github.com/repos/{repository}/git/refs/heads/{urllib.parse.quote(branch, safe='')}"
        )
        update_payload = {"sha": base_sha, "force": True}
        update_status, update_resp = github_request("PATCH", update_url, token, update_payload)
        if update_status not in (200, 201):
            log(
                f"Failed to reset branch {branch} to {base_branch}: "
                f"{update_status} {update_resp}"
            )
            return False
        log(f"Reset branch {branch} to latest {base_branch} ({base_sha[:12]})")
        return True
    if status != 404:
        log(f"Failed to check head branch {branch}: {status} {payload}")
        return False

    create_url = f"https://api.github.com/repos/{repository}/git/refs"
    create_payload = {
        "ref": f"refs/heads/{branch}",
        "sha": base_sha,
    }
    create_status, create_resp = github_request("POST", create_url, token, create_payload)
    if create_status not in (200, 201):
        log(f"Failed to create branch {branch}: {create_status} {create_resp}")
        return False

    log(f"Created branch {branch} from {base_branch}")
    return True


def read_repo_file(repository: str, branch: str, path: str, token: str) -> tuple[int, str | None, str | None]:
    file_ref = urllib.parse.quote(branch, safe="")
    url = f"https://api.github.com/repos/{repository}/contents/{path}?ref={file_ref}"
    status, payload = github_request("GET", url, token)

    if status == 404:
        return 404, None, None
    if status != 200:
        log(f"Failed to read {path} on branch {branch}: {status} {payload}")
        return status, None, None

    encoded = (payload.get("content") or "").replace("\n", "")
    content = ""
    if encoded:
        try:
            content = base64.b64decode(encoded).decode("utf-8")
        except Exception:
            content = ""
    return 200, payload.get("sha"), content


def update_repo_file(
    repository: str,
    branch: str,
    path: str,
    content: str,
    token: str,
    commit_message: str,
    author_name: str = "",
    author_email: str = "",
) -> bool:
    status, sha, existing = read_repo_file(repository, branch, path, token)
    if status not in (200, 404):
        return False

    if existing == content:
        return False

    put_url = f"https://api.github.com/repos/{repository}/contents/{path}"
    put_payload = {
        "message": commit_message,
        "content": base64.b64encode(content.encode("utf-8")).decode("utf-8"),
        "branch": branch,
    }
    if sha:
        put_payload["sha"] = sha
    if author_name and author_email:
        identity = {
            "name": author_name,
            "email": author_email,
        }
        put_payload["author"] = identity
        put_payload["committer"] = identity

    put_status, put_resp = github_request("PUT", put_url, token, put_payload)
    if put_status not in (200, 201):
        log(f"Failed to update {path}: {put_status} {put_resp}")
        return False

    log(f"Updated {path} on {branch}")
    return True


def sync_pull_request_assignees(repository: str, token: str, number: int, assignees: list[str]) -> bool:
    issue_url = f"https://api.github.com/repos/{repository}/issues/{number}"
    status, response = github_request("PATCH", issue_url, token, {"assignees": assignees})
    if status not in (200, 201):
        log(f"Failed to sync assignees for PR #{number}: {status} {response}")
        return False
    return True


def ensure_pull_request(
    repository: str,
    token: str,
    head_branch: str,
    base_branch: str,
    title: str,
    body: str,
) -> dict:
    requested_assignees = env_list("GITHUB_PR_ASSIGNEES", "khzaw")
    owner, _ = repository.split("/", 1)
    pulls_url = f"https://api.github.com/repos/{repository}/pulls"
    head_query = urllib.parse.quote(f"{owner}:{head_branch}", safe="")
    base_query = urllib.parse.quote(base_branch, safe="")
    existing_url = f"{pulls_url}?state=open&head={head_query}&base={base_query}"

    existing_status, existing = github_request("GET", existing_url, token)
    if existing_status == 200 and isinstance(existing, list) and existing:
        pr = existing[0]
        number = pr.get("number")
        update_url = f"https://api.github.com/repos/{repository}/pulls/{number}"
        update_payload = {"title": title, "body": body}
        update_status, update_resp = github_request("PATCH", update_url, token, update_payload)
        if update_status in (200, 201):
            if requested_assignees:
                sync_pull_request_assignees(repository, token, int(number), requested_assignees)
            log(f"Updated existing PR for branch {head_branch}: {pr.get('html_url')}")
            return {"status": "updated", "number": number, "url": pr.get("html_url")}
        else:
            log(
                "Failed to update existing PR metadata for branch "
                f"{head_branch}: {update_status} {update_resp}"
            )
            return {"status": "update_failed", "number": number, "url": pr.get("html_url"), "error": update_resp}
    if existing_status != 200:
        log(f"Failed checking existing PRs: {existing_status} {existing}")
        return {"status": "lookup_failed", "error": existing}

    payload = {
        "title": title,
        "head": head_branch,
        "base": base_branch,
        "body": body,
    }
    create_status, created = github_request("POST", pulls_url, token, payload)
    if create_status not in (200, 201):
        log(f"Failed to create PR: {create_status} {created}")
        return {"status": "create_failed", "error": created}

    number = created.get("number")
    if requested_assignees and number is not None:
        sync_pull_request_assignees(repository, token, int(number), requested_assignees)

    log(f"Created PR: {created.get('html_url')}")
    return {"status": "created", "number": number, "url": created.get("html_url")}


def estimate_coverage_days(prom: PromClient) -> float:
    seconds = prom.query_scalar("time() - (max(prometheus_tsdb_lowest_timestamp) / 1000)")
    if seconds is None:
        seconds = prom.query_scalar('time() - max(process_start_time_seconds{job=~".*prometheus.*"})')
    if seconds is None:
        return 0.0
    return round(max(0.0, seconds) / 86400.0, 2)


def build_report() -> tuple[dict, str]:
    mode = os.getenv("MODE", "report").strip().lower() or "report"
    namespaces = env_list("TARGET_NAMESPACES", "default,monitoring")
    downscale_exclude = set(
        env_list(
            "DOWNSCALE_EXCLUDE",
            ",".join(DEFAULT_DOWNSCALE_EXCLUDE),
        )
    )

    max_step_percent = env_float("MAX_STEP_PERCENT", 25.0)
    request_buffer_percent = env_float("REQUEST_BUFFER_PERCENT", 30.0)
    limit_buffer_percent = env_float("LIMIT_BUFFER_PERCENT", 60.0)
    min_cpu_m = env_float("MIN_CPU_M", 25.0)
    min_mem_mi = env_float("MIN_MEM_MI", 64.0)
    deadband_percent = max(0.0, env_float("DEADBAND_PERCENT", 10.0))
    deadband_cpu_m = max(0.0, env_float("DEADBAND_CPU_M", 25.0))
    deadband_mem_mi = max(0.0, env_float("DEADBAND_MEM_MI", 64.0))
    cpu_throttle_ratio_upsize_threshold = max(0.0, env_float("CPU_THROTTLE_RATIO_UPSIZE_THRESHOLD", 0.20))
    cpu_throttle_min_periods = max(0.0, env_float("CPU_THROTTLE_MIN_PERIODS", 100.0))

    metrics_window = os.getenv("METRICS_WINDOW", "14d").strip()
    metrics_resolution = os.getenv("METRICS_RESOLUTION", "1h").strip()
    cpu_throttle_window = os.getenv("CPU_THROTTLE_WINDOW", "1d").strip() or metrics_window

    prom = PromClient(
        os.getenv("PROMETHEUS_URL", "http://kube-prometheus-stack-prometheus.monitoring.svc.cluster.local:9090")
    )
    kube = KubeClient()

    coverage_days = estimate_coverage_days(prom)

    nodes = kube.list_nodes()
    restart_classifier = RestartClassifier(prom, nodes, kube.list_pods(), metrics_window)

    alloc_cpu_m = 0.0
    alloc_mem_mi = 0.0
    for node in nodes:
        alloc = node.get("status", {}).get("allocatable", {})
        alloc_cpu_m += parse_cpu_to_m(alloc.get("cpu"))
        alloc_mem_mi += parse_mem_to_mi(alloc.get("memory"))

    recommendations: list[dict] = []
    containers_analyzed = 0
    containers_with_data = 0
    skipped_no_metrics = 0

    total_current_req_cpu_m = 0.0
    total_current_req_mem_mi = 0.0
    total_recommended_req_cpu_m = 0.0
    total_recommended_req_mem_mi = 0.0

    for namespace in namespaces:
        for kind in ("deployments", "statefulsets"):
            workloads = kube.list_workloads(namespace, kind)
            for workload in workloads:
                meta = workload.get("metadata", {})
                spec = workload.get("spec", {}).get("template", {}).get("spec", {})
                replicas = safe_int((workload.get("spec", {}) or {}).get("replicas"), 1)
                labels = meta.get("labels", {})
                workload_name = meta.get("name", "unknown")
                release = labels.get("app.kubernetes.io/instance", workload_name)
                pod_regex = pod_regex_for_workload(workload_name, kind)

                for container in spec.get("containers", []):
                    containers_analyzed += 1
                    container_name = container.get("name", "main")
                    resources = container.get("resources", {})
                    req = resources.get("requests", {})
                    lim = resources.get("limits", {})

                    cur_req_cpu = parse_cpu_to_m(req.get("cpu"))
                    cur_req_mem = parse_mem_to_mi(req.get("memory"))
                    cur_lim_cpu = parse_cpu_to_m(lim.get("cpu"))
                    cur_lim_mem = parse_mem_to_mi(lim.get("memory"))

                    # Budget and headroom checks should reflect real cluster footprint, not per-pod template values.
                    total_current_req_cpu_m += cur_req_cpu * replicas
                    total_current_req_mem_mi += cur_req_mem * replicas

                    cpu_query = (
                        f'quantile_over_time(0.95, rate(container_cpu_usage_seconds_total{{namespace="{namespace}",'
                        f'pod=~"{pod_regex}",container="{container_name}",image!=""}}[5m])[{metrics_window}:{metrics_resolution}])'
                    )
                    mem_query = (
                        f'quantile_over_time(0.95, container_memory_working_set_bytes{{namespace="{namespace}",'
                        f'pod=~"{pod_regex}",container="{container_name}",image!=""}}[{metrics_window}:{metrics_resolution}])'
                    )
                    restart_query = (
                        f'sum(increase(kube_pod_container_status_restarts_total{{namespace="{namespace}",'
                        f'pod=~"{pod_regex}",container="{container_name}"}}[{metrics_window}]))'
                    )
                    throttled_periods_query = (
                        f'sum(increase(container_cpu_cfs_throttled_periods_total{{namespace="{namespace}",'
                        f'pod=~"{pod_regex}",container="{container_name}"}}[{cpu_throttle_window}]))'
                    )
                    cpu_periods_query = (
                        f'sum(increase(container_cpu_cfs_periods_total{{namespace="{namespace}",'
                        f'pod=~"{pod_regex}",container="{container_name}"}}[{cpu_throttle_window}]))'
                    )

                    cpu_p95_cores = prom.query_scalar(cpu_query)
                    mem_p95_bytes = prom.query_scalar(mem_query)
                    restart_lookback = prom.query_scalar(restart_query)
                    restart_assessment = restart_classifier.assess(
                        namespace, workload_name, kind, container_name, pod_regex, restart_lookback,
                    )
                    restart_notes = {
                        "guarded": ["restart_guard"],
                        "unavailable": ["restart_metrics_unavailable"],
                        "node_reboot": ["node_reboot_restarts_excluded"],
                    }.get(restart_assessment["status"], [])
                    reported_restarts = round(restart_lookback, 2) if restart_lookback is not None else None
                    cpu_throttled_periods = prom.query_scalar(throttled_periods_query) or 0.0
                    cpu_periods = prom.query_scalar(cpu_periods_query) or 0.0
                    cpu_throttle_ratio = cpu_throttled_periods / cpu_periods if cpu_periods > 0.0 else 0.0

                    if cpu_p95_cores is None and mem_p95_bytes is None:
                        skipped_no_metrics += 1
                        total_recommended_req_cpu_m += cur_req_cpu * replicas
                        total_recommended_req_mem_mi += cur_req_mem * replicas
                        # A new workload may have live samples but none on the
                        # hourly p95 grid yet. Keep its inventory row visible
                        # without treating missing usage as zero or tuning it.
                        current_resources = {
                            "requests": {"cpu": fmt_cpu_m(cur_req_cpu), "memory": fmt_mem_mi(cur_req_mem)},
                            "limits": {"cpu": fmt_cpu_m(cur_lim_cpu), "memory": fmt_mem_mi(cur_lim_mem)},
                        }
                        recommendations.append(
                            {
                                "namespace": namespace,
                                "kind": kind[:-1],
                                "workload": workload_name,
                                "release": release,
                                "replicas": replicas,
                                "container": container_name,
                                "restarts_window": reported_restarts,
                                "restart_assessment": restart_assessment,
                                "cpu_p95_m": None,
                                "mem_p95_mi": None,
                                "cpu_throttle_ratio": round(cpu_throttle_ratio, 3),
                                "cpu_throttled_periods": round(cpu_throttled_periods, 1),
                                "current": current_resources,
                                "recommended": {key: dict(value) for key, value in current_resources.items()},
                                "delta_percent": {
                                    "requests_cpu": 0.0,
                                    "requests_memory": 0.0,
                                    "limits_cpu": 0.0,
                                    "limits_memory": 0.0,
                                },
                                "action": "no-change",
                                "notes": ["awaiting_metrics", *restart_notes],
                            }
                        )
                        continue

                    containers_with_data += 1

                    cpu_p95_m = (cpu_p95_cores or 0.0) * 1000.0
                    mem_p95_mi = (mem_p95_bytes or 0.0) / (1024.0 * 1024.0)

                    target_req_cpu = max(min_cpu_m, cpu_p95_m * (1.0 + request_buffer_percent / 100.0))
                    target_req_mem = max(min_mem_mi, mem_p95_mi * (1.0 + request_buffer_percent / 100.0))
                    target_lim_cpu = max(target_req_cpu * 2.0, cpu_p95_m * (1.0 + limit_buffer_percent / 100.0))
                    target_lim_mem = max(target_req_mem * 1.5, mem_p95_mi * (1.0 + limit_buffer_percent / 100.0))

                    notes: list[str] = list(restart_notes)
                    cpu_throttle_guard = (
                        cur_lim_cpu > 0.0
                        and cpu_throttle_ratio >= cpu_throttle_ratio_upsize_threshold
                        and cpu_throttled_periods >= cpu_throttle_min_periods
                    )
                    if cpu_throttle_guard:
                        throttle_step = 1.0 + (max_step_percent / 100.0)
                        target_lim_cpu = max(target_lim_cpu, cur_lim_cpu * throttle_step)
                        if cur_req_cpu > 0.0:
                            target_req_cpu = max(target_req_cpu, min(cur_lim_cpu, cur_req_cpu * throttle_step))
                        notes.append("cpu_throttle_guard")

                    rec_req_cpu = recommend(cur_req_cpu, target_req_cpu, max_step_percent)
                    rec_req_mem = recommend(cur_req_mem, target_req_mem, max_step_percent)
                    rec_lim_cpu = recommend(cur_lim_cpu, target_lim_cpu, max_step_percent)
                    rec_lim_mem = recommend(cur_lim_mem, target_lim_mem, max_step_percent)

                    if restart_assessment["status"] in ("guarded", "unavailable"):
                        if rec_req_mem < cur_req_mem:
                            rec_req_mem = cur_req_mem
                        if rec_lim_mem < cur_lim_mem:
                            rec_lim_mem = cur_lim_mem

                    rec_req_cpu, rec_req_mem, rec_lim_cpu, rec_lim_mem = apply_service_tuning_policy(
                        release,
                        notes,
                        cur_req_cpu,
                        cur_req_mem,
                        cur_lim_cpu,
                        cur_lim_mem,
                        rec_req_cpu,
                        rec_req_mem,
                        rec_lim_cpu,
                        rec_lim_mem,
                    )

                    if release in downscale_exclude:
                        if rec_req_cpu < cur_req_cpu:
                            rec_req_cpu = cur_req_cpu
                        if rec_req_mem < cur_req_mem:
                            rec_req_mem = cur_req_mem
                        if rec_lim_cpu < cur_lim_cpu:
                            rec_lim_cpu = cur_lim_cpu
                        if rec_lim_mem < cur_lim_mem:
                            rec_lim_mem = cur_lim_mem
                        notes.append("downscale_excluded")

                    req_cpu_delta = pct_delta(cur_req_cpu, rec_req_cpu)
                    req_mem_delta = pct_delta(cur_req_mem, rec_req_mem)
                    lim_cpu_delta = pct_delta(cur_lim_cpu, rec_lim_cpu)
                    lim_mem_delta = pct_delta(cur_lim_mem, rec_lim_mem)

                    req_cpu_abs_delta = abs(rec_req_cpu - cur_req_cpu)
                    req_mem_abs_delta = abs(rec_req_mem - cur_req_mem)
                    lim_cpu_abs_delta = abs(rec_lim_cpu - cur_lim_cpu)
                    lim_mem_abs_delta = abs(rec_lim_mem - cur_lim_mem)

                    significant_change = any(
                        (
                            is_material_delta(
                                req_cpu_delta,
                                req_cpu_abs_delta,
                                deadband_percent,
                                deadband_cpu_m,
                            ),
                            is_material_delta(
                                req_mem_delta,
                                req_mem_abs_delta,
                                deadband_percent,
                                deadband_mem_mi,
                            ),
                            is_material_delta(
                                lim_cpu_delta,
                                lim_cpu_abs_delta,
                                deadband_percent,
                                deadband_cpu_m,
                            ),
                            is_material_delta(
                                lim_mem_delta,
                                lim_mem_abs_delta,
                                deadband_percent,
                                deadband_mem_mi,
                            ),
                        )
                    )
                    if not significant_change:
                        # No actionable delta still belongs in the inventory.
                        # Pin the proposal and totals to the current resources.
                        rec_req_cpu, rec_req_mem = cur_req_cpu, cur_req_mem
                        rec_lim_cpu, rec_lim_mem = cur_lim_cpu, cur_lim_mem
                        req_cpu_delta = req_mem_delta = lim_cpu_delta = lim_mem_delta = 0.0
                        req_cpu_abs_delta = req_mem_abs_delta = lim_cpu_abs_delta = lim_mem_abs_delta = 0.0
                        notes.append("within_deadband")

                    total_recommended_req_cpu_m += rec_req_cpu * replicas
                    total_recommended_req_mem_mi += rec_req_mem * replicas

                    up_signal = (
                        (rec_req_cpu > cur_req_cpu)
                        and is_material_delta(
                            req_cpu_delta,
                            req_cpu_abs_delta,
                            deadband_percent,
                            deadband_cpu_m,
                        )
                    ) or (
                        (rec_req_mem > cur_req_mem)
                        and is_material_delta(
                            req_mem_delta,
                            req_mem_abs_delta,
                            deadband_percent,
                            deadband_mem_mi,
                        )
                    )
                    down_signal = (
                        (rec_req_cpu < cur_req_cpu)
                        and is_material_delta(
                            req_cpu_delta,
                            req_cpu_abs_delta,
                            deadband_percent,
                            deadband_cpu_m,
                        )
                    ) or (
                        (rec_req_mem < cur_req_mem)
                        and is_material_delta(
                            req_mem_delta,
                            req_mem_abs_delta,
                            deadband_percent,
                            deadband_mem_mi,
                        )
                    )

                    limit_up_signal = (
                        (rec_lim_cpu > cur_lim_cpu)
                        and is_material_delta(
                            lim_cpu_delta,
                            lim_cpu_abs_delta,
                            deadband_percent,
                            deadband_cpu_m,
                        )
                    ) or (
                        (rec_lim_mem > cur_lim_mem)
                        and is_material_delta(
                            lim_mem_delta,
                            lim_mem_abs_delta,
                            deadband_percent,
                            deadband_mem_mi,
                        )
                    )

                    if up_signal or limit_up_signal:
                        action = "upsize"
                    elif down_signal:
                        action = "downsize"
                    else:
                        action = "no-change"

                    recommendations.append(
                        {
                            "namespace": namespace,
                            "kind": kind[:-1],
                            "workload": workload_name,
                            "release": release,
                            "replicas": replicas,
                            "container": container_name,
                            "restarts_window": reported_restarts,
                            "restart_assessment": restart_assessment,
                            "cpu_p95_m": round(cpu_p95_m, 1),
                            "mem_p95_mi": round(mem_p95_mi, 1),
                            "cpu_throttle_ratio": round(cpu_throttle_ratio, 3),
                            "cpu_throttled_periods": round(cpu_throttled_periods, 1),
                            "current": {
                                "requests": {
                                    "cpu": fmt_cpu_m(cur_req_cpu),
                                    "memory": fmt_mem_mi(cur_req_mem),
                                },
                                "limits": {
                                    "cpu": fmt_cpu_m(cur_lim_cpu),
                                    "memory": fmt_mem_mi(cur_lim_mem),
                                },
                            },
                            "recommended": {
                                "requests": {
                                    "cpu": fmt_cpu_m(rec_req_cpu),
                                    "memory": fmt_mem_mi(rec_req_mem),
                                },
                                "limits": {
                                    "cpu": fmt_cpu_m(rec_lim_cpu),
                                    "memory": fmt_mem_mi(rec_lim_mem),
                                },
                            },
                            "delta_percent": {
                                "requests_cpu": round(req_cpu_delta, 1),
                                "requests_memory": round(req_mem_delta, 1),
                                "limits_cpu": round(lim_cpu_delta, 1),
                                "limits_memory": round(lim_mem_delta, 1),
                            },
                            "action": action,
                            "notes": notes,
                        }
                    )

    recommendations.sort(
        key=lambda item: (
            item.get("action") != "upsize",
            -(item.get("restarts_window") or 0.0),
            -max(
                abs(item.get("delta_percent", {}).get("requests_memory", 0.0)),
                abs(item.get("delta_percent", {}).get("limits_memory", 0.0)),
                abs(item.get("delta_percent", {}).get("requests_cpu", 0.0)),
                abs(item.get("delta_percent", {}).get("limits_cpu", 0.0)),
            ),
        )
    )

    budget = {
        "allocatable": {
            "cpu": fmt_cpu_m(alloc_cpu_m),
            "memory": fmt_mem_mi(alloc_mem_mi),
        },
        "current_requests_percent_of_allocatable": {
            "cpu": round((total_current_req_cpu_m / alloc_cpu_m) * 100.0, 1) if alloc_cpu_m > 0 else None,
            "memory": round((total_current_req_mem_mi / alloc_mem_mi) * 100.0, 1) if alloc_mem_mi > 0 else None,
        },
        "recommended_requests_percent_of_allocatable": {
            "cpu": round((total_recommended_req_cpu_m / alloc_cpu_m) * 100.0, 1) if alloc_cpu_m > 0 else None,
            "memory": round((total_recommended_req_mem_mi / alloc_mem_mi) * 100.0, 1) if alloc_mem_mi > 0 else None,
        },
    }

    generated_at = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    report = {
        "generated_at": generated_at,
        "mode": mode,
        "metrics_window": metrics_window,
        "metrics_coverage_days_estimate": coverage_days,
        "policy": {
            "max_step_percent": round(max_step_percent, 2),
            "request_buffer_percent": round(request_buffer_percent, 2),
            "limit_buffer_percent": round(limit_buffer_percent, 2),
            "deadband_percent": round(deadband_percent, 2),
            "deadband_cpu_m": round(deadband_cpu_m, 2),
            "deadband_mem_mi": round(deadband_mem_mi, 2),
            "cpu_throttle_ratio_upsize_threshold": round(cpu_throttle_ratio_upsize_threshold, 3),
            "cpu_throttle_min_periods": round(cpu_throttle_min_periods, 1),
            "cpu_throttle_window": cpu_throttle_window,
            "downscale_exclude": sorted(downscale_exclude),
            "service_tuning_profiles": {
                release: policy.get("profile")
                for release, policy in sorted(DEFAULT_SERVICE_TUNING_POLICIES.items())
            },
        },
        "summary": {
            "containers_analyzed": containers_analyzed,
            "containers_with_metrics": containers_with_data,
            "containers_skipped_no_metrics": skipped_no_metrics,
            "recommendation_count": len(recommendations),
            "upsize_count": sum(1 for item in recommendations if item["action"] == "upsize"),
            "downsize_count": sum(1 for item in recommendations if item["action"] == "downsize"),
            "no_change_count": sum(1 for item in recommendations if item["action"] == "no-change"),
            "total_current_requests_cpu_m": round(total_current_req_cpu_m, 1),
            "total_current_requests_memory_mi": round(total_current_req_mem_mi, 1),
            "total_recommended_requests_cpu_m": round(total_recommended_req_cpu_m, 1),
            "total_recommended_requests_memory_mi": round(total_recommended_req_mem_mi, 1),
        },
        "budget": budget,
        "recommendations": recommendations,
    }

    lines = [
        "# Resource Advisor Report",
        "",
        f"- Generated at: `{generated_at}`",
        f"- Mode: `{mode}`",
        f"- Metrics window: `{metrics_window}`",
        f"- Metrics coverage estimate: `{coverage_days}` days",
        f"- Containers analyzed: **{containers_analyzed}**",
        f"- Containers with metrics: **{containers_with_data}**",
        f"- Recommendations: **{len(recommendations)}**",
        "",
        "## Cluster Budget Snapshot",
        "",
        (
            "- Deadband policy: "
            f"`{deadband_percent}%` or CPU delta `>= {deadband_cpu_m}m` or "
            f"Memory delta `>= {deadband_mem_mi}Mi`"
        ),
        f"- Allocatable CPU: `{budget['allocatable']['cpu']}`",
        f"- Allocatable Memory: `{budget['allocatable']['memory']}`",
        (
            "- Current requests as % allocatable CPU: "
            f"`{budget['current_requests_percent_of_allocatable']['cpu']}`"
        ),
        (
            "- Current requests as % allocatable Memory: "
            f"`{budget['current_requests_percent_of_allocatable']['memory']}`"
        ),
        (
            "- Recommended requests as % allocatable CPU: "
            f"`{budget['recommended_requests_percent_of_allocatable']['cpu']}`"
        ),
        (
            "- Recommended requests as % allocatable Memory: "
            f"`{budget['recommended_requests_percent_of_allocatable']['memory']}`"
        ),
        "",
    ]

    if coverage_days < 14:
        lines.append("## Data Maturity Notice")
        lines.append("")
        lines.append(
            "Prometheus coverage is below 14 days. Use extra caution for downsizing decisions "
            "until the 14-day window is fully populated."
        )
        lines.append("")

    if recommendations:
        lines.extend(
            [
                "## Recommendations",
                "",
                "| Namespace | Workload | Container | CPU req | CPU rec | Mem req | Mem rec | Action | Notes |",
                "|---|---|---|---:|---:|---:|---:|---|---|",
            ]
        )
        for rec in recommendations:
            lines.append(
                "| {ns} | {wl} | {c} | {cur_cpu} | {rec_cpu} | {cur_mem} | {rec_mem} | {action} | {notes} |".format(
                    ns=rec["namespace"],
                    wl=rec["workload"],
                    c=rec["container"],
                    cur_cpu=rec["current"]["requests"]["cpu"],
                    rec_cpu=rec["recommended"]["requests"]["cpu"],
                    cur_mem=rec["current"]["requests"]["memory"],
                    rec_mem=rec["recommended"]["requests"]["memory"],
                    action=rec["action"],
                    notes=",".join(rec.get("notes", [])) or "-",
                )
            )
    else:
        lines.extend(["## Recommendations", "", "No significant tuning deltas were identified in this run."])

    markdown = "\n".join(lines) + "\n"
    return report, markdown


def build_apply_plan(report: dict) -> tuple[dict, str]:
    recommendations = report.get("recommendations", [])
    coverage_days = float(report.get("metrics_coverage_days_estimate") or 0.0)

    cpu_budget_pct = env_float("MAX_REQUESTS_PERCENT_CPU", 60.0)
    mem_budget_pct = env_float("MAX_REQUESTS_PERCENT_MEMORY", 65.0)
    max_changes = env_int("MAX_APPLY_CHANGES_PER_RUN", 5)
    min_days_upsize = env_float("MIN_DATA_DAYS_FOR_UPSIZE", 14.0)
    min_days_downsize = env_float("MIN_DATA_DAYS_FOR_DOWNSIZE", 14.0)
    min_downsize_cpu_m_total = max(0.0, env_float("MIN_APPLY_DOWNSIZE_CPU_M_TOTAL", 50.0))
    min_downsize_mem_mi_total = max(0.0, env_float("MIN_APPLY_DOWNSIZE_MEMORY_MI_TOTAL", 256.0))
    min_upsize_cpu_m_total = max(0.0, env_float("MIN_APPLY_UPSIZE_CPU_M_TOTAL", 25.0))
    min_upsize_mem_mi_total = max(0.0, env_float("MIN_APPLY_UPSIZE_MEMORY_MI_TOTAL", 128.0))
    allow_limit_downsize = env_bool("ALLOW_APPLY_LIMIT_DOWNSIZE", False)
    min_free_cpu_m = env_float("MIN_FREE_CPU_M_PER_NODE", 1000.0)
    job_cpu_m = env_float("JOB_CPU_RESERVE_M_PER_NODE", 150.0)
    if any(not math.isfinite(value) or value < 0.0 for value in (min_free_cpu_m, job_cpu_m)):
        raise ValueError("CPU headroom settings must be finite and non-negative")

    allowlist_default = ",".join(DEFAULT_APPLY_ALLOWLIST)
    allowlist = set(env_list("APPLY_ALLOWLIST", allowlist_default))
    downscale_exclude = set(env_list("DOWNSCALE_EXCLUDE", ",".join(DEFAULT_DOWNSCALE_EXCLUDE)))

    # Phase 2 (Capacity-Aware v2):
    # Use live pod request footprint for budget and headroom checks (includes replicas + all namespaces),
    # and simulate node-fit using current pod placement.
    kube = KubeClient()
    nodes = kube.list_nodes()
    pods = kube.list_pods()

    node_alloc: dict[str, dict[str, float]] = {}
    alloc_cpu_m = 0.0
    alloc_mem_mi = 0.0
    for node in nodes:
        name = (node.get("metadata", {}) or {}).get("name") or ""
        if not name:
            continue
        alloc = (node.get("status", {}) or {}).get("allocatable", {}) or {}
        cpu_m = parse_cpu_to_m(alloc.get("cpu"))
        mem_mi = parse_mem_to_mi(alloc.get("memory"))
        node_alloc[name] = {"cpu_m": cpu_m, "mem_mi": mem_mi}
        alloc_cpu_m += cpu_m
        alloc_mem_mi += mem_mi

    node_current, current_cpu_m, current_mem_mi = build_node_request_footprint(pods)
    live_cpu_index: dict[tuple[str, str, str], list[tuple[str, float]]] = {}
    for pod in pods:
        if not active_pod(pod):
            continue
        meta = pod.get("metadata") or {}
        namespace = str(meta.get("namespace") or "default")
        release = (meta.get("labels") or {}).get("app.kubernetes.io/instance", "")
        node = pod_target_node(pod, node_alloc)
        for container in (pod.get("spec") or {}).get("containers") or []:
            key = (namespace, release, container.get("name", ""))
            cpu = parse_cpu_to_m(((container.get("resources") or {}).get("requests") or {}).get("cpu"))
            live_cpu_index.setdefault(key, []).append((node, cpu))

    cpu_budget_m = alloc_cpu_m * (cpu_budget_pct / 100.0)
    mem_budget_mi = alloc_mem_mi * (mem_budget_pct / 100.0)

    node_cpu_budget: dict[str, float] = {
        name: node_alloc[name]["cpu_m"] * (cpu_budget_pct / 100.0) for name in node_alloc
    }
    node_mem_budget: dict[str, float] = {
        name: node_alloc[name]["mem_mi"] * (mem_budget_pct / 100.0) for name in node_alloc
    }

    advisory_cpu_pressure = current_cpu_m > cpu_budget_m + 0.01
    advisory_mem_pressure = current_mem_mi > mem_budget_mi + 0.01

    downsizes = []
    upsizes = []
    skipped = []
    next_up: list[dict] = []

    def placement_counts_for(item: dict) -> dict[str, int]:
        placement = (item.get("placement") or {}) if isinstance(item.get("placement"), dict) else {}
        placement = {k: int(v) for k, v in placement.items() if k in node_alloc and int(v) > 0}
        if placement:
            return placement
        # Fall back to placing on the first allocatable node.
        if node_alloc:
            first = sorted(node_alloc.keys())[0]
            return {first: safe_int(item.get("replicas"), 1)}
        return {}

    def queue_next_up(item: dict, reason: str) -> None:
        if len(next_up) >= 10:
            return
        next_up.append(
            {
                "release": item.get("release"),
                "container": item.get("container"),
                "current": item.get("current"),
                "recommended": item.get("recommended"),
                "notes": list(item.get("notes") or []),
                "queue_reason": reason,
            }
        )

    def apply_item_to_projection(
        proj_by_node: dict[str, dict[str, float]],
        item: dict,
    ) -> dict[str, dict[str, float]]:
        next_by_node = {k: {"cpu_m": v.get("cpu_m", 0.0), "mem_mi": v.get("mem_mi", 0.0)} for k, v in proj_by_node.items()}
        counts = placement_counts_for(item)
        delta_cpu_per_pod = float(item.get("delta", {}).get("requests_cpu_m", 0.0) or 0.0)
        delta_mem_per_pod = float(item.get("delta", {}).get("requests_memory_mi", 0.0) or 0.0)
        for node, count in counts.items():
            next_by_node.setdefault(node, {"cpu_m": 0.0, "mem_mi": 0.0})
            next_by_node[node]["cpu_m"] += delta_cpu_per_pod * float(count)
            next_by_node[node]["mem_mi"] += delta_mem_per_pod * float(count)
        return next_by_node

    def totals_from_by_node(by_node: dict[str, dict[str, float]]) -> tuple[float, float]:
        total_cpu = 0.0
        total_mem = 0.0
        for name, vals in by_node.items():
            total_cpu += float(vals.get("cpu_m", 0.0) or 0.0)
            total_mem += float(vals.get("mem_mi", 0.0) or 0.0)
        return total_cpu, total_mem

    def check_fit(by_node: dict[str, dict[str, float]]) -> tuple[bool, dict]:
        total_cpu, total_mem = totals_from_by_node(by_node)
        details = {
            "total_cpu_m": round(total_cpu, 1),
            "total_mem_mi": round(total_mem, 1),
            "advisory_cpu_budget_m": round(cpu_budget_m, 1),
            "advisory_mem_budget_mi": round(mem_budget_mi, 1),
            "over_advisory_cpu_m": round(max(0.0, total_cpu - cpu_budget_m), 1),
            "over_advisory_mem_mi": round(max(0.0, total_mem - mem_budget_mi), 1),
            "hard_over_by_node": {},
            "advisory_over_by_node": {},
        }

        ok = True

        for name in node_alloc:
            cpu = float((by_node.get(name) or {}).get("cpu_m", 0.0) or 0.0)
            mem = float((by_node.get(name) or {}).get("mem_mi", 0.0) or 0.0)
            hard_over_cpu = max(0.0, cpu - node_alloc.get(name, {}).get("cpu_m", 0.0))
            hard_over_mem = max(0.0, mem - node_alloc.get(name, {}).get("mem_mi", 0.0))
            advisory_over_cpu = max(0.0, cpu - node_cpu_budget.get(name, 0.0))
            advisory_over_mem = max(0.0, mem - node_mem_budget.get(name, 0.0))

            if hard_over_cpu > 0.01 or hard_over_mem > 0.01:
                ok = False
                details["hard_over_by_node"][name] = {
                    "over_cpu_m": round(hard_over_cpu, 1),
                    "over_mem_mi": round(hard_over_mem, 1),
                }
            if advisory_over_cpu > 0.01 or advisory_over_mem > 0.01:
                details["advisory_over_by_node"][name] = {
                    "over_cpu_m": round(advisory_over_cpu, 1),
                    "over_mem_mi": round(advisory_over_mem, 1),
                }

        return ok, details

    for rec in recommendations:
        release = rec.get("release", "")
        container = rec.get("container", "")
        notes = list(rec.get("notes", []) or [])
        policy = service_tuning_policy(release)
        if release not in downscale_exclude:
            notes = [note for note in notes if note != "downscale_excluded"]

        if rec.get("action") == "no-change":
            continue

        if release not in allowlist:
            skipped.append({"reason": "not_allowlisted", "release": release, "container": container})
            continue

        path = APP_TEMPLATE_RELEASE_FILE_MAP.get(release)
        if not path:
            skipped.append({"reason": "path_not_mapped", "release": release, "container": container})
            continue

        cur_req_cpu = parse_cpu_to_m(rec.get("current", {}).get("requests", {}).get("cpu"))
        key = (str(rec.get("namespace") or "default"), release, container)
        live_containers = live_cpu_index.get(key, [])
        if not live_containers or any(not node for node, _ in live_containers):
            skipped.append({"reason": "cpu_headroom_unknown_placement", "release": release, "container": container})
            continue
        if any(abs(cpu - cur_req_cpu) > 0.01 for _, cpu in live_containers):
            skipped.append({"reason": "live_cpu_request_changed", "release": release, "container": container})
            continue
        cur_req_mem = parse_mem_to_mi(rec.get("current", {}).get("requests", {}).get("memory"))
        rec_req_cpu = parse_cpu_to_m(rec.get("recommended", {}).get("requests", {}).get("cpu"))
        rec_req_mem = parse_mem_to_mi(rec.get("recommended", {}).get("requests", {}).get("memory"))

        cur_lim_cpu = rec.get("current", {}).get("limits", {}).get("cpu", "0m")
        cur_lim_mem = rec.get("current", {}).get("limits", {}).get("memory", "0Mi")
        rec_lim_cpu = rec.get("recommended", {}).get("limits", {}).get("cpu", "0m")
        rec_lim_mem = rec.get("recommended", {}).get("limits", {}).get("memory", "0Mi")
        cur_lim_cpu_m = parse_cpu_to_m(cur_lim_cpu)
        cur_lim_mem_mi = parse_mem_to_mi(cur_lim_mem)
        rec_lim_cpu_m = parse_cpu_to_m(rec_lim_cpu)
        rec_lim_mem_mi = parse_mem_to_mi(rec_lim_mem)

        if policy:
            rec_req_cpu, rec_req_mem, rec_lim_cpu_m, rec_lim_mem_mi = apply_service_tuning_policy(
                release,
                notes,
                cur_req_cpu,
                cur_req_mem,
                cur_lim_cpu_m,
                cur_lim_mem_mi,
                rec_req_cpu,
                rec_req_mem,
                rec_lim_cpu_m,
                rec_lim_mem_mi,
            )
            rec_lim_cpu = fmt_cpu_m(rec_lim_cpu_m)
            rec_lim_mem = fmt_mem_mi(rec_lim_mem_mi)

        if not allow_limit_downsize:
            limit_downsize_blocked = False
            if rec_lim_cpu_m < cur_lim_cpu_m:
                rec_lim_cpu = cur_lim_cpu
                rec_lim_cpu_m = cur_lim_cpu_m
                limit_downsize_blocked = True
            if rec_lim_mem_mi < cur_lim_mem_mi:
                rec_lim_mem = cur_lim_mem
                rec_lim_mem_mi = cur_lim_mem_mi
                limit_downsize_blocked = True
            if limit_downsize_blocked:
                notes.append("limit_downsize_guard")

        delta_cpu = rec_req_cpu - cur_req_cpu
        delta_mem = rec_req_mem - cur_req_mem
        delta_lim_cpu = rec_lim_cpu_m - cur_lim_cpu_m
        delta_lim_mem = rec_lim_mem_mi - cur_lim_mem_mi
        has_upsize_delta = delta_cpu > 0.0 or delta_mem > 0.0 or delta_lim_cpu > 0.0 or delta_lim_mem > 0.0

        if has_upsize_delta:
            mixed_request_downsize_blocked = False
            if delta_cpu < 0.0:
                rec_req_cpu = cur_req_cpu
                mixed_request_downsize_blocked = True
            if delta_mem < 0.0:
                rec_req_mem = cur_req_mem
                mixed_request_downsize_blocked = True
            if mixed_request_downsize_blocked:
                notes.append("mixed_request_downsize_guard")
                delta_cpu = rec_req_cpu - cur_req_cpu
                delta_mem = rec_req_mem - cur_req_mem

        has_downsize_delta = delta_cpu < 0.0 or delta_mem < 0.0 or delta_lim_cpu < 0.0 or delta_lim_mem < 0.0

        if release in downscale_exclude and has_downsize_delta:
            skipped.append({"reason": "downscale_excluded", "release": release, "container": container})
            continue

        if all(abs(delta) < 1.0 for delta in (delta_cpu, delta_mem, delta_lim_cpu, delta_lim_mem)):
            continue

        placement: dict[str, int] = {}
        for node, _ in live_containers:
            placement[node] = placement.get(node, 0) + 1
        replicas_estimate = sum(placement.values()) if placement else 0
        if replicas_estimate <= 0:
            replicas_estimate = safe_int(rec.get("replicas"), 1)

        item = {
            "namespace": rec.get("namespace"),
            "workload": rec.get("workload"),
            "release": release,
            "container": container,
            "replicas": replicas_estimate,
            "path": path,
            "notes": notes,
            "placement": placement,
            "current": {
                "requests": {
                    "cpu": rec.get("current", {}).get("requests", {}).get("cpu", "0m"),
                    "memory": rec.get("current", {}).get("requests", {}).get("memory", "0Mi"),
                },
                "limits": {
                    "cpu": cur_lim_cpu,
                    "memory": cur_lim_mem,
                },
            },
            "recommended": {
                "requests": {
                    "cpu": fmt_cpu_m(rec_req_cpu),
                    "memory": fmt_mem_mi(rec_req_mem),
                },
                "limits": {
                    "cpu": rec_lim_cpu,
                    "memory": rec_lim_mem,
                },
            },
            "delta": {
                # Per-pod deltas (these are the values that get written into HelmRelease YAML).
                "requests_cpu_m": round(delta_cpu, 1),
                "requests_memory_mi": round(delta_mem, 1),
                "limits_cpu_m": round(delta_lim_cpu, 1),
                "limits_memory_mi": round(delta_lim_mem, 1),
                # Total deltas based on current replica placement; used for budget + node-fit simulation.
                "requests_cpu_m_total": round(delta_cpu * float(replicas_estimate), 1),
                "requests_memory_mi_total": round(delta_mem * float(replicas_estimate), 1),
            },
            "priority": {
                "restart_guard": 1 if "restart_guard" in notes else 0,
                "restarts_window": float(rec.get("restarts_window", 0.0) or 0.0),
                "impact_score": (
                    abs(delta_mem * float(replicas_estimate))
                    + abs((delta_cpu * float(replicas_estimate)) / 10.0)
                    + abs(delta_lim_mem / 10.0)
                    + abs(delta_lim_cpu / 20.0)
                ),
                "cpu_non_increasing": 1 if delta_cpu <= 0.0 and delta_lim_cpu <= 0.0 else 0,
                "mem_non_increasing": 1 if delta_mem <= 0.0 and delta_lim_mem <= 0.0 else 0,
            },
        }

        is_upsize = delta_cpu > 0 or delta_mem > 0 or delta_lim_cpu > 0 or delta_lim_mem > 0

        if is_upsize:
            if coverage_days < min_days_upsize and "restart_guard" not in notes:
                skipped.append({
                    "reason": "insufficient_data_for_upsize",
                    "coverage_days": coverage_days,
                    "min_days": min_days_upsize,
                    "release": release,
                    "container": container,
                })
                continue
            grown_cpu_m_total = max(
                0.0,
                (item["delta"].get("requests_cpu_m_total", 0.0) or 0.0),
                (item["delta"].get("limits_cpu_m", 0.0) or 0.0) * float(replicas_estimate),
            )
            grown_mem_mi_total = max(
                0.0,
                (item["delta"].get("requests_memory_mi_total", 0.0) or 0.0),
                (item["delta"].get("limits_memory_mi", 0.0) or 0.0) * float(replicas_estimate),
            )
            if grown_cpu_m_total < min_upsize_cpu_m_total and grown_mem_mi_total < min_upsize_mem_mi_total:
                skipped.append({
                    "reason": "upsize_below_apply_floor",
                    "release": release,
                    "container": container,
                    "grown_cpu_m_total": round(grown_cpu_m_total, 1),
                    "grown_memory_mi_total": round(grown_mem_mi_total, 1),
                    "min_cpu_m_total": min_upsize_cpu_m_total,
                    "min_memory_mi_total": min_upsize_mem_mi_total,
                })
                continue
            upsizes.append(item)
            continue

        # Downsize path
        if "restart_guard" in notes:
            skipped.append({"reason": "restart_guard_blocks_downsize", "release": release, "container": container})
            continue
        if "restart_metrics_unavailable" in notes:
            skipped.append({"reason": "restart_metrics_unavailable", "release": release, "container": container})
            continue
        assessment = rec.get("restart_assessment") or {}
        if "node_reboot_restarts_excluded" in notes or assessment.get("status") == "node_reboot":
            if not evidence_unchanged(
                assessment, nodes, pods, rec.get("namespace"), rec.get("workload"), rec.get("kind"), container,
            ):
                skipped.append({"reason": "restart_evidence_changed", "release": release, "container": container})
                continue
        if "downscale_excluded" in notes and release in downscale_exclude:
            skipped.append({"reason": "downscale_excluded", "release": release, "container": container})
            continue
        if coverage_days < min_days_downsize:
            skipped.append({
                "reason": "insufficient_data_for_downsize",
                "coverage_days": coverage_days,
                "min_days": min_days_downsize,
                "release": release,
                "container": container,
            })
            continue
        saved_cpu_m_total = max(0.0, -(item["delta"].get("requests_cpu_m_total", 0.0) or 0.0))
        saved_mem_mi_total = max(0.0, -(item["delta"].get("requests_memory_mi_total", 0.0) or 0.0))
        service_min_downsize_cpu_m_total = max(
            min_downsize_cpu_m_total,
            policy_float(policy, "min_downsize_cpu_m_total", min_downsize_cpu_m_total),
        )
        service_min_downsize_mem_mi_total = max(
            min_downsize_mem_mi_total,
            policy_float(policy, "min_downsize_memory_mi_total", min_downsize_mem_mi_total),
        )
        if (
            saved_cpu_m_total < service_min_downsize_cpu_m_total
            and saved_mem_mi_total < service_min_downsize_mem_mi_total
        ):
            skipped.append({
                "reason": "downsize_below_apply_floor",
                "release": release,
                "container": container,
                "saved_cpu_m_total": round(saved_cpu_m_total, 1),
                "saved_memory_mi_total": round(saved_mem_mi_total, 1),
                "min_cpu_m_total": service_min_downsize_cpu_m_total,
                "min_memory_mi_total": service_min_downsize_mem_mi_total,
            })
            continue
        downsizes.append(item)

    downsizes.sort(
        key=lambda x: (
            -max(0.0, -(x["delta"].get("requests_cpu_m_total", 0.0) or 0.0)) if advisory_cpu_pressure else 0.0,
            -max(0.0, -(x["delta"].get("requests_memory_mi_total", 0.0) or 0.0)) if advisory_mem_pressure else 0.0,
            -(
                abs(x["delta"].get("requests_memory_mi_total", 0.0))
                + abs(x["delta"].get("requests_cpu_m_total", 0.0) / 10.0)
            ),
        )
    )
    upsizes.sort(
        key=lambda x: (
            -x["priority"]["restart_guard"],
            -x["priority"]["cpu_non_increasing"] if advisory_cpu_pressure else 0,
            -x["priority"]["mem_non_increasing"] if advisory_mem_pressure else 0,
            -x["priority"]["restarts_window"],
            -x["priority"]["impact_score"],
        )
    )

    # Start projected state from live pod request footprint (node-aware).
    projected_by_node = {name: {"cpu_m": 0.0, "mem_mi": 0.0} for name in node_alloc}
    for name in node_alloc:
        projected_by_node[name]["cpu_m"] = float((node_current.get(name) or {}).get("cpu_m", 0.0) or 0.0)
        projected_by_node[name]["mem_mi"] = float((node_current.get(name) or {}).get("mem_mi", 0.0) or 0.0)

    selected: list[dict] = []
    cpu_overrides: dict[tuple[str, str, str], float] = {}

    pressure_friendly_upsizes: list[dict] = []
    deferred_upsizes: list[dict] = []
    for up in upsizes:
        delta = up.get("delta", {})
        grows_cpu = float(delta.get("requests_cpu_m_total", 0.0) or 0.0) > 0.0
        grows_mem = float(delta.get("requests_memory_mi_total", 0.0) or 0.0) > 0.0
        if (advisory_cpu_pressure and grows_cpu) or (advisory_mem_pressure and grows_mem):
            deferred_upsizes.append(up)
        else:
            pressure_friendly_upsizes.append(up)

    selection_order = [
        ("upsize_with_node_fit", pressure_friendly_upsizes),
        ("downsize_with_mature_data", downsizes),
        ("upsize_with_node_fit_under_advisory_pressure", deferred_upsizes),
    ]

    for selection_reason, candidates in selection_order:
        for item in candidates:
            if len(selected) >= max_changes:
                skipped.append({"reason": "max_changes_reached", "release": item["release"], "container": item["container"]})
                queue_next_up(item, selection_reason)
                continue

            test = apply_item_to_projection(projected_by_node, item)
            ok, fit = check_fit(test)
            if not ok:
                skipped.append(
                    {
                        "reason": "node_capacity_block",
                        "release": item["release"],
                        "container": item["container"],
                        "fit": fit,
                    }
                )
                continue

            if item["delta"]["requests_cpu_m"] > 0.0:
                overrides = dict(cpu_overrides)
                key = (str(item.get("namespace") or "default"), item["release"], item["container"])
                overrides[key] = parse_cpu_to_m(item["recommended"]["requests"]["cpu"])
                headroom = cpu_headroom_snapshot(node_alloc, pods, overrides, min_free_cpu_m, job_cpu_m)
                if headroom["unknown_placement"] or any(
                    headroom["nodes"][node]["shortfall_cpu_m"] > 0.01 for node in item["placement"]
                ):
                    skipped.append({
                        "reason": "cpu_headroom_unknown_placement" if headroom["unknown_placement"] else "cpu_headroom_block",
                        "release": item["release"],
                        "container": item["container"],
                        "cpu_headroom": headroom,
                    })
                    continue
                cpu_overrides = overrides

            projected_by_node = test
            item["selection_reason"] = selection_reason
            selected.append(item)

    projected_cpu_m, projected_mem_mi = totals_from_by_node(projected_by_node)
    final_fit_ok, final_fit = check_fit(projected_by_node)
    selected_reason_counts = count_by(selected, "selection_reason")
    skipped_reason_counts = count_by(skipped, "reason")
    planning_generated_at = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")

    plan = {
        "preflight_generated_at": planning_generated_at,
        "generated_at": report.get("generated_at"),
        "metrics_window": report.get("metrics_window"),
        "metrics_coverage_days_estimate": coverage_days,
        "constraints": {
            "min_free_cpu_m_per_node": min_free_cpu_m,
            "job_cpu_reserve_m_per_node": job_cpu_m,
            "max_request_percent_cpu": cpu_budget_pct,
            "max_request_percent_memory": mem_budget_pct,
            "min_data_days_for_upsize": min_days_upsize,
            "min_data_days_for_downsize": min_days_downsize,
            "max_apply_changes_per_run": max_changes,
            "min_apply_downsize_cpu_m_total": min_downsize_cpu_m_total,
            "min_apply_downsize_memory_mi_total": min_downsize_mem_mi_total,
            "min_apply_upsize_cpu_m_total": min_upsize_cpu_m_total,
            "min_apply_upsize_memory_mi_total": min_upsize_mem_mi_total,
            "allow_apply_limit_downsize": allow_limit_downsize,
            "downscale_exclude": sorted(downscale_exclude),
            "service_tuning_profiles": {
                release: policy.get("profile")
                for release, policy in sorted(DEFAULT_SERVICE_TUNING_POLICIES.items())
            },
            "deadband_percent": report.get("policy", {}).get("deadband_percent"),
            "deadband_cpu_m": report.get("policy", {}).get("deadband_cpu_m"),
            "deadband_mem_mi": report.get("policy", {}).get("deadband_mem_mi"),
        },
        "current_requests": {
            "cpu_m": round(current_cpu_m, 1),
            "memory_mi": round(current_mem_mi, 1),
        },
        "projected_requests_after_selected": {
            "cpu_m": round(projected_cpu_m, 1),
            "memory_mi": round(projected_mem_mi, 1),
        },
        "budgets": {
            "cpu_m": round(cpu_budget_m, 1),
            "memory_mi": round(mem_budget_mi, 1),
        },
        "advisory_pressure": {
            "cpu": advisory_cpu_pressure,
            "memory": advisory_mem_pressure,
        },
        "node_fit": {
            "assumptions": (
                "Node-fit simulation uses live pod placement and replica counts. "
                f"CPU increases leave at least {min_free_cpu_m:g}m free per node, or the largest replacement pod "
                f"plus {job_cpu_m:g}m for a job, whichever is larger. "
                "Proposed downsizes do not fund other PRs. Soft request budgets remain advisory."
            ),
            "hard_fit_ok": final_fit_ok,
            "cpu_headroom": cpu_headroom_snapshot(node_alloc, pods, cpu_overrides, min_free_cpu_m, job_cpu_m),
            "projected_overages": final_fit,
            "nodes": [
                {
                    "name": name,
                    "allocatable": {
                        "cpu_m": round(node_alloc[name]["cpu_m"], 1),
                        "memory_mi": round(node_alloc[name]["mem_mi"], 1),
                    },
                    "advisory_budget": {
                        "cpu_m": round(node_cpu_budget.get(name, 0.0), 1),
                        "memory_mi": round(node_mem_budget.get(name, 0.0), 1),
                    },
                    "current_requests": {
                        "cpu_m": round(float((node_current.get(name) or {}).get("cpu_m", 0.0) or 0.0), 1),
                        "memory_mi": round(float((node_current.get(name) or {}).get("mem_mi", 0.0) or 0.0), 1),
                    },
                    "projected_requests": {
                        "cpu_m": round(float((projected_by_node.get(name) or {}).get("cpu_m", 0.0) or 0.0), 1),
                        "memory_mi": round(float((projected_by_node.get(name) or {}).get("mem_mi", 0.0) or 0.0), 1),
                    },
                }
                for name in sorted(node_alloc.keys())
            ],
        },
        "selected_reason_counts": selected_reason_counts,
        "skipped_reason_counts": skipped_reason_counts,
        "selected": selected,
        "next_up": next_up,
        "skipped": skipped,
    }

    md_lines = [
        "# Resource Advisor Apply Plan",
        "",
        f"- Generated at: `{plan['generated_at']}`",
        f"- Metrics window: `{plan['metrics_window']}`",
        f"- Coverage estimate: `{coverage_days}` days",
        f"- Selected changes: **{len(selected)}**",
        f"- Next up queue: **{len(next_up)}**",
        f"- Skipped candidates: **{len(skipped)}**",
        "",
        "## Node Constraint Gates",
        "",
        (
            "- Deadband policy: "
            f"`{plan['constraints']['deadband_percent']}%` or CPU delta "
            f"`>= {plan['constraints']['deadband_cpu_m']}m` or Memory delta "
            f"`>= {plan['constraints']['deadband_mem_mi']}Mi`"
        ),
        (
            "- Apply downsize floor: CPU request savings "
            f"`>= {plan['constraints']['min_apply_downsize_cpu_m_total']}m` or "
            f"Memory request savings `>= {plan['constraints']['min_apply_downsize_memory_mi_total']}Mi`"
        ),
        (
            "- Apply upsize floor: CPU growth "
            f"`>= {plan['constraints']['min_apply_upsize_cpu_m_total']}m` or "
            f"Memory growth `>= {plan['constraints']['min_apply_upsize_memory_mi_total']}Mi`"
        ),
        f"- Apply limit downsizes allowed: `{plan['constraints']['allow_apply_limit_downsize']}`",
        f"- Advisory CPU request ceiling: `{plan['budgets']['cpu_m']}m`",
        f"- Hard CPU headroom floor per node: `{min_free_cpu_m}m`; replacement pod plus job reserve: `{job_cpu_m}m`",
        f"- Advisory memory request ceiling: `{plan['budgets']['memory_mi']}Mi`",
        f"- Current CPU requests: `{plan['current_requests']['cpu_m']}m`",
        f"- Current Memory requests: `{plan['current_requests']['memory_mi']}Mi`",
        f"- Projected CPU requests: `{plan['projected_requests_after_selected']['cpu_m']}m`",
        f"- Projected Memory requests: `{plan['projected_requests_after_selected']['memory_mi']}Mi`",
        f"- Advisory CPU pressure active: `{plan['advisory_pressure']['cpu']}`",
        f"- Advisory memory pressure active: `{plan['advisory_pressure']['memory']}`",
        "",
    ]

    if selected:
        md_lines.extend(
            [
                "## Selected Changes",
                "",
                "| Release | Container | CPU req | CPU new | Mem req | Mem new | Reason |",
                "|---|---|---:|---:|---:|---:|---|",
            ]
        )
        for item in selected:
            md_lines.append(
                "| {release} | {container} | {cur_cpu} | {new_cpu} | {cur_mem} | {new_mem} | {reason} |".format(
                    release=item["release"],
                    container=item["container"],
                    cur_cpu=item["current"]["requests"]["cpu"],
                    new_cpu=item["recommended"]["requests"]["cpu"],
                    cur_mem=item["current"]["requests"]["memory"],
                    new_mem=item["recommended"]["requests"]["memory"],
                    reason=item.get("selection_reason", ""),
                )
            )
    else:
        md_lines.extend(["## Selected Changes", "", "No changes selected for apply in this run."])

    md_lines.append("")
    md_lines.append("## Next Up Queue")
    md_lines.append("")
    if next_up:
        md_lines.extend(
            [
                "| Release | Container | CPU req | CPU new | Mem req | Mem new | Queue reason |",
                "|---|---|---:|---:|---:|---:|---|",
            ]
        )
        for item in next_up:
            md_lines.append(
                "| {release} | {container} | {cur_cpu} | {new_cpu} | {cur_mem} | {new_mem} | {reason} |".format(
                    release=item.get("release"),
                    container=item.get("container"),
                    cur_cpu=(item.get("current") or {}).get("requests", {}).get("cpu"),
                    new_cpu=(item.get("recommended") or {}).get("requests", {}).get("cpu"),
                    cur_mem=(item.get("current") or {}).get("requests", {}).get("memory"),
                    new_mem=(item.get("recommended") or {}).get("requests", {}).get("memory"),
                    reason=str(item.get("queue_reason") or "").replace("_", " "),
                )
            )
    else:
        md_lines.append("No queued candidates remain after the current selection limit.")

    md_lines.append("")
    md_lines.append("## Skipped Candidates")
    md_lines.append("")
    if skipped_reason_counts:
        for reason, count in sorted(skipped_reason_counts.items()):
            md_lines.append(f"- `{reason}`: {count}")
    else:
        md_lines.append("- none")

    md_lines.append("")

    return plan, "\n".join(md_lines) + "\n"


def append_apply_execution_markdown(markdown: str, execution: dict | None) -> str:
    execution = execution or {}
    lines = [
        markdown.rstrip(),
        "",
        "## Apply Execution",
        "",
        f"- Executed at: `{execution.get('executed_at', 'n/a')}`",
        f"- Status: `{execution.get('status', 'unknown')}`",
    ]
    pull_requests = [item for item in (execution.get("pull_requests") or []) if isinstance(item, dict)]
    if pull_requests:
        lines.append(f"- Service PRs: `{len(pull_requests)}`")
        status_counts = execution.get("status_counts") or count_by(pull_requests, "status")
        if status_counts:
            summary = ", ".join(
                f"{status}={count}" for status, count in sorted(status_counts.items())
            )
            lines.append(f"- Result summary: `{summary}`")
        for item in pull_requests:
            summary = f"`{item.get('release', 'unknown')}`: `{item.get('status', 'unknown')}`"
            if item.get("head_branch"):
                summary += f", branch `{item.get('head_branch')}`"
            if item.get("pr_url"):
                summary += f", PR `{item.get('pr_url')}`"
            if item.get("patched_paths"):
                paths = ", ".join(f"`{path}`" for path in item.get("patched_paths") or [])
                summary += f", paths {paths}"
            lines.append(f"- {summary}")
    else:
        if execution.get("head_branch"):
            lines.append(f"- Head branch: `{execution.get('head_branch')}`")
        if execution.get("pr_url"):
            lines.append(f"- Pull request: `{execution.get('pr_url')}`")
        if execution.get("patched_paths"):
            lines.append(
                "- Patched paths: " + ", ".join(f"`{path}`" for path in execution.get("patched_paths") or [])
            )
    if execution.get("error"):
        lines.append(f"- Error: `{execution.get('error')}`")
    lines.append("")
    return "\n".join(lines)


def describe_tune_action(item: dict) -> str:
    delta = item.get("delta", {})
    delta_cpu = float(delta.get("requests_cpu_m", 0.0) or 0.0)
    delta_mem = float(delta.get("requests_memory_mi", 0.0) or 0.0)

    cpu_action = "Increase" if delta_cpu > 0 else "Decrease" if delta_cpu < 0 else ""
    mem_action = "Increase" if delta_mem > 0 else "Decrease" if delta_mem < 0 else ""

    if cpu_action and mem_action:
        if cpu_action == mem_action:
            return f"{cpu_action} CPU and memory"
        return f"{cpu_action} CPU and {mem_action.lower()} memory"
    if mem_action:
        return f"{mem_action} memory"
    if cpu_action:
        return f"{cpu_action} CPU"
    return "Adjust resources"


def sanitize_tune_subject(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug or "resource-advisor"


def group_selected_by_release(selected: list[dict]) -> list[tuple[str, list[dict]]]:
    grouped: dict[str, list[dict]] = {}
    for item in selected:
        release = str(item.get("release") or "resource-advisor")
        grouped.setdefault(release, []).append(item)
    return list(grouped.items())


def build_selection_projection_summary(plan: dict, selected: list[dict]) -> dict:
    node_fit = plan.get("node_fit", {}) or {}
    node_rows = [item for item in (node_fit.get("nodes") or []) if isinstance(item, dict)]

    by_node: dict[str, dict[str, float]] = {}
    node_alloc: dict[str, dict[str, float]] = {}
    node_budget: dict[str, dict[str, float]] = {}
    node_order: list[str] = []

    for node in node_rows:
        name = str(node.get("name") or "")
        if not name:
            continue
        node_order.append(name)
        allocatable = node.get("allocatable") or {}
        advisory_budget = node.get("advisory_budget") or {}
        current_requests = node.get("current_requests") or {}
        by_node[name] = {
            "cpu_m": float(current_requests.get("cpu_m", 0.0) or 0.0),
            "mem_mi": float(current_requests.get("memory_mi", 0.0) or 0.0),
        }
        node_alloc[name] = {
            "cpu_m": float(allocatable.get("cpu_m", 0.0) or 0.0),
            "mem_mi": float(allocatable.get("memory_mi", 0.0) or 0.0),
        }
        node_budget[name] = {
            "cpu_m": float(advisory_budget.get("cpu_m", 0.0) or 0.0),
            "mem_mi": float(advisory_budget.get("memory_mi", 0.0) or 0.0),
        }

    for item in selected:
        placement = item.get("placement") or {}
        counts = {
            str(node): int(count)
            for node, count in placement.items()
            if str(node) in by_node and int(count) > 0
        } if isinstance(placement, dict) else {}
        if not counts and node_order:
            counts = {sorted(node_order)[0]: safe_int(item.get("replicas"), 1)}

        delta_cpu_per_pod = float(item.get("delta", {}).get("requests_cpu_m", 0.0) or 0.0)
        delta_mem_per_pod = float(item.get("delta", {}).get("requests_memory_mi", 0.0) or 0.0)
        for node, count in counts.items():
            by_node.setdefault(node, {"cpu_m": 0.0, "mem_mi": 0.0})
            by_node[node]["cpu_m"] += delta_cpu_per_pod * float(count)
            by_node[node]["mem_mi"] += delta_mem_per_pod * float(count)

    total_cpu = 0.0
    total_mem = 0.0
    for values in by_node.values():
        total_cpu += float(values.get("cpu_m", 0.0) or 0.0)
        total_mem += float(values.get("mem_mi", 0.0) or 0.0)

    advisory_cpu_budget = float((plan.get("budgets") or {}).get("cpu_m", 0.0) or 0.0)
    advisory_mem_budget = float((plan.get("budgets") or {}).get("memory_mi", 0.0) or 0.0)
    hard_fit_ok = True
    projected_overages = {
        "total_cpu_m": round(total_cpu, 1),
        "total_mem_mi": round(total_mem, 1),
        "advisory_cpu_budget_m": round(advisory_cpu_budget, 1),
        "advisory_mem_budget_mi": round(advisory_mem_budget, 1),
        "over_advisory_cpu_m": round(max(0.0, total_cpu - advisory_cpu_budget), 1),
        "over_advisory_mem_mi": round(max(0.0, total_mem - advisory_mem_budget), 1),
        "hard_over_by_node": {},
        "advisory_over_by_node": {},
    }

    projected_nodes = []
    for name in node_order:
        projected_cpu = float((by_node.get(name) or {}).get("cpu_m", 0.0) or 0.0)
        projected_mem = float((by_node.get(name) or {}).get("mem_mi", 0.0) or 0.0)
        alloc = node_alloc.get(name, {})
        budget = node_budget.get(name, {})
        hard_over_cpu = max(0.0, projected_cpu - float(alloc.get("cpu_m", 0.0) or 0.0))
        hard_over_mem = max(0.0, projected_mem - float(alloc.get("mem_mi", 0.0) or 0.0))
        advisory_over_cpu = max(0.0, projected_cpu - float(budget.get("cpu_m", 0.0) or 0.0))
        advisory_over_mem = max(0.0, projected_mem - float(budget.get("mem_mi", 0.0) or 0.0))
        if hard_over_cpu > 0.01 or hard_over_mem > 0.01:
            hard_fit_ok = False
            projected_overages["hard_over_by_node"][name] = {
                "over_cpu_m": round(hard_over_cpu, 1),
                "over_mem_mi": round(hard_over_mem, 1),
            }
        if advisory_over_cpu > 0.01 or advisory_over_mem > 0.01:
            projected_overages["advisory_over_by_node"][name] = {
                "over_cpu_m": round(advisory_over_cpu, 1),
                "over_mem_mi": round(advisory_over_mem, 1),
            }

        original = next((item for item in node_rows if str(item.get("name") or "") == name), {})
        projected_nodes.append(
            {
                "name": name,
                "allocatable": original.get("allocatable") or {},
                "advisory_budget": original.get("advisory_budget") or {},
                "current_requests": original.get("current_requests") or {},
                "projected_requests": {
                    "cpu_m": round(projected_cpu, 1),
                    "memory_mi": round(projected_mem, 1),
                },
            }
        )

    return {
        "projected_requests_after_selected": {
            "cpu_m": round(total_cpu, 1),
            "memory_mi": round(total_mem, 1),
        },
        "node_fit": {
            "assumptions": node_fit.get("assumptions"),
            "cpu_headroom": node_fit.get("cpu_headroom") or {},
            "hard_fit_ok": hard_fit_ok,
            "projected_overages": projected_overages,
            "nodes": projected_nodes,
        },
    }


def build_apply_pr_title(selected: list[dict]) -> str:
    if not selected:
        return "tune/resource-advisor: refresh apply plan"

    primary = selected[0]
    service = sanitize_tune_subject(str(primary.get("release", "resource-advisor")))
    action = describe_tune_action(primary)

    if len(selected) == 1:
        return f"tune/{service}: {action}"

    return f"tune/{service}: {action} (+{len(selected) - 1} more)"


def build_apply_branch_name(branch_hint: str, selected: list[dict]) -> str:
    if "/" in branch_hint:
        prefix = sanitize_tune_subject(branch_hint.split("/", 1)[0])
    else:
        prefix = "tune"

    if selected:
        primary = selected[0]
        service = sanitize_tune_subject(str(primary.get("release", "resource-advisor")))
        action = sanitize_tune_subject(describe_tune_action(primary))
        base = f"{prefix}/{service}-{action}"
    else:
        base = f"{prefix}/resource-advisor-refresh-apply-plan"

    max_len = 120
    if len(base) > max_len:
        base = base[:max_len].rstrip("-")
    return base


def build_apply_commit_message(release: str) -> str:
    subject = sanitize_tune_subject(release).replace("-", " ")
    release_prefix = release.strip() or subject or "resource-advisor"
    return f"{release_prefix}: tune resources by resource advisor"


def build_apply_pr_body(report: dict, plan: dict, selected: list[dict]) -> str:
    projection = build_selection_projection_summary(plan, selected)
    projected_requests = projection["projected_requests_after_selected"]
    node_fit = projection["node_fit"]

    skip_reason_counts: dict[str, int] = {}
    for item in plan.get("skipped", []):
        reason = item.get("reason", "unknown")
        skip_reason_counts[reason] = skip_reason_counts.get(reason, 0) + 1

    selected_lines = []
    for item in selected[:20]:
        replicas = safe_int(item.get("replicas"), 1)
        delta_total_cpu = item.get("delta", {}).get("requests_cpu_m_total")
        delta_total_mem = item.get("delta", {}).get("requests_memory_mi_total")
        selected_lines.append(
            "- `{release}/{container}`: CPU `{cur_cpu}` -> `{new_cpu}`, "
            "Memory `{cur_mem}` -> `{new_mem}`; replicas: `{replicas}`; "
            "total delta: CPU `{delta_cpu_total}m`, Mem `{delta_mem_total}Mi`; "
            "rationale: `{reason}`; notes: `{notes}`".format(
                release=item.get("release"),
                container=item.get("container"),
                cur_cpu=item.get("current", {}).get("requests", {}).get("cpu"),
                new_cpu=item.get("recommended", {}).get("requests", {}).get("cpu"),
                cur_mem=item.get("current", {}).get("requests", {}).get("memory"),
                new_mem=item.get("recommended", {}).get("requests", {}).get("memory"),
                replicas=replicas,
                delta_cpu_total=delta_total_cpu if delta_total_cpu is not None else "n/a",
                delta_mem_total=delta_total_mem if delta_total_mem is not None else "n/a",
                reason=item.get("selection_reason", "policy-selected"),
                notes=",".join(item.get("notes", [])) or "none",
            )
        )
    if len(selected) > 20:
        selected_lines.append(f"- ... and {len(selected) - 20} more")

    skipped_lines = []
    for reason, count in sorted(skip_reason_counts.items()):
        skipped_lines.append(f"- `{reason}`: {count}")
    if not skipped_lines:
        skipped_lines.append("- none")

    node_fit_assumptions = str(node_fit.get("assumptions") or "").strip()
    node_rows = []
    for node in node_fit.get("nodes", []) or []:
        name = node.get("name", "unknown")
        alloc = node.get("allocatable", {}) or {}
        advisory_budget = node.get("advisory_budget", {}) or {}
        cur = node.get("current_requests", {}) or {}
        proj = node.get("projected_requests", {}) or {}
        node_rows.append(
            "| {name} | {alloc_cpu} | {advisory_cpu} | {cur_cpu} | {proj_cpu} | {alloc_mem} | {advisory_mem} | {cur_mem} | {proj_mem} |".format(
                name=name,
                alloc_cpu=fmt_cpu_m(float(alloc.get("cpu_m", 0.0) or 0.0)),
                advisory_cpu=fmt_cpu_m(float(advisory_budget.get("cpu_m", 0.0) or 0.0)),
                cur_cpu=fmt_cpu_m(float(cur.get("cpu_m", 0.0) or 0.0)),
                proj_cpu=fmt_cpu_m(float(proj.get("cpu_m", 0.0) or 0.0)),
                alloc_mem=fmt_mem_mi(float(alloc.get("memory_mi", 0.0) or 0.0)),
                advisory_mem=fmt_mem_mi(float(advisory_budget.get("memory_mi", 0.0) or 0.0)),
                cur_mem=fmt_mem_mi(float(cur.get("memory_mi", 0.0) or 0.0)),
                proj_mem=fmt_mem_mi(float(proj.get("memory_mi", 0.0) or 0.0)),
            )
        )

    node_block_lines = []
    for item in plan.get("skipped", []) or []:
        if item.get("reason") != "node_capacity_block":
            continue
        release = item.get("release")
        container = item.get("container")
        fit = item.get("fit", {}) or {}
        over_total_cpu = fit.get("over_advisory_cpu_m")
        over_total_mem = fit.get("over_advisory_mem_mi")
        over_nodes = fit.get("hard_over_by_node", {}) or {}
        node_bits = []
        for node_name, values in over_nodes.items():
            node_bits.append(f"{node_name}: +{values.get('over_cpu_m', 0)}m, +{values.get('over_mem_mi', 0)}Mi")
        node_block_lines.append(
            "- `{}/{}:` blocked by hard node capacity (advisory overage: CPU `{}m`, Mem `{}Mi`; hard node overage: {}).".format(
                release,
                container,
                over_total_cpu if over_total_cpu is not None else "n/a",
                over_total_mem if over_total_mem is not None else "n/a",
                "; ".join(node_bits) if node_bits else "n/a",
            )
        )
    if not node_block_lines:
        node_block_lines.append("- none")

    body_parts = [
        "Automated safe resource apply proposal.\n\n",
        "## Constraints\n",
        f"- Metrics window: `{report.get('metrics_window')}`\n",
        f"- Metrics coverage estimate: `{plan.get('metrics_coverage_days_estimate')}` days\n",
        (
            f"- Deadband policy: `{report.get('policy', {}).get('deadband_percent')}%` "
            f"or CPU delta `>= {report.get('policy', {}).get('deadband_cpu_m')}m` "
            f"or Memory delta `>= {report.get('policy', {}).get('deadband_mem_mi')}Mi`\n"
        ),
        (
            "- Apply downsize floor: CPU request savings "
            f"`>= {plan.get('constraints', {}).get('min_apply_downsize_cpu_m_total')}m` "
            "or Memory request savings "
            f"`>= {plan.get('constraints', {}).get('min_apply_downsize_memory_mi_total')}Mi`\n"
        ),
        (
            "- Apply upsize floor: CPU growth "
            f"`>= {plan.get('constraints', {}).get('min_apply_upsize_cpu_m_total')}m` "
            "or Memory growth "
            f"`>= {plan.get('constraints', {}).get('min_apply_upsize_memory_mi_total')}Mi`\n"
        ),
        (
            "- Apply limit downsizes allowed: "
            f"`{plan.get('constraints', {}).get('allow_apply_limit_downsize')}`\n"
        ),
        f"- Advisory CPU request ceiling: `{plan.get('budgets', {}).get('cpu_m')}m`\n",
        (
            f"- Hard CPU headroom per node: at least `{plan.get('constraints', {}).get('min_free_cpu_m_per_node')}m`, "
            f"or the largest replacement pod plus `{plan.get('constraints', {}).get('job_cpu_reserve_m_per_node')}m` "
            "for a job, whichever is larger. Proposed downsizes do not fund other PRs.\n"
        ),
        f"- Advisory memory request ceiling: `{plan.get('budgets', {}).get('memory_mi')}Mi`\n",
        (
            f"- Current requests: CPU `{plan.get('current_requests', {}).get('cpu_m')}m`, "
            f"Memory `{plan.get('current_requests', {}).get('memory_mi')}Mi`\n"
        ),
        (
            f"- Projected requests after this service change: CPU "
            f"`{projected_requests.get('cpu_m')}m`, Memory "
            f"`{projected_requests.get('memory_mi')}Mi`\n\n"
        ),
        (
            f"- Advisory pressure: CPU `{plan.get('advisory_pressure', {}).get('cpu')}`, "
            f"Memory `{plan.get('advisory_pressure', {}).get('memory')}`\n\n"
        ),
        "## Node Fit Simulation\n",
        f"- Assumptions: {node_fit_assumptions or 'n/a'}\n",
        f"- Hard fit ok after this service change: `{node_fit.get('hard_fit_ok')}`\n",
        "- Policy: hard blocking uses allocatable node capacity; advisory request ceilings are retained for operator context and planner ordering.\n\n",
        "| Node | Alloc CPU | Advisory CPU | Current CPU | Projected CPU | Alloc Mem | Advisory Mem | Current Mem | Projected Mem |\n",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|\n",
        ("\n".join(node_rows) + "\n\n" if node_rows else "_No node data available._\n\n"),
        "## Selected Changes\n",
        "\n".join(selected_lines) + "\n",
        "\n## Skipped Candidates (Reason Summary)\n",
        "\n".join(skipped_lines) + "\n",
        "\n## Hard Node Capacity Blocks\n",
        "\n".join(node_block_lines) + "\n",
        "\n## Report Source\n",
        "- Latest machine-readable report is in ConfigMap `monitoring/resource-advisor-latest`.\n",
        "- This PR intentionally includes HelmRelease resource changes only.\n",
    ]
    return "".join(body_parts)


def open_or_update_apply_pr(report: dict, plan: dict) -> dict:
    result = {
        "mode": "apply-pr",
        "status": "unknown",
        "selected_count": len(plan.get("selected", [])),
        "executed_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
    }
    token = os.getenv("GITHUB_TOKEN", "").strip()
    if not token:
        log("GITHUB_TOKEN is not set; skipping apply PR mode work")
        result["status"] = "token_missing"
        return result

    selected = plan.get("selected", [])
    if not selected:
        log("No selected recommendations for apply mode; skipping PR")
        result["status"] = "no_selected_changes"
        return result

    repository = os.getenv("GITHUB_REPOSITORY", "khzaw/rangoonpulse").strip()
    base_branch = os.getenv("GITHUB_BASE_BRANCH", "master").strip()
    head_branch_hint = os.getenv("GITHUB_APPLY_HEAD_BRANCH", "tune/resource-advisor-apply").strip()
    commit_author_name = os.getenv("GITHUB_COMMIT_AUTHOR_NAME", "").strip()
    commit_author_email = os.getenv("GITHUB_COMMIT_AUTHOR_EMAIL", "").strip()
    result.update({"repository": repository, "base_branch": base_branch})

    if "/" not in repository:
        log(f"Invalid GITHUB_REPOSITORY: {repository}")
        result["status"] = "invalid_repository"
        return result

    pull_requests: list[dict] = []
    all_patched_paths: list[str] = []

    for release, release_items in group_selected_by_release(selected):
        head_branch = build_apply_branch_name(head_branch_hint, release_items)
        log(f"Using apply PR branch for {release}: {head_branch}")
        pr_entry = {
            "release": release,
            "selected_count": len(release_items),
            "head_branch": head_branch,
            "status": "unknown",
        }

        if not ensure_branch(repository, base_branch, head_branch, token):
            pr_entry["status"] = "branch_prepare_failed"
            pull_requests.append(pr_entry)
            continue

        changed = False
        changed_paths: list[str] = []

        grouped_paths: dict[str, list[dict]] = {}
        for item in release_items:
            grouped_paths.setdefault(item["path"], []).append(item)

        for path, path_items in grouped_paths.items():
            status, _sha, content = read_repo_file(repository, head_branch, path, token)
            if status != 200 or content is None:
                log(f"Skipping {path}; unable to fetch content")
                continue

            patched = content
            any_item_applied = False

            for item in path_items:
                patched, item_changed, reason = patch_app_template_resources(
                    content=patched,
                    container_name=item["container"],
                    req_cpu=item["recommended"]["requests"]["cpu"],
                    req_mem=item["recommended"]["requests"]["memory"],
                    lim_cpu=item["recommended"]["limits"]["cpu"],
                    lim_mem=item["recommended"]["limits"]["memory"],
                )
                if item_changed:
                    any_item_applied = True
                else:
                    log(
                        "No patch for "
                        f"{item['release']}:{item['container']} in {path} ({reason})"
                    )

            if not any_item_applied:
                continue

            file_changed = update_repo_file(
                repository=repository,
                branch=head_branch,
                path=path,
                content=patched,
                token=token,
                commit_message=build_apply_commit_message(release),
                author_name=commit_author_name,
                author_email=commit_author_email,
            )
            changed = file_changed or changed
            if file_changed:
                changed_paths.append(path)

        pr_entry["patched_paths"] = changed_paths
        all_patched_paths.extend(changed_paths)

        if not changed:
            log(f"No repository changes for apply mode on {release}; skipping PR")
            pr_entry["status"] = "no_repo_changes"
            pull_requests.append(pr_entry)
            continue

        title = build_apply_pr_title(release_items)
        pr_entry["title"] = title
        body = build_apply_pr_body(report, plan, release_items)

        pr_result = ensure_pull_request(
            repository=repository,
            token=token,
            head_branch=head_branch,
            base_branch=base_branch,
            title=title,
            body=body,
        )
        pr_entry["status"] = str(pr_result.get("status") or "unknown")
        if pr_result.get("number") is not None:
            pr_entry["pr_number"] = pr_result.get("number")
        if pr_result.get("url"):
            pr_entry["pr_url"] = pr_result.get("url")
        if pr_result.get("error"):
            pr_entry["error"] = pr_result.get("error")
        pull_requests.append(pr_entry)

    status_counts = count_by(pull_requests, "status")
    successful_statuses = {"created", "updated"}
    failure_statuses = {"branch_prepare_failed", "lookup_failed", "update_failed", "create_failed", "unknown"}
    successful_results = [item for item in pull_requests if str(item.get("status") or "") in successful_statuses]
    failed_results = [item for item in pull_requests if str(item.get("status") or "") in failure_statuses]

    if failed_results and successful_results:
        result["status"] = "partial_failure"
    elif failed_results:
        result["status"] = str(failed_results[0].get("status") or "failed")
    elif successful_results and len(status_counts) == 1:
        result["status"] = successful_results[0]["status"]
    elif successful_results:
        result["status"] = "created_or_updated"
    elif status_counts.get("no_repo_changes") == len(pull_requests):
        result["status"] = "no_repo_changes"
    else:
        result["status"] = "unknown"

    result["service_count"] = len(pull_requests)
    result["pr_count"] = len(successful_results)
    result["status_counts"] = status_counts
    result["patched_paths"] = all_patched_paths
    result["pull_requests"] = pull_requests
    if len(pull_requests) == 1:
        only = pull_requests[0]
        if only.get("head_branch"):
            result["head_branch"] = only.get("head_branch")
        if only.get("pr_url"):
            result["pr_url"] = only.get("pr_url")
        if only.get("pr_number") is not None:
            result["pr_number"] = only.get("pr_number")
        if only.get("error"):
            result["error"] = only.get("error")
    return result


def main() -> int:
    mode = os.getenv("MODE", "report").strip().lower() or "report"
    configmap_namespace = os.getenv("CONFIGMAP_NAMESPACE", "monitoring")
    configmap_name = os.getenv("CONFIGMAP_NAME", "resource-advisor-latest")

    log(f"Starting resource advisor in mode={mode}")
    report, report_md = build_report()
    apply_plan = None
    apply_plan_md = ""
    apply_execution = None

    if mode == "apply-pr":
        apply_plan, apply_plan_md = build_apply_plan(report)
        apply_execution = open_or_update_apply_pr(report, apply_plan)
        apply_plan["execution"] = apply_execution
        apply_plan_md = append_apply_execution_markdown(apply_plan_md, apply_execution)
        write_outputs(
            report,
            report_md,
            extras={
                "apply-plan.json": json.dumps(apply_plan, indent=2, sort_keys=True) + "\n",
                "apply-plan.md": apply_plan_md,
            },
        )
    else:
        write_outputs(report, report_md)

    kube = KubeClient()
    existing_data = kube.get_configmap_data(configmap_namespace, configmap_name)
    data = dict(existing_data)
    data.update(
        {
            "latest.json": json.dumps(report, indent=2, sort_keys=True),
            "latest.md": report_md,
            "lastRunAt": report.get("generated_at", ""),
            "mode": mode,
        }
    )
    if apply_plan is not None:
        data.update(
            {
                "apply-plan.json": json.dumps(apply_plan, indent=2, sort_keys=True),
                "apply-plan.md": apply_plan_md,
                "applyLastRunAt": str((apply_execution or {}).get("executed_at") or report.get("generated_at") or ""),
            }
        )
    kube.upsert_configmap(
        namespace=configmap_namespace,
        name=configmap_name,
        data=data,
    )

    if mode == "pr":
        log("Mode=pr is disabled. Reports are published to ConfigMap only.")

    log("Resource advisor run completed")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        log(f"Fatal error: {exc}")
        raise
