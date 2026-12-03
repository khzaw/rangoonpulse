#!/usr/bin/env python3
"""Read, set, or check deploy/tracerr replicas with the Job's narrowly scoped service account.

Usage: tracerr_scale.py replicas | set <count> | ready <count>
"""

import json
import os
import ssl
import sys
import urllib.error
import urllib.request

ACCOUNT = "/var/run/secrets/kubernetes.io/serviceaccount"
DEPLOYMENT = "tracerr"
FIELD_MANAGER = "tracearr-timescaledb-update"


def request(subresource="", method="GET", body=None):
    host = os.environ["KUBERNETES_SERVICE_HOST"]
    if ":" in host:
        host = f"[{host}]"
    port = os.environ.get("KUBERNETES_SERVICE_PORT", "443")
    with open(f"{ACCOUNT}/namespace", encoding="utf-8") as handle:
        namespace = handle.read().strip()
    with open(f"{ACCOUNT}/token", encoding="utf-8") as handle:
        token = handle.read().strip()
    url = f"https://{host}:{port}/apis/apps/v1/namespaces/{namespace}/deployments/{DEPLOYMENT}{subresource}"
    if method == "PATCH":
        url += f"?fieldManager={FIELD_MANAGER}"
    call = urllib.request.Request(
        url,
        method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
            "Content-Type": "application/merge-patch+json",
        },
    )
    context = ssl.create_default_context(cafile=f"{ACCOUNT}/ca.crt")
    with urllib.request.urlopen(call, context=context, timeout=20) as response:
        return json.load(response)


def main(args):
    if args == ["replicas"]:
        print(request("/scale")["spec"].get("replicas", 0))
        return 0
    if len(args) == 2 and args[0] == "set" and args[1].isdigit():
        scale = request("/scale", "PATCH", {"spec": {"replicas": int(args[1])}})
        print(f"deploy/{DEPLOYMENT} scaled to {scale['spec'].get('replicas', 0)}")
        return 0
    if len(args) == 2 and args[0] == "ready" and args[1].isdigit():
        deployment = request()
        status = deployment.get("status", {})
        wanted = int(args[1])
        ready = (
            status.get("observedGeneration", 0) >= deployment["metadata"]["generation"]
            and status.get("updatedReplicas", 0) >= wanted
            and status.get("availableReplicas", 0) >= wanted
        )
        print(f"deploy/{DEPLOYMENT}: {status.get('availableReplicas', 0)}/{wanted} available")
        return 0 if ready else 1
    print(__doc__.strip(), file=sys.stderr)
    return 2


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except (OSError, KeyError, ValueError, urllib.error.URLError) as error:
        print(f"Kubernetes API call for deploy/{DEPLOYMENT} failed: {error}", file=sys.stderr)
        sys.exit(1)
