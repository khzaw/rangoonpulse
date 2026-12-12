#!/usr/bin/env python3
"""Check provisioned dashboards and exercise their PromQL against missing and duplicate inputs."""

import argparse
import json
import subprocess
import tempfile
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
MONITORING = ROOT / "infrastructure/monitoring"


def walk(panels):
    for panel in panels:
        yield panel
        yield from walk(panel.get("panels", []))


def dashboard_queries():
    """Read the actual panel targets, including queries behind collapsed rows."""
    settings = yaml.safe_load((ROOT / "flux/cluster-settings.yaml").read_text())["data"]
    resources = yaml.safe_load((MONITORING / "kustomization.yaml").read_text())["resources"]
    queries = {}
    dashboards = {}
    for path in MONITORING.glob("grafana-dashboard-*.yaml"):
        assert path.name in resources, path
        config = yaml.safe_load(path.read_text())
        uid = path.stem.removeprefix("grafana-dashboard-")
        board = json.loads(config["data"][uid + ".json"])
        assert board["uid"] == uid and uid not in dashboards
        dashboards[uid] = config["metadata"]["annotations"]["grafana_folder"]
        panels = list(walk(board["panels"]))
        assert len({p["id"] for p in panels}) == len(panels), uid
        for panel in panels:
            for target in panel.get("targets", []):
                if "expr" not in target:
                    assert target["rawSql"].startswith("SELECT "), uid
                    continue
                expr = target["expr"].replace("$__interval", "2m").replace("$__range", "1d")
                for name, value in settings.items():
                    expr = expr.replace("${" + name + "}", str(value))
                for var in board["templating"]["list"]:
                    expr = expr.replace("$" + var["name"], var["allValue"])
                key = (board["title"], panel["id"], target["refId"])
                assert key not in queries, key
                queries[key] = expr

    home = "homelab-control-room"
    grafana = yaml.safe_load((MONITORING / "helmrelease.yaml").read_text())["spec"]["values"]["grafana"]
    path = grafana["grafana.ini"]["dashboards"]["default_home_dashboard_path"]
    assert path == f"/tmp/dashboards/{dashboards[home]}/{home}.json"
    sidecar = grafana["sidecar"]["dashboards"]
    assert sidecar["folderAnnotation"] == "grafana_folder"
    assert sidecar["provider"]["foldersFromFilesStructure"] is True
    assert sidecar["annotations"]["grafana_folder"] == "Diagnostics"
    return queries


def source(metric, values="1x20"):
    return {"series": metric, "values": values}


def expect(expr, value, at="10m"):
    samples = [] if value is None else [{"labels": "{}", "value": value}]
    return {"expr": expr, "eval_time": at, "exp_samples": samples}


