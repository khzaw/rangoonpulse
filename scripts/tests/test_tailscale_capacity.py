"""Connector CPU accounting verifies upstream proxy/sts contract, profiles, init containers and live identity."""

import copy
import sys
from pathlib import Path
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parents[1]))
import check_git_capacity as ci
import tailscale_capacity as tc


SAMPLE_PROXY_YAML = """
apiVersion: apps/v1
kind: StatefulSet
metadata: {}
spec:
  replicas: 1
  template:
    spec:
      initContainers:
        - name: sysctler
          securityContext:
            privileged: true
      containers:
        - name: tailscale
          resources:
            requests:
              cpu: 1m
              memory: 1Mi
"""

SAMPLE_STS_GO = """
package main

const mainContainerName = "tailscale"

//go:embed deploy/manifests/proxy.yaml
var proxyYaml []byte

func (r *tailscaleSTSReconciler) reconcileSTS(ctx context.Context, logger *zap.SugaredLogger, sts *tailscaleSTSConfig, headlessSvc *corev1.Service, proxySecrets []string) (*appsv1.StatefulSet, error) {
\tvar ss appsv1.StatefulSet
\tif err := yaml.Unmarshal(proxyYaml, &ss); err != nil {
\t\treturn nil, err
\t}
\tfor i := range ss.Spec.Template.Spec.InitContainers {
\t\tc := &ss.Spec.Template.Spec.InitContainers[i]
\t\tif c.Name == "sysctler" {
\t\t\tc.Image = r.proxyImage
\t\t}
\t}
\tpod := &ss.Spec.Template
\tcontainer := &pod.Spec.Containers[0]
\tcontainer.Image = r.proxyImage
\tif sts.Replicas > 0 {
\t\tss.Spec.Replicas = new(sts.Replicas)
\t}
\tif sts.ProxyClassName != "" {
\t\tss = applyProxyClassToStatefulSet(sts.ProxyClass, ss, sts, logger)
\t}
\treturn createOrUpdate(ctx, r.Client, r.operatorNamespace, ss, updateSS)
}

func applyProxyClassToStatefulSet(pc *tsapi.ProxyClass, ss *appsv1.StatefulSet, stsCfg *tailscaleSTSConfig, logger *zap.SugaredLogger) *appsv1.StatefulSet {
\tenableEndpoints(ss, false, false)
\twantsPod := pc.Spec.StatefulSet.Pod
\tss.Spec.Template.Spec.NodeName = wantsPod.NodeName
\tss.Spec.Template.Spec.NodeSelector = wantsPod.NodeSelector
\tss.Spec.Template.Spec.Affinity = wantsPod.Affinity
\tss.Spec.Template.Spec.Tolerations = wantsPod.Tolerations
\tupdateContainer := func(overlay *tsapi.Container, base corev1.Container) corev1.Container {
\t\tif len(overlay.Resources.Requests) > 0 {
\t\t\tbase.Resources.Requests = overlay.Resources.Requests
\t\t}
\t\tif len(overlay.Resources.Limits) > 0 {
\t\t\tbase.Resources.Limits = overlay.Resources.Limits
\t\t}
\t\tif len(overlay.Resources.Claims) > 0 {
\t\t\tbase.Resources.Limits = overlay.Resources.Limits
\t\t}
\t\treturn base
\t}
\tfor i, c := range ss.Spec.Template.Spec.Containers {
\t\tif isMainContainer(&c) {
\t\t\tss.Spec.Template.Spec.Containers[i] = updateContainer(wantsPod.TailscaleContainer, ss.Spec.Template.Spec.Containers[i])
\t\t\tbreak
\t\t}
\t}
\tif initContainers := ss.Spec.Template.Spec.InitContainers; len(initContainers) > 0 {
\t\tfor i, c := range initContainers {
\t\t\tif c.Name == "sysctler" {
\t\t\t\tss.Spec.Template.Spec.InitContainers[i] = updateContainer(wantsPod.TailscaleInitContainer, initContainers[i])
\t\t\t\tbreak
\t\t\t}
\t\t}
\t}
\treturn ss
}

func enableEndpoints(ss *appsv1.StatefulSet, metrics, debug bool) {
\tfor i, c := range ss.Spec.Template.Spec.Containers {
\t\tif isMainContainer(&c) {
\t\t\tss.Spec.Template.Spec.Containers[i].Env = append(ss.Spec.Template.Spec.Containers[i].Env, corev1.EnvVar{Name: "TS_ENABLE_METRICS", Value: "true"})
\t\t}
\t}
}
"""


