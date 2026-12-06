"""Verified CPU/scheduling model for Tailscale Connector StatefulSets.

Dynamically fetches and verifies the upstream tailscale/tailscale v<version>
deploy/manifests/proxy.yaml skeleton and cmd/k8s-operator/sts.go contract so
operator upgrades work without hardcoded version pins while capacity-relevant
upstream changes still fail closed. This is a capacity projection, never an
apply input.
"""

import copy
import re
import urllib.error
import urllib.request


CONNECTOR = 'rangoonpulse.khzaw.dev/capacity-connector'
PARENT = 'tailscale.com/parent-resource'
PARENT_TYPE = 'tailscale.com/parent-resource-type'
OFFICIAL_REPO_URL = 'https://pkgs.tailscale.com/helmcharts'
OFFICIAL_OPERATOR_REPOS = frozenset({'tailscale/k8s-operator', 'ghcr.io/tailscale/k8s-operator'})
UPSTREAM_RAW_BASE = 'https://raw.githubusercontent.com/tailscale/tailscale/v{version}/cmd/k8s-operator'
VERSION_RE = re.compile(r'^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$')
CONTAINER_SLICE_MUTATION_RE = re.compile(
    r'\b(?:Containers|InitContainers)\s*=|\bappend\s*\(\s*[\w.\[\]]*\b(?:Containers|InitContainers)\s*,'
)
ALLOWED_RECONCILE_STS_HELPERS = frozenset({
    'yaml.Unmarshal', 'applyProxyClassToStatefulSet', 'createOrUpdate',
})
ALLOWED_APPLY_PC_HELPERS = frozenset({'enableEndpoints'})
_UPSTREAM_CACHE = {}


def fetch_upstream(version):
    """Fetch proxy.yaml and sts.go for an upstream tailscale/tailscale tag."""
    if version in _UPSTREAM_CACHE:
        return _UPSTREAM_CACHE[version]
    base = UPSTREAM_RAW_BASE.format(version=version)
    fetched = {}
    for rel in ('deploy/manifests/proxy.yaml', 'sts.go'):
        url = f'{base}/{rel}'
        try:
            with urllib.request.urlopen(url, timeout=30) as response:
                fetched[rel] = response.read().decode()
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise ValueError(
                f'Re-audit Connector capacity rendering: failed to fetch Tailscale operator v{version} {rel}: {exc}'
            ) from exc
    result = (fetched['deploy/manifests/proxy.yaml'], fetched['sts.go'])
    _UPSTREAM_CACHE[version] = result
    return result


def _strip_go_tokens(src, strip_strings=True):
    """Remove Go comments (and optionally string/rune literals) preserving newlines."""
    out = []
    i = 0
    n = len(src)
    while i < n:
        ch = src[i]
        if ch == '/' and i + 1 < n and src[i + 1] == '/':
            nl = src.find('\n', i)
            if nl == -1:
                break
            out.append('\n')
            i = nl + 1
            continue
        if ch == '/' and i + 1 < n and src[i + 1] == '*':
            end = src.find('*/', i + 2)
            if end == -1:
                break
            out.append('\n' * src[i:end + 2].count('\n'))
            i = end + 2
            continue
        if ch == '`':
            end = src.find('`', i + 1)
            if end == -1:
                out.append(src[i:] if not strip_strings else '""')
                break
            if strip_strings:
                out.append('""' + '\n' * src[i:end + 1].count('\n'))
            else:
                out.append(src[i:end + 1])
            i = end + 1
            continue
        if ch in ('"', "'"):
            j = i + 1
            while j < n:
                if src[j] == '\\':
                    j += 2
                    continue
                if src[j] == ch:
                    j += 1
                    break
                j += 1
            out.append('""' if strip_strings else src[i:j])
            i = j
            continue
        out.append(ch)
        i += 1
    return ''.join(out)


