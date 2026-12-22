/* Activity page for the control panel: the words, counts and rows of one timeline. Owns no data. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Feed = factory();
})(typeof window === 'object' ? window : globalThis, function () {
  'use strict';

  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const listed = (events) => (Array.isArray(events) ? events : []);
  const areasOf = (event) => (Array.isArray(event.areas) && event.areas.length ? event.areas : event.area ? [event.area] : []);

  /* ---------------------------------------------------------------- time */

  const TIME_ZONE = 'Asia/Singapore';
  const HOUR = 3600000;
  const clockFormat = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const dayFormat = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, weekday: 'short', day: '2-digit', month: 'short' });
  const fullFormat = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

  const clock = (date) => clockFormat.format(date);
  function dayLabel(date) {
    const parts = Object.fromEntries(dayFormat.formatToParts(date).map((part) => [part.type, part.value]));
    return parts.weekday + ' ' + parts.day + ' ' + parts.month.slice(0, 3); // en-GB says "Sept"
  }

  // How long a current condition has held: 14m, 2h, 3d.
  function age(date, now) {
    const minutes = Math.max(0, Math.floor((now - date.getTime()) / 60000));
    if (minutes < 60) return minutes + 'm';
    if (minutes < 1440) return Math.floor(minutes / 60) + 'h';
    return Math.min(999, Math.floor(minutes / 1440)) + 'd';
  }

  // Events in each of the last 24 clock hours, the current one last.
  function hours(events, now) {
    const current = Math.floor((now ?? Date.now()) / HOUR) * HOUR;
    const slots = Array.from({ length: 24 }, (_, index) => ({ at: current - (23 - index) * HOUR, count: 0, failed: false }));
    for (const event of listed(events)) {
      const slot = slots[23 + Math.floor((Date.parse(event.at) - current) / HOUR)];
      if (!slot) continue;
      slot.count += 1;
      if (event.failed) slot.failed = true;
    }
    return slots;
  }

  /* --------------------------------------------------------------- state */

  const STATES = { 'in-sync': 'In sync', syncing: 'Syncing', stalled: 'Stalled', unknown: 'No signal' };
  const stateOf = (state) => (Object.hasOwn(STATES, state) ? state : 'unknown');

  function headlineMarkup(state) {
    const word = STATES[stateOf(state)];
    return '<span class="sr-only">Activity: ' + word.toLowerCase() + '</span><span class="feed-word" style="--letters:' + word.length + '" aria-hidden="true">' + word + '</span>';
  }

  function countersMarkup(summary) {
    const s = summary || {};
    return [['commits', s.commits], ['rollouts', s.rollouts], ['failed', s.failed]].map(([label, value]) => {
      const known = Number.isFinite(value);
      return '<div' + (label === 'failed' && known && value > 0 ? ' data-tone="danger"' : '') + '><dt>' + label + '</dt>' +
        '<dd>' + (known ? '<span data-roll="' + Math.round(value) + '">' + Math.round(value) + '</span>' : '<span aria-label="unavailable">—</span>') + '</dd></div>';
    }).join('') + '<div><dt>' + (Number(s.hours) || 24) + ' h</dt></div>';
  }

  // Speaks only when a source could not be read.
  function statusLine(payload) {
    const missing = Object.entries((payload && payload.sources) || {}).filter(([, state]) => state !== 'live').map(([name]) => name);
    return missing.length ? 'No ' + missing.join(', ') : '';
  }

  /* ------------------------------------------------------------- filters */

  const VIEWS = [
    { id: 'all', label: 'All', test: () => true },
    { id: 'people', label: 'People', test: (event) => event.actor?.kind === 'person' },
    { id: 'bots', label: 'Bots', test: (event) => event.actor?.kind === 'bot' },
    { id: 'rollouts', label: 'Rollouts', test: (event) => event.kind === 'rollout' || event.kind === 'reconcile' },
    { id: 'failed', label: 'Failed', test: (event) => Boolean(event.failed) },
  ];
  const areaOf = (view) => (String(view || '').startsWith('area:') ? String(view).slice(5) : '');

  function select(events, view) {
    const area = areaOf(view);
    if (area) return listed(events).filter((event) => areasOf(event).includes(area));
    return listed(events).filter((VIEWS.find((candidate) => candidate.id === view) || VIEWS[0]).test);
  }

  // A chosen area joins the fixed views, and choosing it again lets it go.
  function filtersMarkup(events, view) {
    const area = areaOf(view);
    const current = area || VIEWS.some((candidate) => candidate.id === view) ? view : 'all';
    const failed = select(events, 'failed').length;
    const key = (id, label) => '<button type="button" class="feed-key" data-feed-view="' + escape(id) + '" aria-pressed="' + (id === current) + '">' + label + '</button>';
    return VIEWS.map(({ id, label }) => key(id, label + (id === 'failed' && failed ? '&nbsp;' + failed : ''))).join('') + (area ? key('area:' + area, escape(area)) : '');
  }

  // The busiest areas with as many rows as choosing one would show.
  function areasMarkup(events, view, limit = 9) {
    const counts = new Map();
    for (const event of listed(events)) for (const area of areasOf(event)) counts.set(area, (counts.get(area) || 0) + 1);
    const rows = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
    return rows.map(([area, count], index) => '<li><button type="button" data-feed-view="area:' + escape(area) + '" aria-pressed="' + (view === 'area:' + area) + '" style="--i:' + index + ';--share:' + (count / rows[0][1] * 100).toFixed(1) + '%"><span>' + escape(area) + '</span>' + count + '</button></li>').join('');
  }

  /* ----------------------------------------------------------------- rows */

  // A subject without the prefix that the area column already gives.
  function subject(text, areas) {
    const [, prefix, rest] = /^([^:\s]+): (.+)$/s.exec(String(text ?? '')) || [];
    return rest && (prefix === 'chore(deps)' || areas.includes(prefix)) ? rest[0].toUpperCase() + rest.slice(1) : String(text ?? '');
  }

  // Only what the row does not already say: a healthy outcome, a failure its
  // subject names and a reason its detail spells out all go without a tag.
  const SAID = new Set(['applied', 'deployed', 'succeeded', 'failed', 'running']);
  function tagsMarkup(event) {
    return listed(event.tags).filter(([key, value]) => key !== 'rev' && !SAID.has(value) && !(key === 'reason' && (event.detail || !event.failed))).map(([key, value]) => {
      const open = key === 'auth' && value === 'none';
      const words = open ? 'no sign-in' : ['auth', 'state', 'status', 'reason', 'ttl'].includes(key) ? value : key + ' ' + value;
      return '<span class="feed-tag"' + (open || value === 'pending' ? ' data-tone="warning"' : '') + '>' + escape(words) + '</span>';
    }).join('');
  }

  function progressMarkup(progress) {
    if (!progress) return '';
    const label = escape(progress.label || 'in progress');
    if (!Number.isFinite(progress.ratio)) return '<span class="feed-meter is-indeterminate" role="progressbar" aria-label="' + label + '"></span>';
    const percent = Math.max(0, Math.min(100, progress.ratio * 100));
    return '<span class="feed-meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(percent) + '" aria-label="' + label + '" style="--done:' + percent.toFixed(1) + '%"></span><span class="feed-tag">' + label + '</span>';
  }

  function rowMarkup(event, options) {
    const o = options || {};
    const date = new Date(event.at);
    const valid = !Number.isNaN(date.getTime());
    const stamp = !valid ? '--:--' : event.pinned ? age(date, o.now ?? Date.now()) : clock(date);
    const areas = areasOf(event);
    // Only repository links the server built are followed. The first one is the subject.
    const links = listed(event.links).filter((link) => /^https:\/\/github\.com\//.test(String(link?.href || '')));
    const anchor = (link, label) => '<a href="' + escape(link.href) + '" target="_blank" rel="noreferrer">' + label + '</a>';
    const text = escape(subject(event.text, areas));
    const notes = (event.detail ? '<span class="feed-note">' + escape(event.detail) + '</span>' : '') +
      (event.quote ? '<span class="feed-note" title="' + escape((event.quote.actor?.name || 'unknown') + ' ' + clock(new Date(event.quote.at)) + (Number(event.quote.more) > 0 ? ', ' + Number(event.quote.more) + ' more' : '')) + '">' + escape(subject(event.quote.text, areas)) + '</span>' : '');
    return '<li class="feed-row' + (o.fresh ? ' is-new' : '') + '" data-id="' + escape(event.id) + '" data-tone="' + escape(event.tone || 'neutral') + '" style="--i:' + (Number(o.index) || 0) + '">' +
      '<time' + (valid ? ' datetime="' + date.toISOString() + '" title="' + escape(fullFormat.format(date)) + ' SGT"' : '') + '>' + (event.pinned && valid ? '<span class="sr-only">for </span>' : '') + stamp + '</time>' +
      '<span class="feed-who">' + escape(event.actor?.name || 'unknown') + '</span>' +
      '<p class="feed-text"><span>' + (links.length ? anchor(links[0], text) : text) + links.slice(1).map((link) => ' ' + anchor(link, escape(link.label))).join('') + '</span>' + tagsMarkup(event) + progressMarkup(event.progress) + notes + '</p>' +
      (event.area ? '<button type="button" class="feed-area" data-feed-view="area:' + escape(event.area) + '">' + escape(event.area) + '</button>' : '') + '</li>';
  }

  // Current conditions first under "Now", then one group per Singapore day.
  function listMarkup(events, options) {
    const o = options || {};
    const list = listed(events);
    const limit = Math.max(1, Number(o.limit) || 40);
    if (!list.length) return '<p class="feed-none">' + escape(o.empty || 'Nothing') + '</p>';
    const fresh = o.fresh instanceof Set ? o.fresh : new Set();
    const groups = [];
    list.slice(0, limit).forEach((event, index) => {
      const date = new Date(event.at);
      const label = event.pinned ? 'Now' : Number.isNaN(date.getTime()) ? 'Undated' : dayLabel(date);
      if (!groups.length || groups[groups.length - 1].label !== label) groups.push({ label, rows: [] });
      groups[groups.length - 1].rows.push(rowMarkup(event, { fresh: fresh.has(event.id), index, now: o.now }));
    });
    return groups.map((group) => '<section class="feed-day"><h2>' + escape(group.label) + '</h2><ol>' + group.rows.join('') + '</ol></section>').join('') +
      (list.length > limit ? '<button type="button" class="feed-key feed-more" data-feed-more>Older ' + (list.length - limit) + '</button>' : '');
  }

  // Rows that are still to come.
  const waitingMarkup = (rows) => '<ol aria-hidden="true">' + '<li class="feed-row is-waiting"><time>--:--</time></li>'.repeat(rows) + '</ol>';

  return { STATES, VIEWS, escape, clock, dayLabel, age, hours, stateOf, headlineMarkup, countersMarkup, statusLine, select, filtersMarkup, areasMarkup, subject, rowMarkup, listMarkup, waitingMarkup };
});
