#!/usr/bin/env python3
"""Render changed Git workloads and validate their combined CPU footprint."""

import argparse
import copy
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_capacity
import tailscale_capacity

capacity = check_capacity.capacity
WORKLOADS = capacity.CONTROLLERS | {'Pod', 'CronJob'}
SECRET_TARGET_PATH_RE = re.compile(r'^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$')
SECRET_SENTINELS = ('capacity-sentinel-a', 'capacity-sentinel-b')


def load_yaml(raw):
    import yaml
    class KubernetesLoader(yaml.SafeLoader):
        pass
    KubernetesLoader.add_constructor('tag:yaml.org,2002:value', lambda loader, node: loader.construct_scalar(node))
    return [obj for obj in yaml.load_all(raw, Loader=KubernetesLoader) if isinstance(obj, dict)]


def run(*args, cwd=None, input=None):
    return subprocess.check_output(args, cwd=cwd, input=input, stderr=subprocess.PIPE).decode()


def inventory(root):
    objects = load_yaml(run('kubectl', 'kustomize', 'flux', cwd=root))
    settings = next(o['data'] for o in objects if o['kind'] == 'ConfigMap' and o['metadata']['name'] == 'cluster-settings')
    paths = sorted({o['spec']['path'] for o in objects if o['kind'] == 'Kustomization'})
    # Bootstrap controllers are published separately from the ordinary Flux tree,
    # but their reservations still belong in Git/CI capacity comparisons.
    if (root / 'flux/flux-system/kustomization.yaml').is_file():
        objects.extend(load_yaml(run('kubectl', 'kustomize', 'flux/flux-system', cwd=root)))
    def build(path):
        directory = root / path
        if any((directory / name).exists() for name in ('kustomization.yaml', 'kustomization.yml', 'Kustomization')):
            raw = run('kubectl', 'kustomize', path, cwd=root)
        else:
            # Flux auto-generates a kustomization for plain manifest directories.
            raw = '\n---\n'.join(p.read_text() for p in sorted(directory.rglob('*.yaml')))
        for name, value in settings.items():
            raw = raw.replace('${'+name+'}', str(value))
        return load_yaml(raw)
    with ThreadPoolExecutor(max_workers=8) as pool:
        objects.extend(obj for batch in pool.map(build, paths) for obj in batch)
    return {capacity.key(o): o for o in objects}


def merge(a, b):
    result = copy.deepcopy(a)
    for key, value in b.items():
        result[key] = merge(result.get(key, {}), value) if isinstance(value, dict) else value
    return result


def secret_target_paths(release):
    """Return validated dotted Secret targetPaths for sentinel invariance checks."""
    paths = []
    for ref in release.get('spec', {}).get('valuesFrom', []):
        if ref.get('kind', 'Secret') != 'Secret':
            continue
        path = ref.get('targetPath')
        if not isinstance(path, str) or not SECRET_TARGET_PATH_RE.fullmatch(path):
            raise ValueError('Capacity rendering cannot resolve Secret valuesFrom without a simple dotted targetPath; use Git-managed ConfigMap values')
        paths.append(path)
    return paths


def set_dotted_path(values, path, value):
    result = copy.deepcopy(values)
    cursor = result
    parts = path.split('.')
    for part in parts[:-1]:
        nxt = cursor.get(part)
        if nxt is None:
            nxt = {}
            cursor[part] = nxt
        elif not isinstance(nxt, dict):
            raise ValueError(f'Secret targetPath {path!r} collides with non-mapping value at {part!r}')
        cursor = nxt
    cursor[parts[-1]] = value
    return result


