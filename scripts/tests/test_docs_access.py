"""Guard the public docs path on the private dashboard's hostname."""

from fnmatch import fnmatchcase
from pathlib import Path
import re
import unittest

import yaml


ROOT = Path(__file__).resolve().parents[2]
EDGE = ROOT / "infrastructure/public-edge"
HOST = "rangoonpulse.${BASE_DOMAIN}"
DNS = "external-dns.alpha.kubernetes.io/"


class DocsAccessTests(unittest.TestCase):
    def test_tunnel_exposes_only_the_docs_service_under_docs(self):
        values = yaml.safe_load((EDGE / "helmrelease.yaml").read_text())["spec"]["values"]
        config = values["configMaps"]["config"]["data"]["config.yaml"]
        rules = yaml.safe_load(config)["ingress"]

        def origin(path):
            for rule in rules:
                if fnmatchcase(HOST, rule.get("hostname", "*")) and re.search(rule.get("path", ""), path):
                    return rule["service"]

        for path in ("/docs", "/docs/", "/docs/networking/", "/docs/pagefind/pagefind.js"):
            self.assertEqual(origin(path), "http://docs.default.svc.cluster.local:8080", path)
        for path in ("/", "/api/healthz", "/media", "/healthz", "/docs-other", "/other/docs/"):
            self.assertEqual(origin(path), "http_status:404", path)

    def test_public_edge_alone_owns_dns(self):
        services = yaml.safe_load_all((EDGE / "share-hosts-cname.yaml").read_text())
        owners = [svc for svc in services if svc["metadata"]["annotations"].get(DNS + "hostname") == HOST]
        self.assertEqual(len(owners), 1)
        self.assertEqual(owners[0]["metadata"]["annotations"][DNS + "cloudflare-proxied"], "true")
        self.assertTrue(owners[0]["spec"]["externalName"].endswith(".cfargotunnel.com"))
        for app in ("docs", "dynacat"):
            release = yaml.safe_load((ROOT / "apps" / app / "helmrelease.yaml").read_text())
            ingress = release["spec"]["values"]["ingress"]["main"]
            self.assertEqual(ingress["hosts"][0]["host"], HOST)
            self.assertNotIn(DNS + "hostname", ingress.get("annotations", {}))
