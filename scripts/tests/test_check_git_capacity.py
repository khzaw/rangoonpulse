"""Regression checks for Helm inputs and post-rendered capacity."""

import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location(
    "check_git_capacity", Path(__file__).parents[1] / "check_git_capacity.py"
)
check_git_capacity = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check_git_capacity)


class BootstrapInventoryTests(unittest.TestCase):
    def test_separately_published_controllers_are_included(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            bootstrap = root / 'flux/flux-system'
            bootstrap.mkdir(parents=True)
            (bootstrap / 'kustomization.yaml').write_text('resources: []\n')
            settings = json.dumps({'kind': 'ConfigMap', 'metadata': {'name': 'cluster-settings'}, 'data': {}})
            controller = {'kind': 'Deployment', 'metadata': {'name': 'source-controller', 'namespace': 'flux-system'},
                          'spec': {'replicas': 1, 'template': {'spec': {'containers': [
                              {'name': 'manager', 'resources': {'requests': {'cpu': '20m'}}},
                          ]}}}}
            with patch.object(check_git_capacity, 'run', side_effect=[settings, json.dumps(controller)]):
                objects = check_git_capacity.inventory(root)
            self.assertEqual(objects[('Deployment', 'flux-system', 'source-controller')], controller)


class ChartInputsTests(unittest.TestCase):
    def setUp(self):
        self.release = {
            "metadata": {"name": "transmission", "namespace": "default"},
            "spec": {
                "chart": {
                    "spec": {
                        "chart": "app-template",
                        "sourceRef": {"kind": "HelmRepository", "name": "bjw-s-charts", "namespace": "flux-system"},
                    }
                },
                "valuesFrom": [
                    {"kind": "ConfigMap", "name": "transmission-vpn-state", "valuesKey": "values.yaml", "optional": True}
                ],
                "values": {"controllers": {"main": {"containers": {"gluetun": {"enabled": False}}}}},
            },
        }
        self.objects = {
            ("HelmRepository", "flux-system", "bjw-s-charts"): {"spec": {"url": "https://example.test/charts"}}
        }

    def test_missing_optional_runtime_configmap_uses_inline_values(self):
        chart, source, values = check_git_capacity.chart_inputs(self.release, self.objects)

        self.assertEqual(chart["chart"], "app-template")
        self.assertEqual(source["url"], "https://example.test/charts")
        self.assertFalse(values["controllers"]["main"]["containers"]["gluetun"]["enabled"])

    def test_missing_required_configmap_is_rejected(self):
        self.release["spec"]["valuesFrom"][0]["optional"] = False

        with self.assertRaisesRegex(ValueError, "Git-managed ConfigMap default/transmission-vpn-state"):
            check_git_capacity.chart_inputs(self.release, self.objects)


class SecretValuesFromTests(unittest.TestCase):
    def setUp(self):
        self.release = {
            'metadata': {'name': 'democratic-csi-hdd', 'namespace': 'democratic-csi'},
            'spec': {
                'chart': {'spec': {
                    'chart': 'democratic-csi', 'version': '0.16.0',
                    'sourceRef': {'kind': 'HelmRepository', 'name': 'democratic-csi', 'namespace': 'flux-system'},
                }},
                'valuesFrom': [
                    {'kind': 'Secret', 'name': 'credentials', 'targetPath': 'driver.config.httpConnection.' + key}
                    for key in ['username', 'password']
                ],
                'values': {'node': {'driverRegistrar': {'resources': {'requests': {'cpu': '20m'}}}}},
            },
        }
        self.objects = {('HelmRepository', 'flux-system', 'democratic-csi'): {
            'spec': {'url': 'https://democratic-csi.github.io/charts/'},
        }}

    def test_secret_target_paths_omit_credentials_and_retain_resources(self):
        _, _, values = check_git_capacity.chart_inputs(self.release, self.objects)
        self.assertEqual(values['node']['driverRegistrar']['resources']['requests']['cpu'], '20m')
        self.assertNotIn('driver', values)

    def test_whole_secret_or_malformed_target_path_fails_closed(self):
        mutations = [
            lambda r: r['spec']['valuesFrom'][0].pop('targetPath'),
            lambda r: r['spec']['valuesFrom'][0].update(targetPath=''),
            lambda r: r['spec']['valuesFrom'][0].update(targetPath='driver..username'),
            lambda r: r['spec']['valuesFrom'][0].update(targetPath='driver.items[0].username'),
        ]
        for mutate in mutations:
            with self.subTest(mutation=mutate):
                release = copy.deepcopy(self.release)
                mutate(release)
                with self.assertRaisesRegex(ValueError, 'Secret valuesFrom'):
                    check_git_capacity.chart_inputs(release, self.objects)

    def test_sentinel_perturbation_allows_secret_and_checksum_only_usage_on_any_version(self):
        def fake_helm(*args, input=None, **kwargs):
            vals = json.loads(input.decode())
            http = vals.get('driver', {}).get('config', {}).get('httpConnection', {})
            secret = {'apiVersion': 'v1', 'kind': 'Secret', 'metadata': {'name': 'driver-cfg'},
                      'stringData': {'username': http.get('username', ''), 'password': http.get('password', '')}}
            workload = {
                'apiVersion': 'apps/v1', 'kind': 'Deployment',
                'metadata': {'name': 'controller', 'namespace': 'democratic-csi'},
                'spec': {'replicas': 1, 'template': {
                    'metadata': {'annotations': {'checksum/config': json.dumps(http, sort_keys=True)}},
                    'spec': {'containers': [{'name': 'csi', 'resources': {'requests': {'cpu': '20m'}}}]},
                }},
            }
            return json.dumps(secret) + '\n---\n' + json.dumps(workload)

        with patch.object(check_git_capacity, 'run', side_effect=fake_helm):
            rendered = check_git_capacity.render_release(self.release, self.objects)
        self.assertEqual(len(rendered), 1)
        self.assertEqual(rendered[0]['metadata']['name'], 'controller')

    def test_sentinel_perturbation_allows_helm_required_secret_when_nonempty_values_are_invariant(self):
        def fake_helm(*args, input=None, **kwargs):
            vals = json.loads(input.decode())
            http = vals.get('driver', {}).get('config', {}).get('httpConnection', {})
            if not http.get('username') or not http.get('password'):
                raise check_git_capacity.subprocess.CalledProcessError(1, args, stderr=b'required value missing')
            return json.dumps({
                'apiVersion': 'apps/v1', 'kind': 'Deployment',
                'metadata': {'name': 'controller', 'namespace': 'democratic-csi'},
                'spec': {'replicas': 1, 'template': {
                    'metadata': {'annotations': {'checksum/config': http['username']}},
                    'spec': {'containers': [{'name': 'csi', 'resources': {'requests': {'cpu': '20m'}}}]},
                }},
            })

        with patch.object(check_git_capacity, 'run', side_effect=fake_helm):
            rendered = check_git_capacity.render_release(self.release, self.objects)
        self.assertEqual(len(rendered), 1)

    def test_sentinel_perturbation_fails_closed_when_secret_affects_workload_or_operator(self):
        scenarios = {
            'cpu': lambda http: {
                'apiVersion': 'apps/v1', 'kind': 'Deployment',
                'metadata': {'name': 'controller', 'namespace': 'democratic-csi'},
                'spec': {'replicas': 1, 'template': {'spec': {'containers': [
                    {'name': 'csi', 'resources': {'requests': {'cpu': '50m' if http.get('username') else '20m'}}},
                ]}}},
            },
            'conditional_sidecar': lambda http: {
                'apiVersion': 'apps/v1', 'kind': 'Deployment',
                'metadata': {'name': 'controller', 'namespace': 'democratic-csi'},
                'spec': {'replicas': 1, 'template': {'spec': {'containers': [
                    {'name': 'csi', 'resources': {'requests': {'cpu': '20m'}}},
                    *([{'name': 'extra', 'resources': {'requests': {'cpu': '10m'}}}] if http.get('username') else []),
                ]}}},
            },
            'pod_env_leak': lambda http: {
                'apiVersion': 'apps/v1', 'kind': 'Deployment',
                'metadata': {'name': 'controller', 'namespace': 'democratic-csi'},
                'spec': {'replicas': 1, 'template': {'spec': {'containers': [
                    {'name': 'csi', 'env': [{'name': 'USER', 'value': http.get('username', '')}],
                     'resources': {'requests': {'cpu': '20m'}}},
                ]}}},
            },
            'operator_cr': lambda http: {
                'apiVersion': 'monitoring.coreos.com/v1', 'kind': 'Alertmanager',
                'metadata': {'name': 'am', 'namespace': 'monitoring'},
                'spec': {'replicas': 1, 'externalUrl': 'https://' + http.get('username', 'default'),
                         'resources': {'requests': {'cpu': '20m'}}},
            },
        }
        for name, build in scenarios.items():
            with self.subTest(scenario=name):
                def fake_helm(*args, input=None, _build=build, **kwargs):
                    vals = json.loads(input.decode())
                    http = vals.get('driver', {}).get('config', {}).get('httpConnection', {})
                    return json.dumps(_build(http))

                with patch.object(check_git_capacity, 'run', side_effect=fake_helm):
                    with self.assertRaisesRegex(ValueError, 'Secret valuesFrom targetPath'):
                        check_git_capacity.render_release(self.release, self.objects)


class OperatorWorkloadTests(unittest.TestCase):
    def setUp(self):
        self.release = {
            'kind': 'HelmRelease',
            'metadata': {'name': 'monitoring', 'namespace': 'monitoring'},
            'spec': {'chart': {'spec': {'version': '92.x'}}},
        }
        self.next_release = copy.deepcopy(self.release)
        self.next_release['spec']['chart']['spec']['version'] = '93.x'
        self.workload = {
            'apiVersion': 'monitoring.coreos.com/v1', 'kind': 'Alertmanager',
            'metadata': {'name': 'monitoring', 'namespace': 'monitoring',
                         'labels': {'chart': 'kube-prometheus-stack-92.22.0'}},
            'spec': {'replicas': 1, 'nodeSelector': {'kubernetes.io/hostname': 'primary'},
                     'resources': {'requests': {'cpu': '20m', 'memory': '64Mi'}}},
        }

    def changes(self, old, new):
        key = ('HelmRelease', 'monitoring', 'monitoring')
        with patch.object(check_git_capacity, 'render_release', side_effect=[new, old]):
            return check_git_capacity.changed_workloads(
                {key: self.release}, {key: self.next_release})

    def test_chart_metadata_changes_do_not_require_operator_workload_rendering(self):
        for kind in ('Alertmanager', 'Prometheus'):
            with self.subTest(kind=kind):
                old = copy.deepcopy(self.workload)
                old['kind'] = kind
                new = copy.deepcopy(old)
                new['metadata']['labels']['chart'] = 'kube-prometheus-stack-93.1.0'
                new['metadata']['labels']['app.kubernetes.io/version'] = '93.1.0'
                self.assertEqual(self.changes([old], [new]), [])

    def test_service_account_token_automount_is_capacity_neutral(self):
        for kind in ('Alertmanager', 'Prometheus'):
            old = copy.deepcopy(self.workload)
            old['kind'] = kind
            old['spec']['automountServiceAccountToken'] = True
            for value in (False, None):
                with self.subTest(kind=kind, value=value):
                    new = copy.deepcopy(old)
                    if value is None:
                        new['spec'].pop('automountServiceAccountToken')
                    else:
                        new['spec']['automountServiceAccountToken'] = value
                    self.assertEqual(self.changes([old], [new]), [])
                    self.assertIs(old['spec']['automountServiceAccountToken'], True)
            with self.subTest(kind=kind, change='with_cpu'):
                new = copy.deepcopy(old)
                new['spec']['automountServiceAccountToken'] = False
                new['spec']['resources']['requests']['cpu'] = '200m'
                with self.assertRaisesRegex(ValueError, 'changed operator-managed resources'):
                    self.changes([old], [new])
        with self.subTest(change='alertmanager_image_and_token'):
            old = copy.deepcopy(self.workload)
            old['spec'].update(image='quay.io/prometheus/alertmanager:v0.35.0', version='v0.35.0',
                               automountServiceAccountToken=True)
            new = copy.deepcopy(old)
            new['spec'].update(image='quay.io/prometheus/alertmanager:v0.35.1', version='v0.35.1',
                               automountServiceAccountToken=False)
            self.assertEqual(self.changes([old], [new]), [])
        with self.subTest(change='other_operator_kind'):
            old = copy.deepcopy(self.workload)
            old['kind'] = 'ThanosRuler'
            old['spec']['automountServiceAccountToken'] = True
            new = copy.deepcopy(old)
            new['spec']['automountServiceAccountToken'] = False
            with self.assertRaisesRegex(ValueError, 'changed operator-managed resources'):
                self.changes([old], [new])

    def test_operator_spec_and_api_changes_still_fail_closed(self):
        mutations = {
            'cpu': lambda o: o['spec']['resources']['requests'].update(cpu='200m'),
            'memory': lambda o: o['spec']['resources']['requests'].update(memory='128Mi'),
            'replicas': lambda o: o['spec'].update(replicas=2),
            'placement': lambda o: o['spec']['nodeSelector'].update({'kubernetes.io/hostname': 'utility'}),
            'sidecar': lambda o: o['spec'].update(containers=[{'name': 'extra', 'image': 'example:v1'}]),
            'api': lambda o: o.update(apiVersion='monitoring.coreos.com/v2'),
        }
        for name, mutate in mutations.items():
            with self.subTest(change=name):
                new = copy.deepcopy(self.workload)
                mutate(new)
                with self.assertRaisesRegex(ValueError, 'changed operator-managed resources'):
                    self.changes([self.workload], [new])

    def test_operator_image_update_preserves_explicit_capacity(self):
        for kind in ('Alertmanager', 'Prometheus'):
            with self.subTest(kind=kind):
                old = copy.deepcopy(self.workload)
                old['kind'] = kind
                old['spec'].update(image='quay.io/prometheus/example:v1.0.0', version='v1.0.0')
                new = copy.deepcopy(old)
                new['spec'].update(image='quay.io/prometheus/example:v1.1.0', version='v1.1.0')
                self.assertEqual(self.changes([old], [new]), [])
                self.assertEqual(old['spec']['version'], 'v1.0.0')

                mutations = {
                    'cpu': lambda o: o['spec']['resources']['requests'].update(cpu='200m'),
                    'implicit_cpu': lambda o: o['spec']['resources']['requests'].pop('cpu'),
                    'replicas': lambda o: o['spec'].update(replicas=2),
                    'placement': lambda o: o['spec'].update(nodeSelector={}),
                    'sidecar': lambda o: o['spec'].update(containers=[{'name': 'extra', 'image': 'example:v1'}]),
                    'storage': lambda o: o['spec'].update(storage={'emptyDir': {}}),
                    'api': lambda o: o.update(apiVersion='monitoring.coreos.com/v2'),
                    'unknown_operator': lambda o: o.update(kind='UnknownOperator'),
                }
                for name, mutate in mutations.items():
                    with self.subTest(kind=kind, change=name):
                        changed = copy.deepcopy(new)
                        mutate(changed)
                        with self.assertRaisesRegex(ValueError, 'changed operator-managed resources'):
                            self.changes([old], [changed])
                implicit = copy.deepcopy(old)
                implicit['spec']['resources']['requests'].pop('cpu')
                next_implicit = copy.deepcopy(new)
                next_implicit['spec']['resources']['requests'].pop('cpu')
                with self.assertRaisesRegex(ValueError, 'changed operator-managed resources'):
                    self.changes([implicit], [next_implicit])

    def test_operator_container_cpu_limit_change_preserves_explicit_capacity(self):
        for kind in ('Alertmanager', 'Prometheus'):
            old = copy.deepcopy(self.workload)
            old['kind'] = kind
            old['spec']['containers'] = [{
                'name': 'config-reloader',
                'resources': {'requests': {'cpu': '5m', 'memory': '16Mi'},
                              'limits': {'cpu': '50m', 'memory': '64Mi'}},
            }]
            new = copy.deepcopy(old)
            new['spec']['containers'][0]['resources']['limits']['cpu'] = '200m'
            with self.subTest(kind=kind, change='limit'):
                self.assertEqual(self.changes([old], [new]), [])
                self.assertEqual(old['spec']['containers'][0]['resources']['limits']['cpu'], '50m')
            added = copy.deepcopy(old)
            added['spec']['containers'][0]['resources']['limits'].pop('cpu')
            with self.subTest(kind=kind, change='added_limit'):
                self.assertEqual(self.changes([added], [new]), [])
            unlimited = copy.deepcopy(old)
            unlimited['spec']['containers'][0]['resources'].pop('limits')
            cpu_only = copy.deepcopy(unlimited)
            cpu_only['spec']['containers'][0]['resources']['limits'] = {'cpu': '200m'}
            with self.subTest(kind=kind, change='added_cpu_only_limit'):
                self.assertEqual(self.changes([unlimited], [cpu_only]), [])

            mutations = {
                'request': lambda o: o['spec']['containers'][0]['resources']['requests'].update(cpu='10m'),
                'memory_limit': lambda o: o['spec']['containers'][0]['resources']['limits'].update(memory='128Mi'),
                'main_limit': lambda o: o['spec']['resources'].update(limits={'cpu': '1'}),
                'sidecar': lambda o: o['spec']['containers'].append({'name': 'extra', 'image': 'example:v1'}),
                'image': lambda o: o['spec']['containers'][0].update(image='example:v2'),
                'api': lambda o: o.update(apiVersion='monitoring.coreos.com/v2'),
                'unknown_operator': lambda o: o.update(kind='UnknownOperator'),
            }
            for name, mutate in mutations.items():
                with self.subTest(kind=kind, change=name):
                    changed = copy.deepcopy(new)
                    mutate(changed)
                    with self.assertRaisesRegex(ValueError, 'changed operator-managed resources'):
                        self.changes([old], [changed])
            implicit = copy.deepcopy(old)
            implicit['spec']['containers'][0]['resources']['requests'].pop('cpu')
            next_implicit = copy.deepcopy(new)
            next_implicit['spec']['containers'][0]['resources']['requests'].pop('cpu')
            with self.subTest(kind=kind, change='implicit_request'):
                with self.assertRaisesRegex(ValueError, 'changed operator-managed resources'):
                    self.changes([implicit], [next_implicit])

    def test_operator_memory_limit_change_preserves_explicit_requests(self):
        for kind in ('Alertmanager', 'Prometheus'):
            old = copy.deepcopy(self.workload)
            old['kind'] = kind
            old['spec']['resources']['limits'] = {'cpu': '1', 'memory': '1000Mi'}
            new = copy.deepcopy(old)
            new['spec']['resources']['limits']['memory'] = '1536Mi'
            with self.subTest(kind=kind, change='limit'):
                self.assertEqual(self.changes([old], [new]), [])
                self.assertEqual(old['spec']['resources']['limits']['memory'], '1000Mi')
            memory_only, next_memory_only = copy.deepcopy(old), copy.deepcopy(new)
            for obj in (memory_only, next_memory_only):
                obj['spec']['resources']['limits'].pop('cpu')
            with self.subTest(kind=kind, change='memory_only_limit'):
                self.assertEqual(self.changes([memory_only], [next_memory_only]), [])

            mutations = {
                'memory_request': lambda o: o['spec']['resources']['requests'].update(memory='128Mi'),
                'cpu_request': lambda o: o['spec']['resources']['requests'].update(cpu='200m'),
                'cpu_limit': lambda o: o['spec']['resources']['limits'].update(cpu='2'),
                'removed_limit': lambda o: o['spec']['resources']['limits'].pop('memory'),
                'container_limit': lambda o: o['spec'].update(containers=[{
                    'name': 'config-reloader',
                    'resources': {'requests': {'cpu': '5m', 'memory': '16Mi'}, 'limits': {'memory': '64Mi'}},
                }]),
                'replicas': lambda o: o['spec'].update(replicas=2),
                'placement': lambda o: o['spec'].update(nodeSelector={}),
                'image': lambda o: o['spec'].update(image='quay.io/prometheus/example:v1.1.0'),
                'api': lambda o: o.update(apiVersion='monitoring.coreos.com/v2'),
                'unknown_operator': lambda o: o.update(kind='UnknownOperator'),
            }
            for name, mutate in mutations.items():
                with self.subTest(kind=kind, change=name):
                    changed = copy.deepcopy(new)
                    mutate(changed)
                    with self.assertRaisesRegex(ValueError, 'changed operator-managed resources'):
                        self.changes([old], [changed])
            added = copy.deepcopy(old)
            added['spec']['resources']['limits'].pop('memory')
            with self.subTest(kind=kind, change='added_limit'):
                with self.assertRaisesRegex(ValueError, 'changed operator-managed resources'):
                    self.changes([added], [new])
            implicit = copy.deepcopy(old)
            implicit['spec']['resources']['requests'].pop('memory')
            next_implicit = copy.deepcopy(new)
            next_implicit['spec']['resources']['requests'].pop('memory')
            with self.subTest(kind=kind, change='implicit_request'):
                with self.assertRaisesRegex(ValueError, 'changed operator-managed resources'):
                    self.changes([implicit], [next_implicit])

    def test_operator_storage_change_is_capacity_neutral(self):
        claim = {'volumeClaimTemplate': {'spec': {
            'storageClassName': 'local-path', 'accessModes': ['ReadWriteOnce'],
            'resources': {'requests': {'storage': '1Gi'}}}}}
        for kind in ('Alertmanager', 'Prometheus'):
            old = copy.deepcopy(self.workload)
            old['kind'] = kind
            new = copy.deepcopy(old)
            new['spec']['storage'] = claim
            for name, (before, after) in {'added': (old, new), 'removed': (new, old),
                                          'emptyDir': (new, {**old, 'spec': {**old['spec'], 'storage': {'emptyDir': {}}}})}.items():
                with self.subTest(kind=kind, change=name):
                    self.assertEqual(self.changes([before], [after]), [])
            self.assertNotIn('storage', old['spec'])

            mutations = {
                'cpu': lambda o: o['spec']['resources']['requests'].update(cpu='200m'),
                'replicas': lambda o: o['spec'].update(replicas=2),
                'placement': lambda o: o['spec'].update(nodeSelector={}),
                'image': lambda o: o['spec'].update(image='quay.io/prometheus/example:v1.1.0'),
                'volumes': lambda o: o['spec'].update(volumes=[{'name': 'extra', 'emptyDir': {}}]),
                'api': lambda o: o.update(apiVersion='monitoring.coreos.com/v2'),
                'unknown_operator': lambda o: o.update(kind='UnknownOperator'),
            }
            for name, mutate in mutations.items():
                with self.subTest(kind=kind, change=name):
                    changed = copy.deepcopy(new)
                    mutate(changed)
                    with self.assertRaisesRegex(ValueError, 'changed operator-managed resources'):
                        self.changes([old], [changed])

    def test_operator_workload_additions_removals_and_renames_fail_closed(self):
        renamed = copy.deepcopy(self.workload)
        renamed['metadata']['name'] = 'renamed'
        for old, new in (([], [self.workload]), ([self.workload], []), ([self.workload], [renamed])):
            with self.subTest(old=old, new=new):
                with self.assertRaisesRegex(ValueError, 'changed operator-managed resources'):
                    self.changes(old, new)


class PostRendererTests(unittest.TestCase):
    def setUp(self):
        self.workload = {
            'apiVersion': 'apps/v1', 'kind': 'Deployment',
            'metadata': {'name': 'test', 'namespace': 'default'},
            'spec': {'replicas': 1, 'template': {'spec': {'containers': [{
                'name': 'main', 'image': 'example:v1', 'resources': {'requests': {'cpu': '20m'}},
            }]}}},
        }
        self.renderer = {'kustomize': {'patches': [{
            'target': {'kind': 'Deployment', 'name': 'test'},
            'patch': json.dumps([{'op': 'replace', 'path': '/spec/template/spec/containers/0/resources/requests/cpu', 'value': '200m'}]),
        }]}}

    def test_resource_patch_reaches_capacity_comparison(self):
        release = {
            'kind': 'HelmRelease', 'metadata': {'name': 'test', 'namespace': 'default'},
            'spec': {'chart': {'spec': {}}, 'postRenderers': [self.renderer]},
        }
        old = copy.deepcopy(release)
        old['spec'].pop('postRenderers')
        key = ('HelmRelease', 'default', 'test')
        command = check_git_capacity.run

        def render_command(*args, **kwargs):
            return json.dumps(self.workload) if args[0] == 'helm' else command(*args, **kwargs)

        with patch.object(check_git_capacity, 'chart_inputs', return_value=(
                {'chart': 'test', 'version': '1.0.0'}, {'url': 'https://example.test'}, {})), \
                patch.object(check_git_capacity, 'run', side_effect=render_command):
            changes = check_git_capacity.changed_workloads({key: old}, {key: release})
        self.assertEqual(len(changes), 1)
        self.assertEqual(changes[0]['spec']['template']['spec']['containers'][0]['resources']['requests']['cpu'], '200m')

    def test_renderers_run_in_order_and_leave_helm_hooks_unchanged(self):
        hook = copy.deepcopy(self.workload)
        hook['metadata']['annotations'] = {'helm.sh/hook': 'pre-install'}
        raw = json.dumps(self.workload) + '\n---\n' + json.dumps(hook)
        second = {'kustomize': {
            'images': [{'name': 'example', 'newTag': 'v2'}],
            'patches': [{'target': {'kind': 'Deployment', 'name': 'test'}, 'patch': json.dumps([
                {'op': 'test', 'path': '/spec/template/spec/containers/0/resources/requests/cpu', 'value': '200m'},
                {'op': 'replace', 'path': '/spec/replicas', 'value': 2},
            ])}],
        }}
        rendered = check_git_capacity.load_yaml(check_git_capacity.post_render(raw, [self.renderer, second]))
        self.assertEqual(rendered[0]['spec']['replicas'], 2)
        self.assertEqual(rendered[0]['spec']['template']['spec']['containers'][0]['image'], 'example:v2')
        self.assertEqual(rendered[1], hook)

    def test_null_annotations_pass_through_post_renderer(self):
        self.workload['metadata']['annotations'] = None
        rendered = check_git_capacity.load_yaml(check_git_capacity.post_render(
            json.dumps(self.workload), [self.renderer]))

        self.assertEqual(len(rendered), 1)
        self.assertEqual(rendered[0]['spec']['template']['spec']['containers'][0]['resources']['requests']['cpu'], '200m')

    def test_unsupported_renderers_and_file_patches_fail_closed(self):
        for renderer in [
            {'exec': {}}, {'kustomize': {'resources': ['https://example.test']}},
            {'kustomize': {'patches': [{'path': '/tmp/patch.yaml'}]}},
        ]:
            with self.subTest(renderer=renderer), self.assertRaises(ValueError):
                check_git_capacity.post_render(json.dumps(self.workload), [renderer])


if __name__ == "__main__":
    unittest.main()