def chart_inputs(release, objects):
    spec = release['spec']
    if spec.get('chartRef'):
        raise ValueError('Capacity rendering requires explicit support for chartRef; provide rendered workloads for review')
    chart = spec['chart']['spec']
    ref = chart['sourceRef']
    source = objects[(ref['kind'], ref.get('namespace', release['metadata'].get('namespace', 'default')), ref['name'])]
    secret_target_paths(release)
    values = {}
    for ref in spec.get('valuesFrom', []):
        kind = ref.get('kind', 'Secret')
        if kind == 'Secret':
            continue
        if kind != 'ConfigMap' or ref.get('targetPath'):
            raise ValueError('Capacity rendering cannot resolve Secret valuesFrom or targetPath; use Git-managed ConfigMap values')
        key = ('ConfigMap', release['metadata'].get('namespace', 'default'), ref['name'])
        obj = objects.get(key)
        if obj is None:
            if ref.get('optional', False):
                continue
            raise ValueError(f'Capacity rendering requires Git-managed ConfigMap {key[1]}/{key[2]}')
        text = obj['data'][ref.get('valuesKey', 'values.yaml')]
        import yaml
        values = merge(values, yaml.safe_load(text) or {})
    return chart, source['spec'], merge(values, spec.get('values', {}))


def post_render(raw, renderers):
    """Apply Flux's inline Kustomize patches/images before inspecting capacity."""
    for renderer in renderers:
        if set(renderer) != {'kustomize'} or set(renderer['kustomize']) - {'patches', 'images'}:
            raise ValueError('Unsupported Helm postRenderer; only inline Kustomize patches/images are supported')
        settings = renderer['kustomize']
        for patch in settings.get('patches', []):
            if not patch.get('patch') or set(patch) - {'patch', 'target'}:
                raise ValueError('Helm postRenderer patches must be inline')
        # Helm hooks are not passed through Flux post-renderers.
        objects = load_yaml(raw)
        hooks = [o for o in objects if (o.get('metadata', {}).get('annotations') or {}).get('helm.sh/hook')]
        resources = [o for o in objects if o not in hooks]
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'resources.yaml').write_text('\n---\n'.join(json.dumps(o) for o in resources))
            (root / 'kustomization.yaml').write_text(json.dumps({
                'apiVersion': 'kustomize.config.k8s.io/v1beta1',
                'kind': 'Kustomization',
                'resources': ['resources.yaml'],
                **settings,
            }))
            raw = run('kubectl', 'kustomize', folder)
        raw += '\n---\n' + '\n---\n'.join(json.dumps(o) for o in hooks)
    return raw


def _secret_invariance_fingerprint(candidates):
    """Capture every workload/operator capacity field that must ignore Secrets."""
    fingerprint = {}
    for obj in candidates:
        key = capacity.key(obj)
        if obj['kind'] in WORKLOADS:
            fingerprint[key] = (
                capacity.signature(obj),
                capacity.replicas(obj),
                capacity.surge(obj),
                capacity.pod_spec(obj),
            )
        else:
            fingerprint[key] = operator_intent(obj)
    return fingerprint