def _extract_go_func(src, signature_prefix):
    """Return the full Go function block starting at signature_prefix."""
    start = src.find(signature_prefix)
    if start == -1:
        raise ValueError(f'Missing expected Go function {signature_prefix!r}')
    brace = src.find('{', start)
    if brace == -1:
        raise ValueError(f'Malformed Go function {signature_prefix!r}')
    i = brace
    n = len(src)
    depth = 0
    while i < n:
        ch = src[i]
        if ch == '/' and i + 1 < n and src[i + 1] == '/':
            nl = src.find('\n', i)
            i = n if nl == -1 else nl + 1
            continue
        if ch == '/' and i + 1 < n and src[i + 1] == '*':
            end = src.find('*/', i + 2)
            i = n if end == -1 else end + 2
            continue
        if ch == '`':
            end = src.find('`', i + 1)
            i = n if end == -1 else end + 1
            continue
        if ch in ('"', "'"):
            i += 1
            while i < n:
                if src[i] == '\\':
                    i += 2
                    continue
                if src[i] == ch:
                    i += 1
                    break
                i += 1
            continue
        if ch == '{':
            depth += 1
        elif ch == '}':
            depth -= 1
            if depth == 0:
                return src[start:i + 1]
        i += 1
    raise ValueError(f'Unclosed Go function {signature_prefix!r}')


def _calls_passing_vars(code, var_names):
    """Find function call targets that directly receive any var in var_names."""
    calls = set()
    var_pat = re.compile(r'^\s*&?(?:' + '|'.join(var_names) + r')\s*(?:,|\))')
    for match in re.finditer(r'(?<![\w.])([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*\(', code):
        name = match.group(1)
        if name in {'if', 'for', 'switch', 'func', 'return', 'range', 'new', 'len', 'make', 'append'}:
            continue
        i = match.end()
        depth = 1
        arg_start = i
        while i < len(code) and depth > 0:
            ch = code[i]
            if ch == '(':
                depth += 1
            elif ch == ')':
                depth -= 1
                if depth == 0:
                    if var_pat.match(code[arg_start:i + 1]):
                        calls.add(name)
                    break
            elif ch == ',' and depth == 1:
                if var_pat.match(code[arg_start:i + 1]):
                    calls.add(name)
                arg_start = i + 1
            i += 1
    return calls


