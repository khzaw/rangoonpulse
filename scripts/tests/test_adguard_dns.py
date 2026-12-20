"""Check DNS policy normalization preserves unrelated persistent config."""

import os
from pathlib import Path
import subprocess
import tempfile
import unittest

import yaml


ROOT = Path(__file__).resolve().parents[2]
SETTINGS = yaml.safe_load((ROOT / "flux/cluster-settings.yaml").read_text())["data"]
UPSTREAM_IPS = SETTINGS["DNS_UPSTREAM_IPS"]
UPSTREAM_URLS = [f"https://{ip}/dns-query" for ip in UPSTREAM_IPS.split()]


def startup(instance):
    manifest = yaml.safe_load(
        (ROOT / "apps/adguard" / instance / "helmrelease.yaml").read_text()
    )
    script = manifest["spec"]["values"]["controllers"]["main"]["containers"]["main"]["args"][0]
    for key in ("DNS_UPSTREAM_IPS", "BASE_DOMAIN", "INGRESS_VIP"):
        script = script.replace("${" + key + "}", SETTINGS[key])
    return script


class AdGuardDNSTests(unittest.TestCase):
    def test_dashboard_rewrite_is_exact_and_preserves_other_rules(self):
        prefix = f"|rangoonpulse.{SETTINGS['BASE_DOMAIN']}^$dnsrewrite="
        rule = prefix + SETTINGS["INGRESS_VIP"]
        existing = f"""user_rules:
  - '@@||example.com^'
  - '{prefix}192.0.2.1'
  - '|other.example^$dnsrewrite=192.0.2.2'
filters: []
"""
        for instance in ("primary", "secondary"):
            block = startup(instance).split("# Keep Dynacat on private ingress", 1)[1]
            block = block.split("\n", 1)[1].split("# Keep the LG", 1)[0]
            for config in ("filters: []\n", "filters: []\nuser_rules: []\n", existing):
                with self.subTest(instance=instance, config=config), tempfile.TemporaryDirectory() as directory:
                    conf = Path(directory) / "conf"
                    conf.mkdir()
                    path = conf / "AdGuardHome.yaml"
                    path.write_text(config)
                    expected = [rule]
                    if config == existing:
                        expected += ["@@||example.com^", "|other.example^$dnsrewrite=192.0.2.2"]
                    for _ in range(2):
                        subprocess.run(
                            ["sh", "-eu", "-c", block],
                            env=dict(os.environ, DATA=directory, CFG=str(path)),
                            check=True,
                        )
                        self.assertEqual(yaml.safe_load(path.read_text()), {"user_rules": expected, "filters": []})

    def normalize_retention(self, config: str, instance: str) -> str:
        script = startup(instance)
        subprocess.run(["sh", "-n"], input=script, text=True, check=True)
        block = script.split("# Rotate query logs weekly", 1)[1]
        block = block.split("\n", 1)[1].split("# Keep ", 1)[0]
        with tempfile.TemporaryDirectory() as directory:
            conf = Path(directory) / "conf"
            conf.mkdir()
            path = conf / "AdGuardHome.yaml"
            path.write_text(config)
            subprocess.run(
                ["sh", "-eu", "-c", block],
                env=dict(os.environ, DATA=directory, CFG=str(path)),
                check=True,
                capture_output=True,
                text=True,
            )
            self.assertEqual(list(conf.iterdir()), [path], "Temporary config file leaked")
            return path.read_text()

    def test_retention_preserves_other_runtime_settings_and_is_idempotent(self):
        config = """querylog:
  interval: 30d
  enabled: true
  file_enabled: true
  ignored:
    - noisy.example
  size_memory: 1000
statistics:
  interval: 30d
  enabled: true
  ignored: []
dns:
  upstream_dns:
    - https://1.1.1.1/dns-query
filters: []
user_rules:
  - '@@||example.com^'
"""
        expected = yaml.safe_load(config)
        expected["querylog"]["interval"] = "7d"
        for instance in ("primary", "secondary"):
            with self.subTest(instance=instance):
                result = self.normalize_retention(config, instance)
                self.assertEqual(yaml.safe_load(result), expected)
                self.assertEqual(self.normalize_retention(result, instance), result)

    def test_retention_inserts_missing_intervals_and_sections(self):
        for config in (
            "dns:\n  port: 53\n",
            "querylog:\n  enabled: false\nstatistics:\n  enabled: true\n",
            "querylog: {}\nstatistics: {}\n",
            "statistics:\n  interval: 7d\n",
        ):
            for instance in ("primary", "secondary"):
                with self.subTest(config=config, instance=instance):
                    expected = yaml.safe_load(config)
                    expected.setdefault("querylog", {})["interval"] = "7d"
                    expected.setdefault("statistics", {})["interval"] = "30d"
                    result = self.normalize_retention(config, instance)
                    self.assertEqual(yaml.safe_load(result), expected)
                    self.assertEqual(self.normalize_retention(result, instance), result)

    def normalize(self, config, instance="primary"):
        script = startup(instance)
        subprocess.run(["sh", "-n"], input=script, text=True, check=True)
        block = script.split("# Keep default resolvers", 1)[1]
        block = block.split("\n", 1)[1].split("# Keep DHCP disabled", 1)[0]
        with tempfile.TemporaryDirectory() as directory:
            conf = Path(directory) / "conf"
            conf.mkdir()
            path = conf / "AdGuardHome.yaml"
            path.write_text(config)
            subprocess.run(
                ["sh", "-eu", "-c", block],
                env=dict(os.environ, DATA=directory, CFG=str(path)),
                check=True,
                capture_output=True,
                text=True,
            )
            self.assertEqual(list(conf.iterdir()), [path], "Temporary config file leaked")
            return path.read_text()

    def test_coredns_uses_the_same_ordered_ips(self):
        corefile = yaml.safe_load(
            (ROOT / "infrastructure/dns-reliability/coredns-configmap.yaml").read_text()
        )["data"]["Corefile"]
        self.assertIn("forward . ${DNS_UPSTREAM_IPS} {", corefile)
        self.assertEqual(UPSTREAM_IPS.split(), ["1.1.1.2", "1.1.1.1", "1.0.0.1", "8.8.8.8"])

    def test_replaces_defaults_but_preserves_domain_routes_and_other_settings(self):
        config = """dns:
  ratelimit: 20
  upstream_dns:
    - 1.1.1.2
    - 1.1.1.1
    - 1.0.0.1
    - https://1.0.0.2/dns-query
    - 9.9.9.9
    - '[/internal.example/]1.1.1.1'
    - tls://1.1.1.1
    - "udp://1.0.0.1:53"
    - "[//]192.0.2.1"
  bootstrap_dns:
    - 1.1.1.1
  upstream_mode: fastest_addr
filters: []
user_rules:
  - '@@||example.com^'
clients:
  persistent:
    - name: custom
      upstreams:
        - 1.1.1.1
"""
        expected = yaml.safe_load(config)
        expected["dns"]["ratelimit"] = 0
        expected["dns"]["upstream_dns"] = UPSTREAM_URLS + [
            "[/internal.example/]1.1.1.1",
            "[//]192.0.2.1",
        ]
        for instance in ("primary", "secondary"):
            with self.subTest(instance=instance):
                result = self.normalize(config, instance)
                self.assertEqual(yaml.safe_load(result), expected)
                self.assertEqual(self.normalize(result, instance), result)

    def test_inserts_defaults_when_upstreams_are_empty_or_missing(self):
        for config in ("dns:\n  upstream_dns: []\nfilters: []\n", "dns:\n  port: 53\n"):
            for instance in ("primary", "secondary"):
                with self.subTest(config=config, instance=instance):
                    expected = yaml.safe_load(config)
                    expected["dns"]["ratelimit"] = 0
                    expected["dns"]["upstream_dns"] = UPSTREAM_URLS
                    result = self.normalize(config, instance)
                    self.assertEqual(yaml.safe_load(result), expected)
                    self.assertEqual(self.normalize(result, instance), result)

    def test_both_seeded_resolvers_use_https(self):
        for instance in ("primary", "secondary"):
            with self.subTest(instance=instance), tempfile.TemporaryDirectory() as directory:
                script = startup(instance)
                seed = 'if [ ! -f "$CFG" ]; then' + script.split('if [ ! -f "$CFG" ]; then', 1)[1]
                seed = seed.split("# Keep key DNS performance settings", 1)[0]
                path = Path(directory) / "AdGuardHome.yaml"
                subprocess.run(["sh", "-eu", "-c", seed], env=dict(os.environ, CFG=str(path)), check=True)
                seeded = yaml.safe_load(self.normalize(path.read_text(), instance))
                self.assertEqual(seeded["querylog"]["interval"], "7d")
                self.assertEqual(seeded["statistics"]["interval"], "30d")
                dns = seeded["dns"]
                self.assertEqual(dns["upstream_dns"], UPSTREAM_URLS)
                self.assertEqual(dns["upstream_mode"], "parallel")
                self.assertEqual(dns["ratelimit"], 0)

    def test_performance_settings_enforce_parallel_upstream_mode(self):
        config = "http:\n  address: 0.0.0.0:3000\ndns:\n  upstream_mode: fastest_addr\n  fastest_timeout: 2s\n"
        for instance in ("primary", "secondary"):
            with self.subTest(instance=instance), tempfile.TemporaryDirectory() as directory:
                script = startup(instance)
                perf = script.split("# Keep key DNS performance settings", 1)[1]
                perf = perf.split("\n", 1)[1].split("# Rotate query logs weekly", 1)[0]
                path = Path(directory) / "AdGuardHome.yaml"
                path.write_text(config)
                subprocess.run(
                    ["sh", "-eu", "-c", perf],
                    env=dict(os.environ, CFG=str(path)),
                    check=True,
                )
                updated = yaml.safe_load(path.read_text())
                self.assertEqual(updated["http"]["address"], "0.0.0.0:80")
                self.assertEqual(updated["dns"]["upstream_mode"], "parallel")
                self.assertEqual(updated["dns"]["fastest_timeout"], "1s")


if __name__ == "__main__":
    unittest.main()
