"""Check the distribution header Renovate reads and the manifest operators apply."""

from pathlib import Path
import re
import subprocess
import unittest

import yaml


ROOT = Path(__file__).resolve().parents[2]
CONTROLLERS = ROOT / "flux/flux-system/controllers"
CPU = {
    "source-controller": "20m",
    "kustomize-controller": "20m",
    "helm-controller": "20m",
    "notification-controller": "10m",
    "image-reflector-controller": "50m",
    "image-automation-controller": "10m",
}


class FluxControllerTests(unittest.TestCase):
    def test_controller_rollout_stays_manual(self):
        root = subprocess.check_output(["kubectl", "kustomize", ROOT / "flux"])
        for obj in yaml.safe_load_all(root):
            if obj["kind"] == "Deployment":
                self.assertNotIn(obj["metadata"]["name"], CPU)
            if obj["kind"] == "Kustomization":
                path = (ROOT / obj["spec"]["path"]).resolve()
                self.assertFalse(path.is_relative_to(CONTROLLERS.parent), path)

    def test_controller_render(self):
        # Renovate reads Components only when it immediately follows Flux Version.
        manifest = (CONTROLLERS / "gotk-components.yaml").read_text()
        header = re.search(r"^# Flux Version: (v\d+\.\d+\.\d+)\n# Components: ([a-z,-]+)$", manifest, re.M)
        self.assertIsNotNone(header, "Keep the two generated Flux headers together")
        self.assertCountEqual(header[2].split(","), CPU.keys())

        rendered = subprocess.check_output(["kubectl", "kustomize", CONTROLLERS])
        requests = {}
        for obj in yaml.safe_load_all(rendered):
            name = obj["metadata"]["name"]
            self.assertNotIn(obj["kind"], {"GitRepository", "Kustomization"}, "Keep gotk-sync separate")
            self.assertEqual(obj["metadata"]["labels"]["app.kubernetes.io/version"], header[1], name)
            if obj["kind"] == "Deployment":
                manager, = obj["spec"]["template"]["spec"]["containers"]
                self.assertEqual(manager["name"], "manager", name)
                requests[name] = manager["resources"]["requests"]["cpu"]
        self.assertEqual(requests, CPU)