def _verify_sts_contract(sts_go, version):
    """Fail closed if upstream sts.go changes Connector CPU/scheduling semantics."""
    def fail(reason):
        raise ValueError(
            f'Re-audit Connector capacity rendering for Tailscale operator v{version}: {reason}'
        )

    if not re.search(r'//go:embed\s+deploy/manifests/proxy\.yaml\s*\n\s*var\s+proxyYaml\s+\[\]byte\b', sts_go):
        fail('proxyYaml no longer embeds deploy/manifests/proxy.yaml')
    if not re.search(r'\bmainContainerName\s*=\s*"tailscale"', sts_go):
        fail('mainContainerName is no longer "tailscale"')

    try:
        reconcile_raw = _extract_go_func(sts_go, 'func (r *tailscaleSTSReconciler) reconcileSTS(')
        apply_raw = _extract_go_func(sts_go, 'func applyProxyClassToStatefulSet(')
    except ValueError as exc:
        fail(str(exc))

    reconcile_clean = _strip_go_tokens(reconcile_raw, strip_strings=True)
    for pattern, desc in (
        (r'\byaml\.Unmarshal\s*\(\s*proxyYaml\s*,\s*&ss\s*\)', 'reconcileSTS no longer unmarshals proxyYaml'),
        (r'\bss\.Spec\.Replicas\s*=', 'reconcileSTS no longer sets StatefulSet replicas'),
        (r'\bapplyProxyClassToStatefulSet\s*\(\s*sts\.ProxyClass\s*,\s*ss\b', 'reconcileSTS no longer applies ProxyClass'),
    ):
        if not re.search(pattern, reconcile_clean):
            fail(desc)

    forbidden = re.search(
        r'\b(Resources|Overhead|NodeName|NodeSelector|Affinity|Tolerations|RuntimeClassName|EphemeralContainers)\b',
        reconcile_clean,
    )
    if forbidden:
        fail(f'reconcileSTS references unexpected capacity field {forbidden.group(1)}')
    if CONTAINER_SLICE_MUTATION_RE.search(reconcile_clean):
        fail('reconcileSTS mutates container lists directly')
    unexpected_calls = _calls_passing_vars(reconcile_clean, ('ss', 'pod', 'container')) - ALLOWED_RECONCILE_STS_HELPERS
    if unexpected_calls:
        fail(f'reconcileSTS passes StatefulSet/pod to unaudited helper(s): {sorted(unexpected_calls)}')

    apply_no_comments = _strip_go_tokens(apply_raw, strip_strings=False)
    apply_clean = _strip_go_tokens(apply_raw, strip_strings=True)
    apply_compact = re.sub(r'\s+', ' ', apply_clean)
    for expected, desc in (
        ('ss.Spec.Template.Spec.NodeName = wantsPod.NodeName', 'NodeName overlay changed'),
        ('ss.Spec.Template.Spec.NodeSelector = wantsPod.NodeSelector', 'NodeSelector overlay changed'),
        ('ss.Spec.Template.Spec.Affinity = wantsPod.Affinity', 'Affinity overlay changed'),
        ('ss.Spec.Template.Spec.Tolerations = wantsPod.Tolerations', 'Tolerations overlay changed'),
        ('if len(overlay.Resources.Requests) > 0 { base.Resources.Requests = overlay.Resources.Requests }',
         'container Requests replacement semantics changed'),
        ('if len(overlay.Resources.Limits) > 0 { base.Resources.Limits = overlay.Resources.Limits }',
         'container Limits replacement semantics changed'),
        ('updateContainer(wantsPod.TailscaleContainer,', 'main container overlay changed'),
        ('updateContainer(wantsPod.TailscaleInitContainer,', 'init container overlay changed'),
    ):
        if expected not in apply_compact:
            fail(f'applyProxyClassToStatefulSet {desc}')
    if not re.search(r'\bc\.Name\s*==\s*"sysctler"', apply_no_comments):
        fail('applyProxyClassToStatefulSet no longer targets initContainer "sysctler"')

    forbidden_apply = re.search(r'\b(Overhead|RuntimeClassName|EphemeralContainers|Replicas)\b', apply_clean)
    if forbidden_apply:
        fail(f'applyProxyClassToStatefulSet references unexpected capacity field {forbidden_apply.group(1)}')
    if CONTAINER_SLICE_MUTATION_RE.search(apply_clean):
        fail('applyProxyClassToStatefulSet mutates container lists')
    for match in re.finditer(r'(\b\w+)\.Resources(?:\.(\w+))?', apply_clean):
        owner, field = match.group(1), match.group(2)
        if not ((owner == 'overlay' and field in {'Requests', 'Limits', 'Claims'})
                or (owner == 'base' and field in {'Requests', 'Limits'})):
            fail(f'applyProxyClassToStatefulSet uses unexpected Resources expression {match.group(0)!r}')
    unexpected_apply_calls = _calls_passing_vars(apply_clean, ('ss',)) - ALLOWED_APPLY_PC_HELPERS
    if unexpected_apply_calls:
        fail(f'applyProxyClassToStatefulSet passes StatefulSet to unaudited helper(s): {sorted(unexpected_apply_calls)}')

    if 'enableEndpoints' in apply_clean:
        try:
            endpoints_raw = _extract_go_func(sts_go, 'func enableEndpoints(')
        except ValueError as exc:
            fail(str(exc))
        endpoints_clean = _strip_go_tokens(endpoints_raw, strip_strings=True)
        if re.search(
            r'\b(Resources|Overhead|NodeName|NodeSelector|Affinity|Tolerations|RuntimeClassName|EphemeralContainers|Replicas)\b',
            endpoints_clean,
        ) or CONTAINER_SLICE_MUTATION_RE.search(endpoints_clean):
            fail('enableEndpoints mutates capacity-relevant fields')