def render_release(release, objects):
    chart, source, values = chart_inputs(release, objects)
    secret_paths = secret_target_paths(release)
    meta, spec = release['metadata'], release['spec']
    namespace = spec.get('targetNamespace', meta.get('namespace', 'default'))
    name = spec.get('releaseName', meta['name'] if namespace == meta.get('namespace', 'default') else namespace+'-'+meta['name'])
    chart_name = chart['chart']
    args = ['helm', 'template', name]
    if source.get('type') == 'oci':
        args.append(source['url'].rstrip('/')+'/'+chart_name)
    else:
        args.extend([chart_name, '--repo', source['url']])
    args.extend(['--namespace', namespace, '--version', chart['version'], '--kube-version', '1.37.1', '--values', '-'])

    def render_once(helm_args, rendered_values):
        raw = run(*helm_args, input=json.dumps(rendered_values).encode())
        rendered = load_yaml(post_render(raw, spec.get('postRenderers', [])))
        candidates = [obj for obj in rendered if obj['kind'] in WORKLOADS or (
            obj['kind'] not in {'PersistentVolumeClaim', 'HorizontalPodAutoscaler', 'VerticalPodAutoscaler'}
            and obj.get('spec', {}).get('resources')
        )]
        for obj in candidates:
            obj.setdefault('metadata', {}).setdefault('namespace', namespace)
        return candidates

    with tempfile.TemporaryDirectory() as folder:
        config = Path(folder) / 'repositories.yaml'
        config.write_text('repositories: []\n')
        helm_args = [*args, '--repository-config', str(config), '--repository-cache', folder]
        if not secret_paths:
            return render_once(helm_args, values)

        def with_sentinel(sentinel):
            current = values
            for idx, path in enumerate(secret_paths):
                value = f'{sentinel}-{idx}' if sentinel else ''
                current = set_dotted_path(current, path, value)
            return current

        baseline = render_once(helm_args, with_sentinel(SECRET_SENTINELS[0]))
        expected = _secret_invariance_fingerprint(baseline)
        variants = [with_sentinel(SECRET_SENTINELS[1])]
        optional_variants = [values, with_sentinel('')]

        for variant in variants:
            if _secret_invariance_fingerprint(render_once(helm_args, variant)) != expected:
                raise ValueError(
                    f'Secret valuesFrom targetPath(s) {sorted(secret_paths)} affect rendered workload or operator capacity'
                )
        for variant in optional_variants:
            try:
                candidates = render_once(helm_args, variant)
            except subprocess.CalledProcessError:
                # Charts may enforce Helm `required` on unset/empty Secret values.
                continue
            if _secret_invariance_fingerprint(candidates) != expected:
                raise ValueError(
                    f'Secret valuesFrom targetPath(s) {sorted(secret_paths)} affect rendered workload or operator capacity'
                )
        return baseline


def release_intent(release, objects):
    spec = release['spec']
    namespace = release['metadata'].get('namespace', 'default')
    inputs = [objects.get((ref.get('kind', 'Secret'), namespace, ref['name'])) for ref in spec.get('valuesFrom', [])]
    ref = spec.get('chart', {}).get('spec', {}).get('sourceRef', {})
    source = objects.get((ref.get('kind'), ref.get('namespace', namespace), ref.get('name')), {}).get('spec', {})
    return spec, inputs, {k: source.get(k) for k in ('url', 'type', 'secretRef')}


PROMETHEUS_OPERATOR_KINDS = {
    ('monitoring.coreos.com/v1', 'Alertmanager'), ('monitoring.coreos.com/v1', 'Prometheus')}
# Spec fields that only toggle pod wiring and cannot change CPU reservations.
CAPACITY_NEUTRAL_OPERATOR_FIELDS = ('automountServiceAccountToken',)


def operator_intent(obj):
    """Ignore object metadata; identity is checked by the rendered resource key."""
    if obj is None:
        return None
    intent = {key: value for key, value in obj.items() if key != 'metadata'}
    spec = intent.get('spec')
    if (obj.get('apiVersion'), obj.get('kind')) in PROMETHEUS_OPERATOR_KINDS and isinstance(spec, dict):
        intent['spec'] = {key: value for key, value in spec.items()
                          if key not in CAPACITY_NEUTRAL_OPERATOR_FIELDS}
    return intent


def operator_image_only_change(old, new):
    """Recognize Prometheus/Alertmanager image/version updates with unchanged explicit CPU."""
    intents = []
    for obj in (old, new):
        if not obj or (obj.get('apiVersion'), obj.get('kind')) not in PROMETHEUS_OPERATOR_KINDS:
            return False
        spec = obj.get('spec', {})
        if not spec.get('resources', {}).get('requests', {}).get('cpu'):
            return False
        if not all(isinstance(spec.get(field), str) and spec[field] for field in ('image', 'version')):
            return False
        intent = copy.deepcopy(operator_intent(obj))
        for field in ('image', 'version'):
            del intent['spec'][field]
        intents.append(intent)
    return intents[0] == intents[1]