def cases(q):
    checks = [source('up{job="gatus",instance="server"}', "1x15 0x4")]
    for key, status, counter in [("ok", 1, "0+1x20"), ("failed", 0, "0+1x20"), ("frozen", 1, "5x20")]:
        labels = f'{{job="gatus",instance="server",key="{key}",name="{key}"}}'
        checks.append(source("gatus_results_endpoint_success" + labels, f"{status}x20"))
        checks.append(source("gatus_results_total" + labels, counter))
    yield {
        "name": "A frozen gauge is stale and a failed collector leaves the count unknown",
        "input_series": checks,
        "promql_expr_test": [
            expect(q["Control Room", 1, "A"], 1),
            expect(q["Control Room", 1, "B"], 2),
            expect(q["Control Room", 1, "B"], None, "18m"),
        ],
    }

    routers = [
        source('up{job="kube-state-metrics"}', "1x15 0x4"),
        source('kube_node_status_condition{condition="Ready",status="true",node="pi"}', "1x10 0x9"),
    ]
    for pod in ("ts-homelab-dns-backup-test-0", "ts-homelab-subnet-router-test-0"):
        labels = f'namespace="tailscale",pod="{pod}"'
        routers.append(source('kube_pod_info{' + labels + ',node="pi"}'))
        routers.append(source('kube_pod_status_ready{' + labels + ',condition="true"}'))
    yield {
        "name": "Colocated routers lose redundancy even before their shared node goes down",
        "input_series": routers,
        "promql_expr_test": [
            expect(q["Access", 1, "B"], 2),
            expect(q["Access", 1, "C"], 1),
            expect(q["Access", 1, "B"], 0, "13m"),
            expect(q["Access", 1, "C"], None, "18m"),
        ],
    }
    yield {
        "name": "Only the active certificate state counts, and an absent scrape is unknown",
        "input_series": [
            source('up{job="cert-manager"}', "1x15 0x4"),
            source('certmanager_certificate_ready_status{name="first",condition="True"}'),
            source('certmanager_certificate_ready_status{name="first",condition="False"}', "0x20"),
            source('certmanager_certificate_ready_status{name="second",condition="True"}', "1x11 0x8"),
            source('certmanager_certificate_ready_status{name="second",condition="False"}', "0x11 1x8"),
        ],
        "promql_expr_test": [
            expect(q["Access", 3, "A"], 0),
            expect(q["Access", 3, "A"], 1, "14m"),
            expect(q["Access", 3, "A"], None, "18m"),
        ],
    }

    pvc = 'namespace="default",persistentvolumeclaim="media"'
    dataset = '{persistentvolume="pv",namespace="democratic-csi",exported_namespace="default"}'
    readings = [
        source('kube_persistentvolumeclaim_info{' + pvc + ',volumename="pv",storageclass="truenas-nfs"}', "1x40"),
        source("truenas_pvc_dataset_scrape_success" + dataset, "1x40"),
        source("truenas_pvc_dataset_last_scrape_timestamp_seconds" + dataset, "0x40"),
        source("truenas_pvc_dataset_used_bytes" + dataset, "94x40"),
        source("truenas_pvc_dataset_capacity_bytes" + dataset, "100x40"),
        source("truenas_pvc_dataset_available_bytes" + dataset, "6x40"),
    ]
    for node in ("main", "pi"):
        for metric, value in [("used", 91), ("capacity", 100), ("available", 9)]:
            readings.append(source("kubelet_volume_stats_" + metric + "_bytes{" + pvc + ',node="' + node + '"}',
                                   f"{value}x10 stale"))
    yield {
        "name": "Count a mounted claim once, fall back by PV, then expire the NAS sample",
        "input_series": readings,
        "promql_expr_test": [
            expect(q["Storage", 1, "C"], 1),
            expect('max(homelab:pvc_used_bytes)', 91),
            expect('max(homelab:pvc_used_bytes{namespace="default"})', 94, "20m"),
            expect('max(homelab:pvc_available_bytes{namespace="default"})', 6, "20m"),
            expect(q["Storage", 1, "C"], 1, "20m"),
            expect(q["Storage", 1, "B"], 1, "32m"),
            expect(q["Storage", 1, "C"], None, "32m"),
        ],
    }
    local = '{namespace="default",persistentvolumeclaim="cache",volumename="pv",'
    yield {
        "name": "Ignore an orphan directory and expire a stalled local disk walk",
        "input_series": [
            source("kube_persistentvolumeclaim_info" + local + 'storageclass="local-path"}', "1x100"),
            source("local_path_pvc_used_bytes" + local + 'node="pi"}', "40x100"),
            source("local_path_pvc_used_bytes" + local.replace('"pv"', '"old"') + 'node="pi"}', "99x100"),
            source('local_path_pvc_exporter_last_run_timestamp_seconds{node="pi"}', "60x100"),
        ],
        "promql_expr_test": [
            expect("max(homelab:pvc_used_bytes)", 40, "80m"),
            expect("max(homelab:pvc_used_bytes)", None, "94m"),
        ],
    }


def forecast_case(q):
    """One growing claim, one shrinking since yesterday, one resized this week."""
    series = []
    for name, used, capacity in [
        ("growing", "0+1x168", "200x168"),
        ("shrinking", "0+1x144 130x23", "200x168"),
        ("resized", "0+1x168", "160x99 200x68"),
    ]:
        labels = f'{{namespace="default",persistentvolumeclaim="{name}",storageclass="local-path"}}'
        series.append(source("homelab:pvc_used_bytes" + labels, used))
        series.append(source("homelab:pvc_capacity_bytes" + labels, capacity))
    return {
        "name": "Count growing claims with stable capacity instead of summing projected bytes",
        "interval": "1h",
        "input_series": series,
        "promql_expr_test": [expect(q["Storage", 2, "A"], 1, "168h")],
    }


def run(promtool):
    queries = dashboard_queries()
    expressions = [{"record": f"dashboard:query_{i}", "expr": expr} for i, expr in enumerate(queries.values())]
    rules = yaml.safe_load((MONITORING / "prometheusrule-homelab-ops-dashboards.yaml").read_text())["spec"]
    with tempfile.TemporaryDirectory(prefix="dashboard-tests-") as directory:
        path = Path(directory)
        (path / "panels.yaml").write_text(yaml.safe_dump({"groups": [{"name": "panels", "rules": expressions}]}))
        subprocess.run([promtool, "check", "rules", "panels.yaml"], cwd=path, check=True)
        (path / "rules.yaml").write_text(yaml.safe_dump(rules))
        tests = {"rule_files": ["rules.yaml"], "evaluation_interval": "1m", "tests": list(cases(queries))}
        (path / "tests.yaml").write_text(yaml.safe_dump(tests))
        forecast = {"evaluation_interval": "1h", "tests": [forecast_case(queries)]}
        (path / "forecast.yaml").write_text(yaml.safe_dump(forecast))
        subprocess.run([promtool, "test", "rules", "tests.yaml", "forecast.yaml"], cwd=path, check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--promtool", default="promtool")
    run(parser.parse_args().promtool)