class ConnectorCapacityTests(unittest.TestCase):
    def setUp(self):
        self.connector = {'apiVersion': 'tailscale.com/v1alpha1', 'kind': 'Connector',
                          'metadata': {'name': 'dns'}, 'spec': {'subnetRouter': {'advertiseRoutes': ['10.0.0.233/32']}}}
        self.repo = {'kind': 'HelmRepository', 'metadata': {'name': 'tailscale-charts', 'namespace': 'flux-system'},
                     'spec': {'url': 'https://pkgs.tailscale.com/helmcharts'}}
        self.operator = {'kind': 'HelmRelease', 'metadata': {'name': 'tailscale-operator', 'namespace': 'tailscale'},
                         'spec': {'chart': {'spec': {
                             'chart': 'tailscale-operator',
                             'version': '1.106.4',
                             'sourceRef': {'kind': 'HelmRepository', 'name': 'tailscale-charts', 'namespace': 'flux-system'},
                         }}}}
        self.objects = {ci.capacity.key(o): o for o in [self.connector, self.operator, self.repo]}
        self.fetch = lambda version: (SAMPLE_PROXY_YAML, SAMPLE_STS_GO)

    def add_profile(self, pod):
        self.connector['spec']['proxyClass'] = 'dns'
        self.objects[('ProxyClass', 'default', 'dns')] = {
            'kind': 'ProxyClass', 'metadata': {'name': 'dns'}, 'spec': {'statefulSet': {'pod': pod}},
        }

    def test_upstream_defaults_and_profile_only_changes_are_counted(self):
        with patch.object(tc, 'fetch_upstream', side_effect=self.fetch):
            before = copy.deepcopy(self.objects)
            self.assertEqual(ci.capacity.cpu(tc.render(before)[0]), 1)
            self.add_profile({'nodeSelector': {'kubernetes.io/hostname': 'main'},
                              'tailscaleContainer': {'resources': {'requests': {'cpu': '100m', 'memory': '128Mi'}}}})
            changed = ci.changed_workloads(before, self.objects)
            self.assertEqual(len(changed), 1)
            self.assertEqual(ci.capacity.cpu(changed[0]), 100)
            self.assertEqual(ci.capacity.pod_spec(changed[0])['nodeSelector'], {'kubernetes.io/hostname': 'main'})
            profile_before = copy.deepcopy(self.objects)
            self.objects[('ProxyClass', 'default', 'dns')]['spec']['statefulSet']['pod']['tailscaleContainer']['resources']['requests']['cpu'] = '150m'
            self.assertEqual(ci.capacity.cpu(ci.changed_workloads(profile_before, self.objects)[0]), 150)

    def test_future_operator_version_and_proxy_yaml_changes_are_reflected(self):
        self.operator['spec']['chart']['spec']['version'] = '1.120.0'
        upgraded_proxy = SAMPLE_PROXY_YAML + """
        - name: metrics-sidecar
          resources:
            requests:
              cpu: 25m
"""
        rendered = tc.render(self.objects, fetch=lambda version: (upgraded_proxy, SAMPLE_STS_GO))[0]
        self.assertEqual(ci.capacity.cpu(rendered), 26)

    def test_unchanged_tailscale_inputs_skip_upstream_fetch(self):
        other_before = copy.deepcopy(self.objects)
        other_after = copy.deepcopy(self.objects)
        other_after[('Deployment', 'default', 'app')] = {
            'kind': 'Deployment', 'metadata': {'name': 'app', 'namespace': 'default'},
            'spec': {'replicas': 1, 'template': {'spec': {'containers': [
                {'name': 'app', 'resources': {'requests': {'cpu': '10m'}}},
            ]}}},
        }
        with patch.object(tc, 'render', side_effect=AssertionError('should not render unchanged Tailscale inputs')):
            changed = ci.changed_workloads(other_before, other_after)
        self.assertEqual([w['metadata']['name'] for w in changed], ['app'])

    def test_init_peak_and_limit_defaulting_match_kubernetes(self):
        self.add_profile({'tailscaleContainer': {'resources': {'requests': {'memory': '128Mi'}, 'limits': {'cpu': '80m'}}},
                          'tailscaleInitContainer': {'resources': {'requests': {'cpu': '125m'}}}})
        rendered = tc.render(self.objects, fetch=self.fetch)[0]
        self.assertEqual(ci.capacity.cpu(rendered), 125)
        rendered['spec']['template']['spec']['initContainers'] = []
        self.assertEqual(ci.capacity.cpu(rendered), 80)

    def test_existing_generated_identity_is_reused(self):
        rendered = tc.render(self.objects, fetch=self.fetch)[0]
        existing = {'kind': 'StatefulSet', 'metadata': {'name': 'ts-dns-abcde', 'namespace': 'tailscale',
                    'labels': {tc.PARENT: 'dns', tc.PARENT_TYPE: 'connector'}}}
        self.assertEqual(tc.resolve(rendered, [existing])['metadata']['name'], 'ts-dns-abcde')
        with self.assertRaisesRegex(ValueError, 'Ambiguous'):
            tc.resolve(rendered, [existing, existing])
        existing['metadata'].pop('labels')
        with self.assertRaisesRegex(ValueError, 'Refresh the capacity snapshot'):
            tc.resolve(rendered, [existing])

    def test_contract_drift_and_invalid_operator_inputs_fail_closed(self):
        self.connector['spec']['proxyClass'] = 'missing'
        with self.assertRaisesRegex(ValueError, 'Git-managed ProxyClass'):
            tc.render(self.objects, fetch=self.fetch)
        self.connector['spec'].pop('proxyClass')

        bad_repo = copy.deepcopy(self.objects)
        bad_repo[('HelmRepository', 'flux-system', 'tailscale-charts')]['spec']['url'] = 'https://example.test/charts'
        with self.assertRaisesRegex(ValueError, 'official Tailscale Helm repository'):
            tc.render(bad_repo, fetch=self.fetch)

        image_override = copy.deepcopy(self.objects)
        image_override[('HelmRelease', 'tailscale', 'tailscale-operator')]['spec']['values'] = {
            'operatorConfig': {'image': {'tag': 'v1.999.0'}},
        }
        with self.assertRaisesRegex(ValueError, 'decouples it from chart version'):
            tc.render(image_override, fetch=self.fetch)

        sts_mutations = [
            ('reconcile_sidecar', SAMPLE_STS_GO.replace(
                'container.Image = r.proxyImage',
                'pod.Spec.Containers = append(pod.Spec.Containers, corev1.Container{Name: "extra"})',
            )),
            ('reconcile_resources', SAMPLE_STS_GO.replace(
                'container.Image = r.proxyImage',
                'container.Resources.Requests = defaultRequests',
            )),
            ('reconcile_helper', SAMPLE_STS_GO.replace(
                'container.Image = r.proxyImage',
                'injectExtraSidecar(ss)',
            )),
            ('apply_merge_semantics', SAMPLE_STS_GO.replace(
                'base.Resources.Requests = overlay.Resources.Requests',
                'maps.Copy(base.Resources.Requests, overlay.Resources.Requests)',
            )),
            ('apply_pod_resources', SAMPLE_STS_GO.replace(
                'ss.Spec.Template.Spec.Tolerations = wantsPod.Tolerations',
                'ss.Spec.Template.Spec.Tolerations = wantsPod.Tolerations\n\tss.Spec.Template.Spec.Resources = wantsPod.Resources',
            )),
            ('endpoints_sidecar', SAMPLE_STS_GO.replace(
                'ss.Spec.Template.Spec.Containers[i].Env = append(ss.Spec.Template.Spec.Containers[i].Env, corev1.EnvVar{Name: "TS_ENABLE_METRICS", Value: "true"})',
                'ss.Spec.Template.Spec.Containers = append(ss.Spec.Template.Spec.Containers, corev1.Container{Name: "exporter"})',
            )),
        ]
        for name, mutated_sts in sts_mutations:
            with self.subTest(sts_mutation=name):
                with self.assertRaisesRegex(ValueError, 'Re-audit Connector capacity rendering'):
                    tc.render(self.objects, fetch=lambda version, s=mutated_sts: (SAMPLE_PROXY_YAML, s))

        with self.subTest(proxy_mutation='runtimeClassName'):
            proxy_with_rc = SAMPLE_PROXY_YAML.replace('    spec:\n', '    spec:\n      runtimeClassName: kata\n')
            with self.assertRaisesRegex(ValueError, 'runtimeClassName'):
                tc.render(self.objects, fetch=lambda version: (proxy_with_rc, SAMPLE_STS_GO))

        with self.subTest(proxy_mutation='missing_tailscale'):
            proxy_no_main = SAMPLE_PROXY_YAML.replace('name: tailscale', 'name: proxy')
            with self.assertRaisesRegex(ValueError, 'missing main "tailscale" container'):
                tc.render(self.objects, fetch=lambda version: (proxy_no_main, SAMPLE_STS_GO))


if __name__ == '__main__':
    unittest.main()