def _parse_proxy_skeleton(proxy_yaml, version):
    """Parse upstream proxy.yaml into the capacity-relevant base pod template."""
    import yaml

    doc = yaml.safe_load(proxy_yaml)
    if not isinstance(doc, dict) or doc.get('apiVersion') != 'apps/v1' or doc.get('kind') != 'StatefulSet':
        raise ValueError(f'Re-audit Connector capacity rendering: Tailscale v{version} proxy.yaml is not an apps/v1 StatefulSet')
    pod_spec = doc.get('spec', {}).get('template', {}).get('spec')
    if not isinstance(pod_spec, dict):
        raise ValueError(f'Re-audit Connector capacity rendering: Tailscale v{version} proxy.yaml missing pod spec')
    if pod_spec.get('runtimeClassName'):
        raise ValueError(f'Re-audit Connector capacity rendering: Tailscale v{version} proxy.yaml sets runtimeClassName')

    containers = pod_spec.get('containers')
    if not isinstance(containers, list) or not containers:
        raise ValueError(f'Re-audit Connector capacity rendering: Tailscale v{version} proxy.yaml missing containers')
    if sum(1 for c in containers if isinstance(c, dict) and c.get('name') == 'tailscale') != 1:
        raise ValueError(f'Re-audit Connector capacity rendering: Tailscale v{version} proxy.yaml missing main "tailscale" container')

    init_containers = pod_spec.get('initContainers') or []
    if not isinstance(init_containers, list):
        raise ValueError(f'Re-audit Connector capacity rendering: Tailscale v{version} proxy.yaml has invalid initContainers')

    template = {
        key: copy.deepcopy(pod_spec[key])
        for key in ('nodeName', 'nodeSelector', 'affinity', 'tolerations', 'overhead', 'resources')
        if key in pod_spec
    }
    template['containers'] = [
        {'name': c['name'], 'resources': copy.deepcopy(c.get('resources') or {})}
        for c in containers
    ]
    template['initContainers'] = [
        {
            'name': c['name'],
            'resources': copy.deepcopy(c.get('resources') or {}),
            **({'restartPolicy': c['restartPolicy']} if c.get('restartPolicy') else {}),
        }
        for c in init_containers
    ]
    return template


def _operator_version(operator, objects):
    """Validate the Tailscale operator HelmRelease and return its chart version."""
    spec = operator.get('spec', {})
    if spec.get('chartRef') or spec.get('valuesFrom'):
        raise ValueError('Re-audit Connector capacity rendering: operator HelmRelease uses unsupported chartRef or valuesFrom')
    chart = spec.get('chart', {}).get('spec', {})
    version = chart.get('version')
    if chart.get('chart') != 'tailscale-operator' or not isinstance(version, str) or not VERSION_RE.fullmatch(version):
        raise ValueError('Re-audit Connector capacity rendering for this Tailscale operator chart or version')
    ref = chart.get('sourceRef') or {}
    source_key = (
        ref.get('kind'),
        ref.get('namespace', operator.get('metadata', {}).get('namespace', 'default')),
        ref.get('name'),
    )
    source = objects.get(source_key)
    if not source or source.get('spec', {}).get('url', '').rstrip('/') != OFFICIAL_REPO_URL:
        raise ValueError('Re-audit Connector capacity rendering: operator chart must come from the official Tailscale Helm repository')
    image = (spec.get('values') or {}).get('operatorConfig', {}).get('image') or {}
    if image.get('tag') or image.get('digest'):
        raise ValueError('Re-audit Connector capacity rendering: operator image tag/digest override decouples it from chart version')
    if image.get('repository') and image['repository'] not in OFFICIAL_OPERATOR_REPOS:
        raise ValueError('Re-audit Connector capacity rendering: unsupported operator image repository')
    return version


