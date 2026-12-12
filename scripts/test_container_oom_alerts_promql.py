#!/usr/bin/env python3
"""Exercise the container OOM-kill alert with promtool."""

import argparse
import json
from pathlib import Path
import re
import subprocess
import tempfile

import yaml


ROOT = Path(__file__).resolve().parents[1]
RULES = ROOT / "infrastructure/monitoring/prometheusrule-container-oom.yaml"
ALERT = "ContainerOOMKilled"
COMICARR = dict(namespace="default", pod="comicarr-64b9dcc49c-qtkks", container="main")
SABNZBD = dict(namespace="default", pod="sabnzbd-d99f8659b-4mxhb", container="main")
KROKI_BPMN = dict(namespace="default", pod="kroki-5dfbbf866b-bx9q5", container="bpmn")
KROKI_EXCALIDRAW = dict(namespace="default", pod="kroki-5dfbbf866b-bx9q5", container="excalidraw")
OLD_KSM = "10.244.1.10:8080"
NEW_KSM = "10.244.1.11:8080"


def series(name, labels, values):
    selector = ",".join(f"{key}={json.dumps(value)}" for key, value in labels.items())
    return {"series": f"{name}{{{selector}}}", "values": values}


def scraped(container, instance):
    return dict(job="kube-state-metrics", service="kube-prometheus-stack-kube-state-metrics",
                endpoint="http", instance=instance, uid="6bcf6aee", **container)


def restarts(container, values, instance=OLD_KSM):
    """The restart counter as kube-state-metrics exposes it; one sample per minute."""
    return series("kube_pod_container_status_restarts_total", scraped(container, instance), values)


def last_reason(container, reason, values, instance=OLD_KSM):
    """The last-terminated reason: a series of 1 for the current reason, absent before any exit."""
    return series("kube_pod_container_status_last_terminated_reason",
                  {**scraped(container, instance), "reason": reason}, values)


def rules():
    return yaml.safe_load(RULES.read_text())["spec"]["groups"]


def killed(container):
    rule = next(r for g in rules() for r in g["rules"] if r.get("alert") == ALERT)

    def render(text):
        return re.sub(r"{{ \$labels\.(\w+) }}", lambda m: container[m.group(1)], text)

    return {
        "exp_labels": {**container, **rule["labels"]},
        "exp_annotations": {key: render(text) for key, text in rule["annotations"].items()},
    }


def case(name, inputs, checks):
    return {
        "name": name,
        "interval": "1m",
        "input_series": inputs,
        "alert_rule_test": [{"eval_time": at, "alertname": ALERT, "exp_alerts": alerts}
                            for at, alerts in checks],
    }


def quiet(*times):
    return [(at, []) for at in times]


def run(promtool):
    tests = [
        case("a container that never restarts does not alert",
             [restarts(COMICARR, "0x180")], quiet("5m", "60m", "180m")),
        case("an OOM kill alerts at the next evaluation and clears an hour later",
             [restarts(COMICARR, "0x9 1x170"), last_reason(COMICARR, "OOMKilled", "_x10 1x170")], [
                 ("9m", []),
                 ("10m", [killed(COMICARR)]),
                 ("68m", [killed(COMICARR)]),
                 ("69m", []),
                 ("180m", []),
             ]),
        case("a restart for another reason does not alert",
             [restarts(COMICARR, "0x9 1x170"), last_reason(COMICARR, "Error", "_x10 1x170")],
             quiet("10m", "11m", "30m", "70m")),
        case("an old OOM kill does not alert while the container keeps running",
             [restarts(COMICARR, "3x180"), last_reason(COMICARR, "OOMKilled", "1x180")],
             quiet("1m", "59m", "61m", "180m")),
        case("a later restart for another reason does not alert",
             [restarts(COMICARR, "1x99 2x80"),
              last_reason(COMICARR, "OOMKilled", "1x99 stale"),
              last_reason(COMICARR, "Error", "_x100 1x80")],
             quiet("99m", "100m", "101m", "130m")),
        case("a second kill within the hour keeps the same alert firing",
             [restarts(COMICARR, "0x9 1x29 2x140"), last_reason(COMICARR, "OOMKilled", "_x10 1x170")], [
                 ("10m", [killed(COMICARR)]),
                 ("40m", [killed(COMICARR)]),
                 ("69m", [killed(COMICARR)]),
                 ("98m", [killed(COMICARR)]),
                 ("99m", []),
             ]),
        case("each killed container alerts on its own",
             [restarts(COMICARR, "0x9 1x170"), last_reason(COMICARR, "OOMKilled", "_x10 1x170"),
              restarts(SABNZBD, "0x19 1x160"), last_reason(SABNZBD, "OOMKilled", "_x20 1x160")], [
                 ("15m", [killed(COMICARR)]),
                 ("20m", [killed(COMICARR), killed(SABNZBD)]),
                 ("70m", [killed(SABNZBD)]),
                 ("79m", []),
             ]),
        case("another container's old OOM kill does not make a plain restart alert",
             [restarts(COMICARR, "0x9 1x170"), last_reason(COMICARR, "Error", "_x10 1x170"),
              restarts(SABNZBD, "2x180"), last_reason(SABNZBD, "OOMKilled", "1x180"),
              restarts(KROKI_BPMN, "0x9 1x170"), last_reason(KROKI_BPMN, "Error", "_x10 1x170"),
              restarts(KROKI_EXCALIDRAW, "1x180"), last_reason(KROKI_EXCALIDRAW, "OOMKilled", "1x180")],
             quiet("10m", "11m", "30m", "70m")),
        case("only the killed container of a pod alerts",
             [restarts(KROKI_BPMN, "0x9 1x170"), last_reason(KROKI_BPMN, "OOMKilled", "_x10 1x170"),
              restarts(KROKI_EXCALIDRAW, "0x9 1x170"), last_reason(KROKI_EXCALIDRAW, "Error", "_x10 1x170")], [
                 ("10m", [killed(KROKI_BPMN)]),
                 ("69m", []),
             ]),
        case("kube-state-metrics moving to a new pod does not alert for an old kill",
             [restarts(COMICARR, "3x29 stale"), last_reason(COMICARR, "OOMKilled", "1x29 stale"),
              restarts(COMICARR, "_x30 3x150", instance=NEW_KSM),
              last_reason(COMICARR, "OOMKilled", "_x30 1x150", instance=NEW_KSM)],
             quiet("29m", "30m", "31m", "60m", "95m")),
        case("a kill after kube-state-metrics moved still alerts",
             [restarts(COMICARR, "0x29 stale"),
              restarts(COMICARR, "_x30 0x19 1x130", instance=NEW_KSM),
              last_reason(COMICARR, "OOMKilled", "_x50 1x130", instance=NEW_KSM)], [
                 ("49m", []),
                 ("50m", [killed(COMICARR)]),
                 ("109m", []),
             ]),
    ]
    with tempfile.TemporaryDirectory(prefix="container-oom-alert-tests-") as directory:
        folder = Path(directory)
        (folder / "rules.yaml").write_text(yaml.safe_dump({"groups": rules()}))
        path = folder / "tests.yaml"
        path.write_text(yaml.safe_dump({
            "rule_files": ["rules.yaml"], "evaluation_interval": "1m", "tests": tests,
        }))
        subprocess.run([promtool, "check", "rules", str(folder / "rules.yaml")], check=True)
        subprocess.run([promtool, "test", "rules", str(path)], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--promtool", default="promtool")
    run(parser.parse_args().promtool)
