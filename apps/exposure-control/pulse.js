/* Pulse: the cluster's readings, every one of them drawn as a line. */
(function (root) {
  'use strict';
  const numeric = (value) => typeof value === 'number' && Number.isFinite(value);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
  const values = (series) => (series?.values || []).map((point) => numeric(point[1]) ? point[1] : null);
  const last = (series) => values(series).findLast(numeric) ?? null;
  // The reading closest to a moment, if there is one close enough to speak for it.
  function near(series, time, within = 900) {
    const usable = (series?.values || []).filter(([at, value]) => numeric(value) && Math.abs(at - time) <= within);
    return usable.length ? usable.reduce((best, point) => Math.abs(point[0] - time) < Math.abs(best[0] - time) ? point : best)[1] : null;
  }
  const byLabel = (metric, key) => new Map((metric?.series || []).map((series) => [series.labels[key], series]));
  const number = (value, digits = 1) => numeric(value) ? value.toLocaleString('en-SG', { maximumFractionDigits: digits }) : '—';
  const fmt = {
    pct: (value) => numeric(value) ? number(value * 100) + '\u00a0%' : '—',
    watts: (value) => numeric(value) ? number(value) + '\u00a0W' : '—',
    sgd: (value) => numeric(value) ? 'S$\u00a0' + value.toFixed(2) : '—',
    cores: (value) => !numeric(value) ? '—' : value < .9995 ? Math.round(value * 1000) + 'm' : number(value, 2) + '\u00a0cores',
    bytes(value) {
      if (!numeric(value)) return '—';
      const unit = value >= 1024 ** 4 ? 4 : value >= 1024 ** 3 ? 3 : value >= 1024 ** 2 ? 2 : value >= 1024 ? 1 : 0;
      return number(value / 1024 ** unit) + '\u00a0' + ['B', 'Ki', 'Mi', 'Gi', 'Ti'][unit];
    },
  };
  // A scrape can be absent from just one metric. Join by timestamp so a gap
  // never shifts the next observation under a different point on the cursor.
  function alignSeries(series) {
    const samples = series.map((item) => new Map(item?.values || []));
    const times = [...new Set(samples.flatMap((map) => [...map.keys()].filter(numeric)))].sort((a, b) => a - b);
    return { times, histories: samples.map((map) => times.map((at) => numeric(map.get(at)) ? map.get(at) : null)) };
  }

  // Names as people say them: "kube-prometheus-stack-grafana" is Grafana, and a
  // static pod does not need the name of the node it is on.
  function workloadName(name, nodes = []) {
    const node = nodes.find((node) => name.endsWith('-' + node));
    return (node ? name.slice(0, -node.length - 1) : name)
      .replace(/^(?:[a-z]+-)?kube-prometheus-stack-(?=.)/, '')
      .replace(/^(.+)-prometheus-\1$/, '$1')
      .replace(/^ts-(.+)-[a-z0-9]{5}$/, '$1');
  }
  const podName = (pod, nodes) => workloadName(pod.replace(/^(.+?)(?:-[a-f0-9]{6,10}-[a-z0-9]{5}|-[a-z0-9]{5}|-\d{1,3})$/, '$1'), nodes);
  const claimName = (claim) => { const [, set] = /^(.+)-db-\1-\d+$/.exec(claim) || []; return workloadName(set || claim); };

  // A day of CPU by workload, busiest first. A workload without a sample where
  // others have one was not running, so its line lies flat; a moment without any
  // sample at all is a break in every line.
  function workloads(metric, nodes = []) {
    const live = metric?.state === 'live' ? metric.series : [];
    const { times, histories } = alignSeries(live);
    const first = times[0];
    const span = times.at(-1) - first || 1;
    const rows = live.map((item, index) => {
      const cores = histories[index].map((value) => value !== null && value >= 0 ? value : null);
      return { key: item.labels.namespace + '/' + item.labels.workload, namespace: item.labels.namespace, name: workloadName(item.labels.workload || '', nodes), cores, total: cores.reduce((sum, value) => sum + (value || 0), 0) };
    }).filter((row) => row.total > 0).sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
    const breaks = (index) => index > 0 && times[index] - times[index - 1] > metric.step * 1.6;
    // A line rises from the workload's own quietest moment, and small swings are
    // drawn larger than life so that they show at all. The figures are exact.
    for (const row of rows) {
      const seen = row.cores.filter(numeric);
      row.low = Math.min(...seen);
      row.swing = Math.max(...seen) - row.low;
    }
    const most = Math.max(0, ...rows.map((row) => row.swing)) || 1;
    for (const row of rows) {
      const lift = row.swing ? Math.pow(row.swing / most, .32) / row.swing : 0;
      row.points = times.flatMap((time, index) => [
        ...(breaks(index) ? [[(times[index - 1] - first) / span, null, null, null]] : []),
        [(time - first) / span, row.cores[index] === null ? 0 : (row.cores[index] - row.low) * lift, row.cores[index], time],
      ]);
    }
    return { times, rows };
  }
  // The busiest in the middle, so a day reads as one range of hills.
  const centred = (rows) => rows.reduce((order, row, index) => { if (index % 2) order.push(row); else order.unshift(row); return order; }, []);

  // The last seven Singapore days of readings, one line each, today last.
  function days(series) {
    const points = timedPoints(series);
    const steps = points.slice(1).map(([at], index) => at - points[index][0]).sort((a, b) => a - b);
    const cadence = steps[Math.floor(steps.length / 2)] || 0;
    const seen = points.map(([, value]) => value).filter(numeric);
    const low = Math.min(...seen);
    const high = Math.max(...seen);
    const level = (value) => value === null ? null : (value - low) / (high - low || 1);
    const rows = new Map();
    const day = (at) => Math.floor((at + 8 * 3600) / 86400);
    const row = (key) => { if (!rows.has(key)) rows.set(key, []); return rows.get(key); };
    points.forEach(([at, value], index) => {
      const key = day(at);
      const [before, was] = points[index - 1] || [];
      const joined = before !== undefined && at - before <= cadence * 1.5;
      if (joined && day(before) !== key && value !== null && was !== null) {
        // Two days share one drawn point at midnight, so both lines reach the edge.
        const share = was + (value - was) * (key * 86400 - 8 * 3600 - before) / (at - before);
        row(day(before)).push([1, level(share), null, null]);
        row(key).push([0, level(share), null, null]);
      } else if (before !== undefined && !joined && day(before) === key) row(key).push([0, null, null, null]);
      row(key).push([(at + 8 * 3600) % 86400 / 86400, level(value), value, at]);
    });
    return [...rows].map(([key, points]) => {
      const date = new Date(key * 86400000);
      return { key: date.toISOString().slice(0, 10), name: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getUTCDay()], points };
    }).filter((row) => row.points.some((point) => point[3] !== null)).slice(-7);
  }

  // The hours to name under a day of readings: every sixth, midnight by its weekday.
  function hourTicks(from, to, every = 6) {
    const ticks = [];
    const step = every * 3600;
    if (!(to > from)) return ticks;
    for (let at = Math.ceil((from + 8 * 3600) / step) * step; at <= to + 8 * 3600; at += step) {
      const hour = at % 86400 / 3600;
      ticks.push({ x: (at - 8 * 3600 - from) / (to - from), label: hour ? String(hour).padStart(2, '0') + ':00' : ['Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed'][Math.floor(at / 86400) % 7] });
    }
    return ticks;
  }

  const round = (value) => Math.round(value * 10) / 10;

  // Lines stacked from back to front, each hiding what stands behind it. A row is
  // { key, name, points: [[x 0–1, height 0–1 or null for a break, reading, time]] }
  // and rises from its own baseline by up to `rise` times the space between rows.
  function ridge(rows, { width, height, rise = 9.5 }) {
    const lead = Math.max(1, ...rows.map((row, index) => Math.max(0, ...row.points.map((point) => point[1] || 0)) * rise - index));
    const gap = (height - 2) / (lead + rows.length - 1);
    const lines = rows.map((row, index) => {
      const base = round(gap * (lead + index));
      const spots = row.points.map(([x, level]) => level === null ? null : [Math.round(x * width), round(base - level * rise * gap)]);
      let line = '';
      let mask = '';
      spots.forEach((spot, i) => {
        if (!spot) return;
        const before = spots[i - 1];
        if (before) {
          const middle = Math.round((before[0] + spot[0]) / 2);
          const curve = 'C' + middle + ' ' + before[1] + ' ' + middle + ' ' + spot[1] + ' ' + spot[0] + ' ' + spot[1];
          line += curve;
          mask += curve;
        } else {
          line += 'M' + spot[0] + ' ' + spot[1];
          mask += 'M' + spot[0] + ' ' + base + 'V' + spot[1];
        }
        if (!spots[i + 1]) mask += 'V' + base + 'z';
      });
      return { ...row, base, spots, line, mask };
    });
    const readable = (line) => lines[line].points.flatMap((point, column) => point[3] === null || !lines[line].spots[column] ? [] : [column]);
    const nearest = (line, x) => readable(line).reduce((best, column) => best === null || Math.abs(lines[line].points[column][0] - x) < Math.abs(lines[line].points[best][0] - x) ? column : best, null);

    // What a point of the drawing shows: the line just above it or just below it,
    // whichever is closer. Lines behind the upper one are hidden there.
    function at(x, y) {
      let above = null;
      let below = null;
      lines.forEach((entry, line) => {
        const column = nearest(line, x);
        if (column === null || Math.abs(entry.points[column][0] - x) > .06) return;
        const spot = { line, column, y: entry.spots[column][1] };
        if (spot.y <= y * height) { above = spot; below = null; }
        else if (!below || spot.y < below.y) below = spot;
      });
      const pick = above && (!below || y * height - above.y <= below.y - y * height) ? above : below;
      return pick && { line: pick.line, column: pick.column };
    }
    function step(from, { line = 0, column = 0 }) {
      const next = clamp(from.line + line, 0, lines.length - 1);
      if (line) return { line: next, column: nearest(next, lines[from.line].points[from.column][0]) };
      const columns = readable(from.line);
      return { line: from.line, column: columns[clamp(columns.indexOf(from.column) + column, 0, columns.length - 1)] };
    }
    let peak = null;
    lines.forEach((entry, line) => entry.points.forEach((point, column) => { if (point[3] !== null && numeric(point[2]) && (!peak || point[2] > lines[peak.line].points[peak.column][2])) peak = { line, column }; }));

    const centre = (lines.length - 1) / 2;
    const svg = '<svg class="art ridge-art" viewBox="0 0 ' + round(width) + ' ' + round(height) + '" preserveAspectRatio="none" aria-hidden="true">' + lines.map((entry, index) =>
      '<g style="--i:' + Math.round(Math.abs(index - centre)) + ';transform-origin:0 ' + entry.base + 'px"><path class="ridge-mask" d="' + entry.mask + '"/><path class="ridge-line" d="' + entry.line + '"/></g>').join('') + '<path class="ridge-hot"/></svg>';
    const has = ({ line, column }) => numeric(lines[line]?.points[column]?.[3]);
    return { svg, lines, at, step, has, peak };
  }

  // Upright lines, one per item and tallest first, each as tall as its share of the
  // whole. The part above what an item asked for is over that; a dash shows the
  // rest of its request while it is being read.
  function spectrum(items) {
    const y = (level) => round(100 - clamp(level) * 100);
    const lines = items.map((item, index) => {
      const x = index + .5;
      const over = numeric(item.mark) && item.mark > 0 && item.level > item.mark;
      return '<g style="--i:' + index + '"' + (item.tone ? ' data-tone="' + esc(item.tone) + '"' : '') + '>' +
        (numeric(item.mark) && item.mark > 0 && item.mark <= 1 ? '<path class="spectrum-mark" d="M' + round(x - .4) + ' ' + y(item.mark) + 'h.8"/>' : '') +
        (numeric(item.level) ? '<path class="spectrum-line" d="M' + x + ' 100V' + y(item.level) + '"/>' : '<path class="spectrum-none" d="M' + round(x - .4) + ' 100h.8"/>') +
        (item.tone === 'restarted' ? '<path class="spectrum-note" d="M' + round(x - .4) + ' 103h.8"/>' : '') +
        (over ? '<path class="spectrum-over" d="M' + x + ' ' + y(item.mark) + 'V' + y(item.level) + '"/>' : '') + '</g>';
    }).join('');
    // Falling heights leave room for names: each sits on its line, clear of the rest.
    let last = Infinity;
    const names = items.flatMap((item, index) => {
      const level = clamp(item.level || 0);
      if (!item.name || level < .05 || last - level < .1 || index > items.length * .6) return [];
      last = level;
      return ['<span style="left:' + round((index + .5) / items.length * 100) + '%;bottom:' + round(level * 100) + '%">' + esc(item.name) + '</span>'];
    }).join('');
    return {
      svg: '<svg class="art spectrum-art" viewBox="0 0 ' + (items.length || 1) + ' 100" preserveAspectRatio="none" aria-hidden="true">' + lines + '</svg><div class="spectrum-names" aria-hidden="true">' + names + '</div>',
      at: (x) => items.length ? { line: 0, column: clamp(Math.floor(x * items.length), 0, items.length - 1) } : null,
      step: (from, { line = 0, column = 0 }) => ({ line: 0, column: clamp(from.column + column - line, 0, items.length - 1) }),
      has: ({ column }) => column < items.length,
      peak: items.length ? { line: 0, column: 0 } : null,
      items,
    };
  }

  // A scale of fine strokes: tall up to what is used, half as tall up to what is
  // requested, and short for what is left.
  function gauge(name, used, requested) {
    const text = fmt.pct(used) + (numeric(requested) ? ', ' + fmt.pct(requested) + ' requested' : '');
    return '<div class="gauge"><dt>' + name + '</dt><dd>' + fmt.pct(used) + '</dd>' +
      '<dd class="gauge-scale" aria-hidden="true" title="' + esc(name + ' ' + text) + '" style="--used:' + round(clamp(used || 0) * 100) + '%;--asked:' + round(clamp(requested || 0) * 100) + '%"></dd>' +
      (numeric(requested) ? '<dd class="gauge-asked" style="--asked:' + round(clamp(requested) * 100) + '%">' + fmt.pct(requested) + ' requested</dd>' : '') + '</div>';
  }

  function machine(model, drawing = '') {
    const ready = model.ready === 1 || model.ready === true;
    const down = model.ready === 0 || model.ready === false;
    const kind = (model.roles || []).includes('control-plane') ? 'Control plane' : model.arch === 'arm64' ? 'Raspberry Pi' : 'Worker';
    const low = model.arch === 'arm64' && (model.lowVoltage === 1 || model.lowVoltage === true);
    const trouble = [down ? 'Not ready' : ready ? '' : 'No reading', low ? 'Low voltage' : ''].filter(Boolean);
    const facts = ready ? [numeric(model.pods) ? number(model.pods, 0) + ' pods' : '', numeric(model.watts) ? fmt.watts(model.watts) : ''].filter(Boolean) : [];
    return '<article class="machine" data-state="' + (trouble.length ? 'trouble' : 'ready') + '">' +
      '<header><h3 title="' + esc([model.arch, model.kernel && 'kernel ' + model.kernel].filter(Boolean).join(', ')) + '">' + esc(model.name) + '</h3>' +
      '<p>' + [kind, ...facts].map((fact) => '<span>' + esc(fact) + '</span>').join('') + trouble.map((fact) => '<strong role="status">' + fact + '</strong>').join('') + '</p></header>' +
      '<dl>' + gauge('CPU', ready ? model.cpu : null, ready ? model.reqCpu : null) + gauge('Memory', ready ? model.mem : null, ready ? model.reqMem : null) + '</dl>' + drawing + '</article>';
  }

  // Prometheus timestamps are seconds. Retain null samples so integration never
  // bridges an explicitly missing interval; infer cadence to catch omitted points.
  function timedPoints(series) {
    const byTime = new Map();
    for (const point of series?.values || []) {
      if (Array.isArray(point) && numeric(point[0])) byTime.set(point[0], numeric(point[1]) && point[1] >= 0 ? point[1] : null);
    }
    return [...byTime].sort((a, b) => a[0] - b[0]);
  }

  // Months of cost as stacks of lines, each line worth the same round sum.
  function months(snapshot, now = Date.now()) {
    const rows = (Array.isArray(snapshot?.months) ? snapshot.months : []).filter((row) =>
      /^\d{4}-(0[1-9]|1[0-2])$/.test(row?.month) && numeric(row.costSgd) && row.costSgd >= 0).slice(-24);
    if (snapshot?.state === 'unavailable') return '<p class="plate-empty">Monthly cost unavailable</p>';
    if (!rows.length) return '<p class="plate-empty">No months recorded yet</p>';
    const max = Math.max(...rows.map((row) => row.costSgd));
    const unit = [.05, .1, .2, .5, 1, 2, 5, 10, 20, 50].find((sum) => max / sum <= 34) || 100;
    const collected = Math.max(...rows.map((row) => Date.parse(row.collectedUntil)).filter(Number.isFinite));
    const overdue = !Number.isFinite(collected) || now - collected > 8 * 86400000;
    const until = Number.isFinite(collected) ? new Date(collected).toLocaleDateString('en-GB', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short' }).replace('Sept', 'Sep') : 'unknown';
    const money = (value) => 'S$\u00a0' + value.toFixed(value > 0 && value < .01 ? 4 : 2);
    return '<ol class="months" aria-label="Electricity cost by month">' + rows.map((row) => {
      const name = new Date(row.month + '-15T00:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'short' }).slice(0, 3); // en-GB says "Sept"
      const short = numeric(row.coveragePercent) && row.coveragePercent < 98;
      const reading = row.month + ': ' + money(row.costSgd) + (row.final ? '' : ' so far') + ', ' + (numeric(row.coveragePercent) ? number(row.coveragePercent, 1) + '% of samples' : 'coverage unknown') + (row.month <= '2026-10' ? ', Iris from 28 Oct' : '');
      return '<li tabindex="0" title="' + esc(reading) + '" aria-label="' + esc(reading) + '"' + (short || !row.final ? ' data-open' : '') + '><i style="--lines:' + Math.max(row.costSgd > 0 ? 1 : 0, Math.round(row.costSgd / unit)) + '"></i><b>' + money(row.costSgd) + '</b><span>' + name + (row.final ? '' : ' so far') + (short ? '<br>' + number(row.coveragePercent, 0) + '% recorded' : '') + '</span></li>';
    }).join('') + '</ol><p class="months-key"' + (overdue ? ' data-overdue' : '') + '>' + (overdue ? 'Last collected ' + until : 'Each line is ' + money(unit)) + '</p>';
  }

  function power(series, tariff) {
    const points = timedPoints(series);
    const end = points.at(-1)?.[0] ?? null;
    const intervals = points.slice(1).map((point, index) => point[0] - points[index][0]).sort((a, b) => a - b);
    const middle = Math.floor(intervals.length / 2);
    const cadence = intervals.length ? intervals.length % 2 ? intervals[middle] : (intervals[middle - 1] + intervals[middle]) / 2 : 0;
    function integrate(duration) {
      let seconds = 0;
      let wattSeconds = 0;
      const start = end === null ? null : end - duration;
      for (let index = 1; index < points.length; index++) {
        const [from, first] = points[index - 1];
        const [to, second] = points[index];
        if (first === null || second === null || to - from > cadence * 1.5) continue;
        const lower = Math.max(start, from);
        const upper = Math.min(end, to);
        if (upper <= lower) continue;
        const atLower = first + (second - first) * (lower - from) / (to - from);
        const atUpper = first + (second - first) * (upper - from) / (to - from);
        wattSeconds += (atLower + atUpper) / 2 * (upper - lower);
        seconds += upper - lower;
      }
      // Range queries can end up to one step short of the requested window.
      // Permit that small edge deficit, while keeping material gaps explicit.
      const sufficient = seconds / duration >= .98 && duration - seconds <= cadence + .001;
      const state = sufficient ? 'complete' : seconds > 0 ? 'partial' : 'unavailable';
      return { mean: seconds ? wattSeconds / seconds : null, kwh: seconds ? wattSeconds / 3600000 : null, coverage: { state, hours: seconds / 3600, ratio: clamp(seconds / duration), start, end } };
    }
    const recent = integrate(86400);
    const week = integrate(7 * 86400);
    const rate = numeric(tariff) && tariff >= 0 ? tariff : null;
    const kwh24h = recent.coverage.state === 'complete' ? recent.mean * 24 / 1000 : null;
    return {
      nowWatts: points.findLast((point) => numeric(point[1]))?.[1] ?? null,
      tariff: rate,
      mean24h: recent.mean,
      mean7d: week.mean,
      kwh24h,
      sgdPerDay: kwh24h !== null && rate !== null ? kwh24h * rate : null,
      sgd30d: week.coverage.state === 'complete' && rate !== null ? week.mean * 24 * 30 / 1000 * rate : null,
      observedKwh24h: recent.kwh,
      observedKwh7d: week.kwh,
      coverage24h: recent.coverage,
      coverage7d: week.coverage,
    };
  }

  // Fit only observations, preserving their timestamps. A gap never shortens the
  // elapsed time or becomes an invented zero/measurement.
  function projectFull(samples, stepSeconds) {
    if (!Array.isArray(samples)) return null;
    const byTime = new Map();
    samples.forEach((sample, index) => {
      const paired = Array.isArray(sample);
      const timestamp = paired ? sample[0] : numeric(stepSeconds) && stepSeconds > 0 ? index * stepSeconds : null;
      const value = paired ? sample[1] : sample;
      if (numeric(timestamp)) byTime.set(timestamp, numeric(value) && value >= 0 ? value : null);
    });
    const observed = [...byTime].filter(([, value]) => numeric(value)).sort((a, b) => a[0] - b[0]);
    if (observed.length < 12 || observed.at(-1)[0] - observed[0][0] < 86400) return null;
    const origin = observed[0][0];
    const points = observed.map(([timestamp, value]) => [(timestamp - origin) / 86400, value]);
    const meanX = points.reduce((sum, [x]) => sum + x, 0) / points.length;
    const meanY = points.reduce((sum, [, y]) => sum + y, 0) / points.length;
    let covariance = 0;
    let variance = 0;
    for (const [x, y] of points) {
      covariance += (x - meanX) * (y - meanY);
      variance += (x - meanX) ** 2;
    }
    const slope = covariance / variance;
    if (!numeric(slope) || slope <= 1e-12) return null;
    const fittedNow = meanY + slope * (points.at(-1)[0] - meanX);
    const days = (1 - fittedNow) / slope;
    return numeric(days) ? Math.max(0, days) : null;
  }

  function joinPvcs(metrics = {}) {
    function keyed(metric) {
      const result = new Map();
      if (metric?.state && metric.state !== 'live') return result;
      for (const series of metric?.series || []) {
        const { namespace, persistentvolumeclaim } = series.labels || {};
        if (typeof namespace !== 'string' || !namespace || typeof persistentvolumeclaim !== 'string' || !persistentvolumeclaim) continue;
        result.set(namespace + '|' + persistentvolumeclaim, series);
      }
      return result;
    }
    const inventory = keyed(metrics.pvc_class);
    const utilization = keyed(metrics.pvc_util);
    const usedBytes = keyed(metrics.pvc_used);
    const capacityBytes = keyed(metrics.pvc_capacity);
    const requestedBytes = keyed(metrics.pvc_requested);
    const history = keyed(metrics.pvc_util_7d);
    const nonnegative = (series) => { const value = last(series); return numeric(value) && value >= 0 ? value : null; };
    return [...inventory].map(([key, item]) => {
      const used = nonnegative(usedBytes.get(key));
      const capacity = nonnegative(capacityBytes.get(key));
      const requested = nonnegative(requestedBytes.get(key));
      const recordedUtil = nonnegative(utilization.get(key));
      const util = recordedUtil ?? (used !== null && capacity > 0 ? used / capacity : null);
      const measured = util !== null;
      return {
        key,
        name: item.labels.persistentvolumeclaim,
        namespace: item.labels.namespace,
        storageClass: item.labels.storageclass || 'unknown',
        util, used, capacity, requested, measured,
        daysToFull: measured ? projectFull(history.get(key)?.values, metrics.pvc_util_7d?.step) : null,
      };
    });
  }

  function joinPods(metrics = {}) {
    function keyed(metric, activePhase = false) {
      const result = new Map();
      if (metric?.state && metric.state !== 'live') return result;
      for (const series of metric?.series || []) {
        const { namespace, pod } = series.labels || {};
        if (typeof namespace !== 'string' || !namespace || typeof pod !== 'string' || !pod || (activePhase && last(series) !== 1)) continue;
        // Queries already aggregate containers by namespace and pod. Never sum
        // duplicate exporter observations, or memory and restart counts double.
        result.set(namespace + '|' + pod, series);
      }
      return result;
    }
    const inventory = keyed(metrics.pod_info);
    const requests = keyed(metrics.pod_mem_request);
    const usage = keyed(metrics.pod_mem_usage);
    const restarts = keyed(metrics.pod_restarts_24h);
    const phases = keyed(metrics.pod_phase, true);
    const observed = (series) => { const value = last(series); return numeric(value) && value >= 0 ? value : null; };
    return [...inventory].filter(([, series]) => typeof series.labels.node === 'string' && series.labels.node.trim()).map(([key, item]) => {
      const request = observed(requests.get(key));
      const used = observed(usage.get(key));
      return { key, name: item.labels.pod, namespace: item.labels.namespace, node: item.labels.node, request, usage: used, ratio: used !== null && request > 0 ? used / request : null, restarts: observed(restarts.get(key)), phase: phases.get(key)?.labels.phase || 'unknown' };
    });
  }

  // Restarts, in words. A span reads in its largest whole unit.
  function span(ms) {
    if (!numeric(ms) || ms < 0) return '';
    const minutes = Math.floor(ms / 60000);
    if (minutes < 1) return 'under a minute';
    if (minutes < 60) return minutes + '\u00a0min';
    const hours = Math.floor(minutes / 60);
    return hours < 48 ? hours + '\u00a0h' : Math.floor(hours / 24) + '\u00a0d';
  }
  const words = (reason) => String(reason || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, (first) => first.toUpperCase());
  // Exit codes above 128 are 128 plus the signal that ended the process.
  const SIGNALLED = { 130: 'Interrupted', 134: 'Aborted', 137: 'Killed', 139: 'Crashed', 143: 'Stopped' };
  function stopped(entry = {}) {
    const code = Number.isInteger(entry.exitCode) ? entry.exitCode : null;
    const ran = numeric(entry.startedAt) && numeric(entry.stoppedAt) ? 'ran ' + span(entry.stoppedAt - entry.startedAt) : '';
    const exit = code === null ? '' : 'exit ' + code;
    if (entry.reason === 'OOMKilled') {
      const limit = numeric(entry.memoryLimit) ? fmt.bytes(entry.memoryLimit) : '';
      const used = numeric(entry.memory?.peak) ? 'peaked ' + fmt.bytes(entry.memory.peak) + (limit ? ' of ' + limit : '') : limit ? 'limit ' + limit : '';
      return { why: 'Out of memory', detail: [used, ran].filter(Boolean).join(' · '), tone: 'high' };
    }
    const named = entry.reason && !/^(Error|Completed)$/.test(entry.reason) ? words(entry.reason) : '';
    const why = named || (code === 0 ? 'Exited cleanly' : SIGNALLED[code] || (code === null ? 'Stopped' : 'Failed'));
    return { why, detail: [exit, ran].filter(Boolean).join(' · '), tone: '' };
  }
  // Memory before an out-of-memory stop: one line for the run that stopped, a
  // quieter one for the run after it, the limit dashed and the stop in red.
  // `memory` is { from, step, values, after, peak, peakAt } in ms and bytes;
  // `time` formats a moment for the labels under it.
  function memoryTrace(memory, { limit, stoppedAt, time = (ms) => new Date(ms).toISOString().slice(11, 16) } = {}) {
    const values = memory?.values || [];
    const after = memory?.after || [];
    const count = values.length;
    if (count < 2 || !numeric(memory.peak)) return '';
    const top = Math.max(numeric(limit) ? limit : 0, ...values.filter(numeric), ...after.filter(numeric)) * 1.08;
    const x = (index) => round(index / (count - 1) * 100);
    const y = (bytes) => round(100 - bytes / top * 100);
    const path = (series) => series.map((value, index) => numeric(value) ? (numeric(series[index - 1]) ? 'L' : 'M') + x(index) + ' ' + y(value) : '').join('');
    const at = (ms) => round(clamp((ms - memory.from) / memory.step / (count - 1)) * 100);
    const stop = numeric(stoppedAt) ? at(stoppedAt) : null;
    const peak = [at(memory.peakAt), round(memory.peak / top * 100)];
    const label = 'Memory over the three hours before it stopped: peaked ' + fmt.bytes(memory.peak) + (numeric(limit) ? ' of a ' + fmt.bytes(limit) + ' limit' : '');
    return '<div class="trace" role="img" aria-label="' + esc(label) + '">' +
      '<svg class="trace-art" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="trace-after" d="' + path(after) + '"/><path class="trace-line" d="' + path(values) + '"/></svg>' +
      (numeric(limit) ? '<i class="trace-limit" style="bottom:' + round(limit / top * 100) + '%"></i><span class="trace-mark" style="bottom:' + round(limit / top * 100) + '%">limit ' + fmt.bytes(limit) + '</span>' : '') +
      (stop === null ? '' : '<i class="trace-stop" style="left:' + stop + '%"></i><span class="trace-time is-stop" style="left:' + stop + '%">' + esc(time(stoppedAt)) + '</span>') +
      '<span class="trace-peak" style="left:' + peak[0] + '%;bottom:' + peak[1] + '%">' + fmt.bytes(memory.peak) + '</span>' +
      '<span class="trace-time is-start">' + esc(time(memory.from)) + '</span></div>';
  }

  function standing(state = {}, at = Date.now()) {
    if (state.state === 'running') {
      const up = numeric(state.since) ? 'up ' + span(at - state.since) : '';
      return state.ready === false ? { text: 'Not ready', detail: up, tone: 'high' } : { text: 'Running', detail: up, tone: '' };
    }
    if (state.state === 'waiting') {
      return state.reason === 'CrashLoopBackOff' ? { text: 'Crash loop', detail: 'waiting to retry', tone: 'high' } : { text: words(state.reason) || 'Waiting', detail: '', tone: 'high' };
    }
    if (state.state === 'terminated') return { text: words(state.reason) || 'Stopped', detail: '', tone: '' };
    if (state.state === 'gone') return { text: 'Replaced', detail: 'pod is gone', tone: '' };
    return { text: '—', detail: '', tone: '' };
  }

  const Pulse = {
    numeric, esc, clamp, values, last, near, byLabel, fmt, number, alignSeries, workloadName, podName, claimName, workloads, centred, days, hourTicks, ridge, spectrum, machine, months, power, projectFull, joinPvcs, joinPods, span, stopped, standing, memoryTrace,
    async fetch(names, range = '24h') {
      const response = await root.fetch('/api/metrics?' + new URLSearchParams({ names: names.join(','), range }), { signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error('Metrics unavailable (' + response.status + ')');
      const snapshot = await response.json();
      if (!snapshot || !Number.isFinite(Date.parse(snapshot.at)) || !snapshot.metrics || names.some((name) => !snapshot.metrics[name] || !Array.isArray(snapshot.metrics[name].series))) {
        throw new Error('Invalid metrics response');
      }
      return snapshot;
    },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Pulse;
  else root.Pulse = Pulse;
})(typeof window !== 'undefined' ? window : globalThis);