def operator_container_cpu_limit_only_change(old, new):
    """Recognize CPU-limit edits on override containers with explicit CPU requests.

    A limit reserves no capacity. Requiring an explicit request on every limited
    container keeps Kubernetes from defaulting the request to the new limit.
    """
    intents = []
    for obj in (old, new):
        if not obj or (obj.get('apiVersion'), obj.get('kind')) not in PROMETHEUS_OPERATOR_KINDS:
            return False
        intent = copy.deepcopy(operator_intent(obj))
        containers = intent.get('spec', {}).get('containers') or []
        if not isinstance(containers, list):
            return False
        for container in containers:
            if not isinstance(container, dict):
                return False
            resources = container.get('resources') or {}
            limits = resources.get('limits') or {}
            if 'cpu' not in limits:
                continue
            if not (resources.get('requests') or {}).get('cpu'):
                return False
            del limits['cpu']
            if not limits:
                del resources['limits']
        intents.append(intent)
    return intents[0] == intents[1]


def operator_memory_limit_only_change(old, new):
    """Recognize a main-container memory-limit edit with an explicit memory request.

    A limit reserves no capacity. Requiring the limit and an explicit request in
    both revisions keeps Kubernetes from defaulting the request to the new limit.
    """
    intents = []
    for obj in (old, new):
        if not obj or (obj.get('apiVersion'), obj.get('kind')) not in PROMETHEUS_OPERATOR_KINDS:
            return False
        intent = copy.deepcopy(operator_intent(obj))
        spec = intent.get('spec')
        resources = spec.get('resources') if isinstance(spec, dict) else None
        if not isinstance(resources, dict):
            return False
        limits, requests = resources.get('limits'), resources.get('requests')
        if not isinstance(limits, dict) or not limits.get('memory'):
            return False
        if not isinstance(requests, dict) or not requests.get('memory'):
            return False
        del limits['memory']
        intents.append(intent)
    return intents[0] == intents[1]


def operator_storage_only_change(old, new):
    """Recognize a Prometheus/Alertmanager `spec.storage` edit.

    Workload signatures do not model volumes either. A claim-template change
    makes the operator delete the StatefulSet before recreating it, so the
    rollout has no surge.
    """
    intents = []
    for obj in (old, new):
        if not obj or (obj.get('apiVersion'), obj.get('kind')) not in PROMETHEUS_OPERATOR_KINDS:
            return False
        intent = copy.deepcopy(operator_intent(obj))
        if not isinstance(intent.get('spec'), dict):
            return False
        intent['spec'].pop('storage', None)
        intents.append(intent)
    return intents[0] == intents[1]


def tailscale_inputs(objects):
    """Slice of Git inventory that can affect Tailscale Connector capacity."""
    relevant = {
        k: o for k, o in objects.items()
        if k == ('HelmRelease', 'tailscale', 'tailscale-operator')
        or o.get('kind') in {'Connector', 'ProxyClass'}
    }
    operator = relevant.get(('HelmRelease', 'tailscale', 'tailscale-operator'))
    if operator:
        ref = operator.get('spec', {}).get('chart', {}).get('spec', {}).get('sourceRef', {})
        if ref.get('kind') and ref.get('name'):
            src_key = (ref['kind'], ref.get('namespace', 'tailscale'), ref['name'])
            if src_key in objects:
                relevant[src_key] = objects[src_key]
    return relevant