def render(objects, fetch=None):
    connectors = [o for o in objects.values() if o.get('kind') == 'Connector']
    if not connectors:
        return []
    operator = objects.get(('HelmRelease', 'tailscale', 'tailscale-operator'), {})
    if not operator:
        raise ValueError('Connector capacity requires the tailscale/tailscale-operator HelmRelease')
    version = _operator_version(operator, objects)
    proxy_yaml, sts_go = (fetch or fetch_upstream)(version)
    _verify_sts_contract(sts_go, version)
    base_template = _parse_proxy_skeleton(proxy_yaml, version)

    spec = operator.get('spec', {})
    namespace = spec.get('targetNamespace', operator['metadata']['namespace'])
    classes = {o['metadata']['name']: o for o in objects.values() if o.get('kind') == 'ProxyClass'}
    results = []
    for connector in connectors:
        if connector.get('apiVersion') != 'tailscale.com/v1alpha1':
            raise ValueError('Unsupported Connector API version for capacity rendering')
        cfg = connector['spec']
        if cfg.get('appConnector') or cfg.get('tailnet'):
            raise ValueError('Connector capacity rendering currently supports default-tailnet subnet routers only')
        name = connector['metadata']['name']
        profile = classes.get(cfg.get('proxyClass'))
        if cfg.get('proxyClass') and profile is None:
            raise ValueError('Connector capacity requires its Git-managed ProxyClass')
        pc = profile.get('spec', {}) if profile else {}
        if set(pc) - {'statefulSet', 'tailscale', 'metrics', 'useLetsEncryptStagingEnvironment'}:
            raise ValueError('Unsupported ProxyClass capacity fields')
        pod = pc.get('statefulSet', {}).get('pod', {})
        allowed = {'nodeName', 'nodeSelector', 'affinity', 'tolerations', 'priorityClassName',
                   'topologySpreadConstraints', 'labels', 'annotations', 'dnsPolicy', 'dnsConfig',
                   'imagePullSecrets', 'securityContext', 'tailscaleContainer', 'tailscaleInitContainer'}
        if set(pod) - allowed:
            raise ValueError('Unsupported ProxyClass pod capacity fields')

        def overlay_resources(base_resources, field):
            result = copy.deepcopy(base_resources)
            overlay = pod.get(field, {}).get('resources', {})
            if set(overlay) - {'requests', 'limits'}:
                raise ValueError('Unsupported ProxyClass resource fields')
            # The operator replaces each nonempty map; it does not merge keys.
            for key in ('requests', 'limits'):
                if overlay.get(key):
                    result[key] = copy.deepcopy(overlay[key])
            return result

        template = copy.deepcopy(base_template)
        for key in ('nodeName', 'nodeSelector', 'affinity', 'tolerations'):
            if key in pod:
                template[key] = copy.deepcopy(pod[key])
        for container in template['containers']:
            if container['name'] == 'tailscale':
                container['resources'] = overlay_resources(container['resources'], 'tailscaleContainer')
                break
        if pod.get('tailscaleInitContainer'):
            sysctler = next((c for c in template['initContainers'] if c['name'] == 'sysctler'), None)
            if sysctler is None:
                raise ValueError(
                    f'Re-audit Connector capacity rendering: Tailscale v{version} proxy.yaml missing "sysctler" initContainer'
                )
            sysctler['resources'] = overlay_resources(sysctler['resources'], 'tailscaleInitContainer')
        replicas = cfg.get('replicas', 1)
        if not isinstance(replicas, int) or replicas < 1:
            raise ValueError('Connector capacity requires a positive replica count')
        results.append({
            'apiVersion': 'apps/v1', 'kind': 'StatefulSet',
            'metadata': {'name': 'connector-' + name, 'namespace': namespace, 'annotations': {CONNECTOR: name}},
            'spec': {'replicas': replicas, 'template': {'spec': template}},
        })
    return results


def resolve(workload, state):
    """Use the generated StatefulSet identity so an existing proxy is not counted twice."""
    name = workload.get('metadata', {}).get('annotations', {}).get(CONNECTOR)
    if not name:
        return workload
    namespace = workload['metadata']['namespace']
    candidates = []
    for obj in state:
        meta = obj.get('metadata', {})
        if obj.get('kind') != 'StatefulSet' or meta.get('namespace') != namespace:
            continue
        labels = meta.get('labels', {})
        if labels.get(PARENT_TYPE) == 'connector' and labels.get(PARENT) == name:
            candidates.append(obj)
        elif not labels and meta.get('name', '').startswith('ts-' + name + '-'):
            raise ValueError('Refresh the capacity snapshot with Connector identity labels before checking this proxy')
    if len(candidates) > 1:
        raise ValueError('Ambiguous generated Connector StatefulSet identity')
    if candidates:
        workload = copy.deepcopy(workload)
        workload['metadata']['name'] = candidates[0]['metadata']['name']
    return workload
