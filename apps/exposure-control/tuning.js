/* Read-only projection of advisor evidence. Policy remains server-owned. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Tuning = factory();
})(typeof window === 'object' ? window : globalThis, function () {
  'use strict';

  const identityFields = ['namespace', 'workload', 'container', 'release'];
  const list = (value) => Array.isArray(value) ? value : [];
  const number = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;
  const dated = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
  const identity = (row) => JSON.stringify(identityFields.map((field) => row[field] ?? null));
  const difference = (current, projected) => number(current) !== null && number(projected) !== null ? projected - current : null;
  const humanize = (value) => String(value || 'Unknown').replace(/[_-]+/g, ' ');
  // One short label per reason; rows that share a reason share it as a heading.
  const reasons = {
    not_allowlisted: 'Manual only',
    path_not_mapped: 'No file mapped',
    downscale_excluded: 'Never reduced',
    insufficient_data_for_upsize: 'Too little history to increase',
    insufficient_data_for_downsize: 'Too little history to reduce',
    upsize_below_apply_floor: 'Increase too small',
    downsize_below_apply_floor: 'Reduction too small',
    restart_guard_blocks_downsize: 'Restarts block a reduction',
    restart_metrics_unavailable: 'No restart history',
    restart_evidence_changed: 'Restarts changed since the report',
    live_cpu_request_changed: 'Request changed since the report',
    max_changes_reached: 'Run limit reached',
    node_capacity_block: 'Exceeds node capacity',
    cpu_headroom_block: 'Not enough free CPU',
    cpu_headroom_unknown_placement: 'Placement unknown',
    downsize_with_mature_data: 'History supports a reduction',
    upsize_with_node_fit: 'Fits',
    upsize_with_node_fit_under_advisory_pressure: 'Fits, past the advised ceiling',
    upsize_without_worsening_pressure: 'No added pressure',
  };
  const reasonText = (value) => Object.hasOwn(reasons, value) ? reasons[value] : humanize(value);

  // Parse only for comparison; display the exact quantities from the source.
  function quantity(value, resource) {
    if (value == null || value === '') return null;
    const match = String(value).match(/^([+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)([a-zA-Z]*)$/);
    if (!match) return null;
    const scales = resource === 'cpu' ? { '': 1000, m: 1, u: 0.001, n: 0.000001 }
      : { '': 1 / 1048576, Ki: 1 / 1024, Mi: 1, Gi: 1024, Ti: 1048576,
        k: 1000 / 1048576, M: 1000000 / 1048576, G: 1000000000 / 1048576 };
    return Object.hasOwn(scales, match[2]) ? number(Number(match[1]) * scales[match[2]]) : null;
  }

  function decorateRow(report, proposal, key, skipped, previewAvailable) {
    const source = proposal || report;
    const current = source.current || {};
    const recommended = source.recommended || {};
    const notes = [...new Set([...list(report?.notes), ...list(proposal?.notes)])];
    const waiting = !report || notes.includes('awaiting_metrics') || number(report.cpu_p95_m) === null || number(report.mem_p95_mi) === null;
    const deltas = (kind) => ['cpu', 'memory'].map((resource) =>
      difference(quantity(current[kind]?.[resource], resource), quantity(recommended[kind]?.[resource], resource)));
    const requestDeltas = deltas('requests');
    const limitDeltas = deltas('limits');
    const limitsChanged = limitDeltas.some((value) => value !== null && value !== 0);
    const limitOnly = limitsChanged && requestDeltas.every((value) => value === 0);
    const category = proposal ? 'selected' : !waiting && report.action === 'no-change' ? 'unchanged' : 'deferred';
    const status = proposal ? 'Proposed' : waiting ? 'Awaiting metrics' : category === 'unchanged' ? 'No change' : 'Deferred';
    const reason = proposal ? reasonText(proposal.selection_reason)
      : waiting ? 'Awaiting metrics'
      : category === 'unchanged' ? 'Within threshold'
      : !previewAvailable ? 'Preview unavailable'
      : skipped ? reasonText(skipped.reason) : 'Reason unclear';
    const allDeltas = [...requestDeltas, ...limitDeltas];
    const action = proposal ? allDeltas.some((value) => value > 0) ? 'upsize'
      : allDeltas.some((value) => value < 0) ? 'downsize' : allDeltas.every((value) => value === 0) ? 'no-change' : 'unknown' : report.action || 'unknown';
    return { key, source, report, proposal, current, recommended, notes, category, status, reason, action, waiting, limitsChanged, limitOnly };
  }

  function buildModel(payload) {
    const data = payload || {};
    const reportAvailable = Array.isArray(data.report?.recommendations);
    const reportRows = reportAvailable ? data.report.recommendations : [];
    const apply = data.applyPreflight || {};
    const selected = list(apply.selected);
    // Exporter fallback has a fresh timestamp and empty selection even when planning fails.
    const planEvidence = typeof apply.nodeFit?.hard_fit_ok === 'boolean' && Array.isArray(apply.nodeFit.nodes) &&
      [apply.currentRequests, apply.projectedRequestsAfterSelected].every((totals) =>
        ['cpu_m', 'memory_mi'].every((key) => number(totals?.[key]) !== null));
    const previewAvailable = reportAvailable && data.fetch?.state === 'live' && data.fetch.lastFetchOk !== false &&
      planEvidence && dated(apply.builtAt) && Array.isArray(apply.selected) &&
      selected.every((row) => identityFields.every((field) => typeof row[field] === 'string' && row[field].length)) &&
      new Set(selected.map(identity)).size === selected.length &&
      (apply.selectedCount == null || apply.selectedCount === selected.length);
    const matched = new Set();
    const rows = reportRows.map((report, index) => {
      const unique = reportRows.filter((row) => identity(row) === identity(report)).length === 1;
      const proposal = previewAvailable && unique ? selected.find((row) => identity(row) === identity(report)) : null;
      if (proposal) matched.add(proposal);
      // A partial skip reason is safe only when it identifies exactly one report row,
      // including no-change/awaiting rows. Never narrow away ambiguity first.
      const skips = list(apply.skipped).filter((skip) => {
        if (!skip.release || !skip.container) return false;
        const matches = (row) => identityFields.every((field) => skip[field] == null || skip[field] === row[field]);
        return matches(report) && reportRows.filter(matches).length === 1;
      });
      return decorateRow(report, proposal, identity(report) + (unique ? '' : ':report:' + index), skips.length === 1 ? skips[0] : null, previewAvailable);
    });
    if (previewAvailable) selected.filter((row) => !matched.has(row)).forEach((proposal) => {
      rows.push(decorateRow(null, proposal, identity(proposal) + ':proposal', null, true));
    });
    const counts = { selected: 0, deferred: 0, unchanged: 0, all: rows.length };
    rows.forEach((row) => counts[row.category]++);
    return { data, rows, counts, previewAvailable, reportAvailable,
      cpuDelta: previewAvailable ? difference(apply.currentRequests?.cpu_m, apply.projectedRequestsAfterSelected?.cpu_m) : null,
      memoryDelta: previewAvailable ? difference(apply.currentRequests?.memory_mi, apply.projectedRequestsAfterSelected?.memory_mi) : null };
  }

  function filterRows(model, filters = {}) {
    const query = String(filters.query || '').trim().toLowerCase();
    return model.rows.filter((row) => {
      const search = [row.source.namespace, row.source.workload, row.source.release, row.source.container,
        row.action, row.status, row.reason, ...row.notes, JSON.stringify(row.current), JSON.stringify(row.recommended)].join(' ').toLowerCase();
      return (!filters.view || filters.view === 'all' || row.category === filters.view) &&
        (!filters.action || filters.action === 'all' || row.action === filters.action) &&
        (!filters.note || filters.note === 'all' || row.notes.includes(filters.note)) && (!query || search.includes(query));
    });
  }

  // Rows with the same outcome go together: proposals, then the commonest reasons.
  function groupRows(rows) {
    const rank = { selected: 0, deferred: 1, unchanged: 2 };
    const groups = new Map();
    for (const row of rows) {
      const label = row.category === 'selected' ? 'Proposed' : row.category === 'unchanged' ? 'No change' : row.reason;
      if (!groups.has(label)) groups.set(label, { label, category: row.category, rows: [] });
      groups.get(label).rows.push(row);
    }
    return [...groups.values()].sort((a, b) => rank[a.category] - rank[b.category] || b.rows.length - a.rows.length);
  }

  /* ---------------------------------------------------------------- text */

  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  // A missing measurement prints as a dash, never as zero. Units follow the manifests: 78m, 400Mi.
  const measured = (value, unit = '') => number(value) === null ? '—' : (Math.abs(value) < 100 ? Math.round(value * 10) / 10 : Math.round(value)) + unit;
  const signed = (value, unit) => (value > 0 ? '+' : value < 0 ? '−' : '') + measured(Math.abs(value), unit);
  const given = (value) => value == null || value === '' ? '—' : String(value);
  const field = (label, value) => '<div><dt>' + escape(label) + '</dt><dd>' + value + '</dd></div>';
  const steady = (before, after, resource) => given(before) === given(after) || difference(quantity(before, resource), quantity(after, resource)) === 0;
  const pair = (before, after, resource) => '<span class="tuning-pair">' + (steady(before, after, resource) ? '' : escape(given(before)) + ' <i>→</i> ') + '<strong>' + escape(given(after)) + '</strong></span>';

  // Every time is in the schedule's zone; its title gives the year and the zone.
  function stamp(value, timeZone = 'UTC') {
    if (!dated(value)) return 'Unknown';
    const date = new Date(value);
    try {
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map((part) => [part.type, part.value]));
      const clock = parts.hour + ':' + parts.minute;
      const day = parts.day + ' ' + parts.month.slice(0, 3); // "Sept" is the one month en-GB cuts to four letters
      return '<time datetime="' + date.toISOString() + '" title="' + escape(day + ' ' + parts.year + ', ' + clock + ' ' + timeZone) + '">' + parts.weekday + ' ' + day + ', ' + clock + '</time>';
    } catch {
      return stamp(value, 'UTC') + ' UTC';
    }
  }

  function prLink(item) {
    try {
      const url = new URL(item.pr_url);
      if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password || url.port ||
        !/^\/[^/]+\/[^/]+\/pull\/\d+$/.test(url.pathname)) return '';
      return '<a href="' + escape(url.href) + '" target="_blank" rel="noopener noreferrer" title="' + escape(item.title || item.release || '') + '">#' + escape(url.pathname.split('/').pop()) + '</a>';
    } catch { return ''; }
  }

  // A run that opened its PRs is told by their links; any other result is named.
  function executionText(status) {
    const labels = { created_or_updated: '', created: '', updated: '', no_selected_changes: 'No changes', no_repo_changes: 'No changes',
      partial_failure: 'Partly failed', token_missing: 'No GitHub token', invalid_repository: 'Invalid repository', branch_prepare_failed: 'Branch failed',
      lookup_failed: 'PR lookup failed', update_failed: 'PR update failed', create_failed: 'PR creation failed' };
    return Object.hasOwn(labels, status) ? labels[status] : humanize(status);
  }

  /* ------------------------------------------------------------- drawing */

  const share = (value, edge) => (edge > 0 ? Math.max(0, Math.min(100, value / edge * 100)) : 0).toFixed(2) + '%';
  const key = (kind, text) => '<span class="tn-key" data-kind="' + kind + '">' + text + '</span>';
  const wayOf = (delta) => delta === null ? 'unknown' : delta > 0 ? 'up' : delta < 0 ? 'down' : 'same';

  // A request as a drawn part: its outline now, the step to the new size, and a
  // chain line where use sat for 95% of the window. Use far past the part is
  // drawn beyond a break, as a drawing shortens what will not fit the sheet.
  function partMarkup(row, resource) {
    const cpu = resource === 'cpu';
    const unit = cpu ? 'm' : 'Mi';
    const before = row.current.requests?.[resource];
    const after = row.recommended.requests?.[resource];
    const from = quantity(before, resource);
    const to = quantity(after, resource);
    const used = number(cpu ? row.report?.cpu_p95_m : row.report?.mem_p95_mi);
    const delta = difference(from, to);
    const ends = [from, to].filter((value) => value !== null);
    const edge = Math.max(0, ...ends) * 1.12;
    return '<span class="tn-part" data-way="' + wayOf(delta) + '" style="--a:' + share(Math.min(...ends, edge), edge) + ';--b:' + share(Math.max(0, ...ends), edge) + (used === null ? '' : ';--used:' + share(used, edge)) + '">' +
      '<span class="tn-head"><span class="tn-name">' + (cpu ? 'CPU' : 'Memory') + '</span>' + (used === null ? '' : key('used', 'p95 ' + measured(used, unit))) + pair(before, after, resource) + '</span>' +
      '<span class="tn-rule" aria-hidden="true"><i class="tn-now"></i>' + (delta ? '<i class="tn-step"></i>' : '') +
      (used === null || !edge ? '' : (used > edge ? '<i class="tn-past"></i>' : '') + '<i class="tn-used"></i>') + '</span>' +
      (delta ? '<span class="tn-dim" aria-hidden="true"><b>' + signed(delta, unit) + '</b></span>' : '') + '</span>';
  }

  // One node's requests against what it can allocate. The advised ceiling is a
  // dashed line, and the CPU that must stay free is hatched both ways.
  function gaugeMarkup(node, field, name, unit, reserve) {
    const cap = number(node.allocatable?.[field]);
    const now = number(node.current_requests?.[field]);
    const next = number(node.projected_requests?.[field]);
    const advised = number(node.advisory_budget?.[field]);
    if (!cap || now === null || next === null) return '';
    const edge = Math.max(cap, now, next);
    const delta = next - now;
    const short = next > cap || (reserve !== null && delta > 0 && next > cap - reserve);
    const crowded = Math.max(now, next) > edge * .825; // no room for the change's size after it
    const words = name + ' requests ' + measured(now) + ' of ' + measured(cap, unit) + (delta ? ', then ' + measured(next, unit) : '') +
      (advised === null ? '' : '. Advised ceiling ' + measured(advised, unit)) + (reserve === null ? '' : '. Kept free ' + measured(reserve, unit)) + (short ? '. Does not fit' : '') + '.';
    return '<div class="tn-part is-node" data-way="' + wayOf(delta) + '"' + (short ? ' data-short' : '') + (crowded ? ' data-crowded' : '') + ' style="--a:' + share(Math.min(now, next), edge) + ';--b:' + share(Math.max(now, next), edge) +
      ';--cap:' + share(cap, edge) + (advised === null ? '' : ';--advised:' + share(advised, edge)) + (reserve === null ? '' : ';--reserve:' + share(reserve, edge)) + '">' +
      '<p class="sr-only">' + escape(words) + '</p>' +
      '<div class="tn-head" aria-hidden="true"><span class="tn-name">' + name + '</span>' + (advised === null ? '' : key('advised', 'advised ' + measured(advised))) + (reserve === null ? '' : key('reserve', 'kept free ' + measured(reserve))) +
      '<strong>' + measured(cap, unit) + '</strong></div>' +
      '<div class="tn-rule" aria-hidden="true"><i class="tn-cap"></i>' + (reserve === null ? '' : '<i class="tn-reserve"></i>') + '<i class="tn-now"></i>' + (delta ? '<i class="tn-step"></i>' : '') + (advised === null ? '' : '<i class="tn-advised"></i>') + '</div>' +
      '<div class="tn-span" aria-hidden="true"><b>' + measured(now) + '</b></div>' + (delta ? '<div class="tn-dim" aria-hidden="true"><b>' + signed(delta, unit) + '</b></div>' : '') + '</div>';
  }
  const blankNodes = '<div class="tn-nodes is-blank" aria-hidden="true">' + ('<div class="tn-node"><h2>&nbsp;</h2>' + ['CPU', 'Memory'].map((name) =>
    '<div class="tn-part is-node" style="--b:0%;--cap:100%"><div class="tn-head"><span class="tn-name">' + name + '</span></div><div class="tn-rule"><i class="tn-cap"></i></div></div>').join('') + '</div>').repeat(2) + '</div>';

  // The title block: what the run would add, whether it fits, and when.
  function blockMarkup(model) {
    const { data, previewAvailable } = model;
    const apply = data.applyPreflight || {};
    const report = data.report || {};
    const zone = data.schedule?.timeZone || 'UTC';
    const last = data.lastApply || {};
    const cell = (label, value, note = '', tone = '') => '<div' + (tone ? ' data-tone="' + tone + '"' : '') + '><dt>' + label + '</dt><dd>' + value + (note ? '<span>' + note + '</span>' : '') + '</dd></div>';
    const total = (label, delta, key, unit) => cell(label, delta === null ? 'Unknown' : delta ? signed(delta, unit) : 'No change',
      previewAvailable ? delta ? measured(apply.currentRequests?.[key]) + ' → ' + measured(apply.projectedRequestsAfterSelected?.[key], unit) : measured(apply.currentRequests?.[key], unit) : '');
    const fit = previewAvailable ? apply.hardFitOk : null;
    const ranAt = dated(last.runAt) ? last.runAt : last.execution?.executed_at;
    const result = executionText(last.status || last.execution?.status);
    const links = list(last.execution?.pull_requests).map(prLink).filter(Boolean).join(' ');
    const measuredOf = [report.summary?.containers_with_metrics, report.summary?.containers_analyzed].map(number);
    return '<dl class="tn-block">' + total('CPU', model.cpuDelta, 'cpu_m', 'm') + total('Memory', model.memoryDelta, 'memory_mi', 'Mi') +
      cell('Node fit', fit === true ? 'Fits' : fit === false ? 'Blocked' : 'Unknown', previewAvailable ? stamp(apply.builtAt, zone) : '', fit === false ? 'danger' : '') +
      cell('Next PRs', data.schedule?.suspended === true ? 'Suspended' : stamp(data.schedule?.nextRunAt, zone)) +
      cell('Last PRs', dated(ranAt) ? stamp(ranAt, zone) : 'None', dated(ranAt) ? [escape(result), links || (!result && number(last.prCount) !== null ? last.prCount + (last.prCount === 1 ? ' PR' : ' PRs') : '')].filter(Boolean).join(' ') : '', result && dated(ranAt) && !/^No changes$/.test(result) ? 'danger' : '') +
      cell('Report', stamp(data.fetch?.lastRunAt, zone), [number(report.metricsCoverageDaysEstimate) === null ? '' : measured(report.metricsCoverageDaysEstimate, ' days'),
        measuredOf[0] !== null && measuredOf[1] !== null && measuredOf[0] < measuredOf[1] ? measuredOf.join(' of ') + ' measured' : ''].filter(Boolean).join(', ')) + '</dl>';
  }

  function renderSummary(model) {
    const fit = model.data.applyPreflight?.nodeFit;
    const reserves = fit?.cpu_headroom?.nodes || {};
    const nodes = model.previewAvailable ? list(fit?.nodes).map((node) => {
      const reserve = Object.hasOwn(reserves, node.name) ? number(reserves[node.name]?.required_cpu_headroom_m) : null;
      return '<div class="tn-node"><h2>' + escape(node.name || 'Unknown node') + '</h2>' + gaugeMarkup(node, 'cpu_m', 'CPU', 'm', reserve) + gaugeMarkup(node, 'memory_mi', 'Memory', 'Mi', null) + '</div>';
    }).join('') : '';
    return (model.previewAvailable ? '' : '<p class="tn-alert"><strong>Preview unavailable</strong> ' + escape(model.data.fetch?.lastFetchOk === false || model.data.fetch?.state !== 'live' ? model.data.fetch?.detail || '' : '') + '</p>') +
      (nodes ? '<div class="tn-nodes">' + nodes + '</div>' : blankNodes) + blockMarkup(model);
  }

  function renderRow(row, model, open = false) {
    const { source, current, recommended } = row;
    const report = row.report || {};
    const zone = model.data.schedule?.timeZone || 'UTC';
    const check = report.restart_assessment;
    // A container is named only when the workload does not already say which one.
    const extra = [source.container === 'main' || source.container === source.workload ? '' : source.container,
      !row.proposal || !row.limitsChanged ? '' : row.limitOnly ? 'limits only' : 'limits too'].filter(Boolean);
    return '<details class="tuning-row" data-tuning-key="' + escape(row.key) + '"' + (open ? ' open' : '') + '><summary>' +
      '<span class="tuning-identity"><strong>' + escape(source.workload || 'Unknown workload') + '</strong>' + extra.map((text) => '<span>' + escape(text) + '</span>').join('') + '</span>' +
      partMarkup(row, 'cpu') + partMarkup(row, 'memory') + '</summary>' +
      '<dl class="tuning-row-detail tuning-evidence">' +
      field('CPU limit', pair(current.limits?.cpu, recommended.limits?.cpu, 'cpu')) +
      field('Memory limit', pair(current.limits?.memory, recommended.limits?.memory, 'memory')) +
      // A proposal is drawn large enough to carry these beside its parts.
      (row.proposal && row.report ? '' : field('CPU p95', measured(report.cpu_p95_m, 'm')) + field('Memory p95', measured(report.mem_p95_mi, 'Mi'))) +
      field('Restarts', measured(report.restarts_window) + ' in ' + escape(model.data.report?.metricsWindow || 'window') + ', ' + measured(report.current_restarts) + ' now') +
      (check?.status ? field('Restart check', escape(humanize(check.reason || check.status)) + (check.excluded_restarts ? ', ' + measured(check.excluded_restarts) + ' excluded' : '')) : '') +
      field('Pods', measured(report.matched_pods) + ' of ' + measured(source.replicas)) +
      (row.notes.length ? field('Notes', row.notes.map((note) => escape(humanize(note))).join(', ')) : '') +
      (row.proposal ? field('Why', escape(row.reason)) : '') +
      field('Container', escape([source.namespace, source.workload, source.container].map(given).join(' / '))) +
      (source.release === source.workload ? '' : field('Release', escape(given(source.release)))) +
      (source.path ? field('File', escape(source.path)) : '') +
      (row.proposal ? field('Preflight', stamp(model.data.applyPreflight?.builtAt, zone)) : '') +
      field('Report', row.report ? stamp(model.data.fetch?.lastRunAt, zone) : 'No matching row') + '</dl></details>';
  }

  const plain = (value) => Array.isArray(value) ? value.map(plain).join(', ') : value && typeof value === 'object' ? Object.entries(value).map(([name, item]) => name + ' ' + plain(item)).join(', ') : String(value ?? 'none').replace(/_/g, ' ');
  function renderDiagnostics(model) {
    const assumptions = model.previewAvailable ? model.data.applyPreflight?.nodeFit?.assumptions : '';
    const policy = Object.entries(model.data.report?.policy || {});
    return (assumptions ? '<p>' + escape(assumptions) + '</p>' : '') +
      (policy.length ? '<dl class="tuning-evidence">' + policy.map(([name, value]) => field(humanize(name), escape(plain(value)))).join('') + '</dl>' : '<p>Policy unavailable</p>');
  }

  function createView(root) {
    const get = (id) => root.querySelector('#' + id);
    const rowsEl = get('tuningRows');
    const noteEl = get('noteFilter');
    const actionEl = get('tuningAction');
    const searchEl = get('searchInput');
    const buttons = Array.from(root.querySelectorAll('[data-tuning-view]'));
    const viewLabels = { selected: 'Proposed', deferred: 'Deferred', unchanged: 'No change', all: 'All' };
    const openRows = new Set();
    let view = 'selected';
    let model = buildModel(null);

    function renderRows(swap = false) {
      let focusKey = null;
      rowsEl.querySelectorAll('[data-tuning-key]').forEach((detail) => {
        if (detail.open) openRows.add(detail.dataset.tuningKey);
        else openRows.delete(detail.dataset.tuningKey);
        if (detail.contains(root.ownerDocument.activeElement)) focusKey = detail.dataset.tuningKey;
      });
      const rows = filterRows(model, { view, action: actionEl.value, note: noteEl.value, query: searchEl.value });
      rowsEl.classList.toggle('is-swapping', swap);
      rowsEl.innerHTML = groupRows(rows).map((group) => '<section class="tuning-group" data-category="' + group.category + '">' +
        // The pressed filter already names a view that holds one kind of row.
        (view === 'selected' || view === 'unchanged' ? '' : '<h2>' + escape(group.label) + ' <span>' + group.rows.length + '</span></h2>') +
        '<div>' + group.rows.map((row) => renderRow(row, model, openRows.has(row.key))).join('') + '</div></section>').join('');
      if (focusKey) {
        const detail = Array.from(rowsEl.querySelectorAll('[data-tuning-key]')).find((row) => row.dataset.tuningKey === focusKey);
        detail?.querySelector('summary').focus({ preventScroll: true });
      }
      buttons.forEach((button) => {
        const key = button.dataset.tuningView;
        button.setAttribute('aria-pressed', String(key === view));
        // The name remains stable; the visible count is supplementary text.
        button.innerHTML = escape(viewLabels[key]) + ' <span aria-hidden="true">' +
          (key === 'selected' && !model.previewAvailable ? '—' : model.counts[key]) + '</span>';
      });
      get('tuningCount').textContent = rows.length && rows.length < model.counts[view] ? rows.length + ' of ' + model.counts[view] : '';
      const empty = get('tuningEmpty');
      // An unavailable preview is already said at the head of the sheet.
      empty.hidden = rows.length !== 0 || (model.reportAvailable && !model.previewAvailable && view === 'selected');
      empty.textContent = !model.reportAvailable ? 'Report unavailable'
        : view === 'selected' && !model.counts.selected ? 'Nothing proposed'
        : 'No matches';
    }

    get('tuningSummary').innerHTML = blankNodes;
    buttons.forEach((button) => button.addEventListener('click', () => { view = button.dataset.tuningView; renderRows(true); }));
    noteEl.addEventListener('change', () => renderRows());
    actionEl.addEventListener('change', () => renderRows());
    searchEl.addEventListener('input', () => renderRows());
    return {
      get preview() { return model.previewAvailable ? model.data.applyPreflight : null; },
      render(payload) {
        model = buildModel(payload);
        const selectedNote = noteEl.value || 'all';
        const notes = [...new Set(model.rows.flatMap((row) => row.notes))];
        if (selectedNote !== 'all' && !notes.includes(selectedNote)) notes.push(selectedNote);
        noteEl.innerHTML = '<option value="all">All notes</option>' + notes.sort().map((note) =>
          '<option value="' + escape(note) + '">' + escape(humanize(note)) + '</option>').join('');
        noteEl.value = selectedNote;
        get('tuningSummary').innerHTML = renderSummary(model);
        get('tuningDiagnostics').innerHTML = renderDiagnostics(model);
        get('tuningRawReport').textContent = payload?.runtime?.latestMarkdown || 'Unavailable';
        get('tuningRawExecution').textContent = payload?.lastApply?.markdown || 'Unavailable';
        renderRows();
      },
    };
  }

  return { buildModel, filterRows, groupRows, renderSummary, renderRow, renderDiagnostics, createView };
});