def changed_workloads(before, after):
    old_workloads = {k: o for k, o in before.items() if o['kind'] in WORKLOADS}
    new_workloads = {k: o for k, o in after.items() if o['kind'] in WORKLOADS}
    if tailscale_inputs(before) != tailscale_inputs(after):
        old_workloads.update({capacity.key(o): o for o in tailscale_capacity.render(before)})
        new_workloads.update({capacity.key(o): o for o in tailscale_capacity.render(after)})
    for key, obj in after.items():
        if obj['kind'] != 'HelmRelease' or obj.get('spec', {}).get('suspend'):
            continue
        old = before.get(key)
        # Resolved values include ConfigMap inputs and chart repository changes.
        if old and release_intent(old, before) == release_intent(obj, after) and old['metadata'] == obj['metadata']:
            continue
        new_rendered = {capacity.key(o): o for o in render_release(obj, after)}
        old_rendered = {capacity.key(o): o for o in render_release(old, before)} if old else {}
        for rendered_key in old_rendered.keys() | new_rendered.keys():
            if rendered_key[0] not in WORKLOADS:
                # Chart-version labels do not change the generated workload.
                # Prometheus/Alertmanager image/version updates retain explicit CPU, and
                # override-container CPU limits, the main memory limit and storage
                # reserve none. Other spec/API changes and additions/removals fail closed.
                old_operator, new_operator = old_rendered.get(rendered_key), new_rendered.get(rendered_key)
                if (operator_intent(old_operator) != operator_intent(new_operator)
                        and not operator_image_only_change(old_operator, new_operator)
                        and not operator_container_cpu_limit_only_change(old_operator, new_operator)
                        and not operator_memory_limit_only_change(old_operator, new_operator)
                        and not operator_storage_only_change(old_operator, new_operator)):
                    raise ValueError(f'{rendered_key[0]} changed operator-managed resources; render its generated workload explicitly before changing CPU')
                continue
            if rendered_key in new_rendered:
                new_workloads[rendered_key] = new_rendered[rendered_key]
            if rendered_key in old_rendered:
                old_workloads[rendered_key] = old_rendered[rendered_key]
    return [obj for key, obj in sorted(new_workloads.items())
            if key not in old_workloads or capacity.signature(obj) != capacity.signature(old_workloads[key])]


def validate_snapshot(payload, now=None):
    age = (time.time() if now is None else now) - float(payload['generatedAt'])
    if payload.get('schemaVersion') != 1 or not -60 <= age <= 1800:
        raise ValueError(f'Capacity snapshot is invalid or stale ({age:.0f}s); run resource-advisor-capacity-snapshot and retry')
    capacity.projection(payload['items'])
    return payload['items']


def check_batch(objects, state):
    guard = capacity.Guard()
    current = {capacity.key(o): o for o in state if o['kind'] != 'Node'}
    failed = False
    for obj in objects:
        obj = tailscale_capacity.resolve(obj, state)
        old = current.get(capacity.key(obj))
        if old and capacity.terminal(old):
            old = None
        decision = guard.evaluate(obj, old, state)
        print(('PASS' if decision['allowed'] else 'FAIL'), '/'.join(capacity.key(obj)), decision['reason'])
        failed |= not decision['allowed']
    return int(failed)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', required=True, help='Git base commit to compare')
    parser.add_argument('--snapshot', help='Local capacity snapshot for offline verification')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    with tempfile.TemporaryDirectory() as folder:
        archive = subprocess.check_output(['git', 'archive', args.base], cwd=root)
        with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
            tar.extractall(folder, filter='data')
        changes = changed_workloads(inventory(Path(folder)), inventory(root))
    if not changes:
        print('PASS: no CPU, replica, placement or rollout-budget changes')
        return 0
    if args.snapshot:
        payload = json.loads(Path(args.snapshot).read_text())
    else:
        request = urllib.request.Request('https://raw.githubusercontent.com/khzaw/rangoonpulse/capacity-state/capacity-snapshot.json', headers={'Cache-Control': 'no-cache'})
        with urllib.request.urlopen(request, timeout=30) as response:
            payload = json.load(response)
    return check_batch(changes, validate_snapshot(payload))


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (ValueError, KeyError, subprocess.CalledProcessError) as exc:
        detail = exc.stderr.decode() if isinstance(exc, subprocess.CalledProcessError) and exc.stderr else str(exc)
        print(f'FAIL: CPU capacity validation unavailable: {detail}', file=sys.stderr)
        raise SystemExit(1)
