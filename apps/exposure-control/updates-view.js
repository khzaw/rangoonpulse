/* Updates page for the control panel: one model from the image report, the
   chart report, Renovate status and the activity feed, and the markup for it.
   Owns no data and performs no I/O. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./update-policy.js'));
  else root.UpdatesView = factory(root.UpdatePolicy);
})(typeof window === 'object' ? window : globalThis, function (defaultPolicy) {
  'use strict';

  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

  function ms(value) {
    const time = Date.parse(String(value || ''));
    return Number.isFinite(time) ? time : null;
  }

  function ago(value, now) {
    const time = ms(value);
    if (time === null) return '';
    const seconds = Math.max(0, ((now ?? Date.now()) - time) / 1000);
    if (seconds < 60) return 'now';
    if (seconds < 3600) return Math.floor(seconds / 60) + 'm';
    if (seconds < 86400) return Math.floor(seconds / 3600) + 'h';
    return Math.floor(seconds / 86400) + 'd';
  }

  /* ------------------------------------------------------------ versions */

  function versionParts(value) {
    const match = String(value || '').match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
    return match ? [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0)] : null;
  }

  function sameVersion(left, right) {
    return String(left || '').replace(/^v/, '') === String(right || '').replace(/^v/, '');
  }

  // How far a version moves: major, minor or patch; a rebuilt floating tag is
  // a build. Unparseable tags say nothing rather than guess.
  function bump(from, to) {
    if (from && to && sameVersion(from, to)) return 'build';
    const a = versionParts(from);
    const b = versionParts(to);
    if (!a || !b) return '';
    if (a[0] !== b[0]) return 'major';
    if (a[1] !== b[1]) return 'minor';
    if (a[2] !== b[2]) return 'patch';
    return '';
  }

  // A version as it is read aloud: no leading v, and a build tag by its commit.
  function shortVersion(value) {
    const text = String(value || '');
    const build = text.match(/^(?:\d{9,}|sha)-([0-9a-f]{7})[0-9a-f]*$/i);
    return build ? build[1] : text.replace(/^v(?=\d)/, '');
  }

  // The new version in parts; one that changed carries what it was. Whole
  // segments count, so 0.25.221 to 0.25.232 changes 232, and a dot between two
  // changed numbers goes with them.
  function diff(from, to) {
    const split = (value) => shortVersion(value).split(/([.+_-])/);
    const was = split(from);
    const now = split(to);
    const parts = [];
    const add = (text, old) => {
      const last = parts[parts.length - 1];
      if (!text) return;
      if (!last || (last.was === undefined) !== (old === undefined)) parts.push(old === undefined ? { text } : { text, was: old });
      else { last.text += text; if (old !== undefined) last.was += old; }
    };
    if (was.length === now.length) {
      const moved = now.map((text, index) => text !== was[index]);
      now.forEach((text, index) => add(text, moved[index] || (text === '.' && moved[index - 1] && moved[index + 1]) ? was[index] : undefined));
      return parts;
    }
    let head = 0;
    while (head < now.length && head < was.length && now[head] === was[head]) head += 1;
    let tail = 0;
    while (tail < now.length - head && tail < was.length - head && now[now.length - 1 - tail] === was[was.length - 1 - tail]) tail += 1;
    add(now.slice(0, head).join(''));
    add(now.slice(head, now.length - tail).join(''), was.slice(head, was.length - tail).join(''));
    add(now.slice(now.length - tail).join(''));
    return parts;
  }

  function shortDigest(value) {
    const match = String(value || '').match(/sha256:([0-9a-f]{7})/i);
    return match ? match[1].toLowerCase() : '';
  }

  /* --------------------------------------------------------------- links */

  function githubRepo(repository) {
    const repo = String(repository || '').replace(/\.git$/i, '').trim();
    return /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : '';
  }

  // Where to read about a new image: its release notes when the registry
  // implies a source repository, otherwise its tag listing.
  function imageLinks(imageRepo) {
    const parts = String(imageRepo || '').replace(/^[a-z]+:\/\//i, '').split('/').filter(Boolean);
    if (parts.length < 2) return [];
    const registry = parts[0].toLowerCase();
    const path = parts.slice(1);
    if (registry === 'docker.io' || registry === 'index.docker.io') {
      const page = path[0] === 'library' ? '_/' + path.slice(1).join('/') : 'r/' + path.join('/');
      return [{ label: 'Registry', href: 'https://hub.docker.com/' + page + '/tags' }];
    }
    if (registry === 'ghcr.io' && path.length >= 2) {
      return [
        { label: 'Releases', href: 'https://github.com/' + path[0] + '/' + path[1] + '/releases' },
        { label: 'Registry', href: 'https://ghcr.io/' + path.join('/') },
      ];
    }
    if (registry === 'lscr.io' && path[0] === 'linuxserver' && path[1]) {
      return [{ label: 'Releases', href: 'https://github.com/linuxserver/docker-' + path[1] + '/releases' }];
    }
    if (registry === 'quay.io') {
      return [{ label: 'Registry', href: 'https://quay.io/repository/' + path.join('/') + '?tab=tags' }];
    }
    return [];
  }

  function chartLinks(item) {
    const chart = String(item && item.chart || '').trim();
    return chart ? [{ label: 'Registry', href: 'https://artifacthub.io/packages/search?ts_query_web=' + encodeURIComponent(chart) + '&sort=relevance' }] : [];
  }

  // A code search for the line that pins this version, so the change is one
  // click from its manifest.
  function gitSearchLink(item, kind, repository) {
    const repo = githubRepo(repository);
    if (!repo) return null;
    let query = '';
    if (kind === 'chart') {
      if (item && item.chart) query = '"chart: ' + item.chart + '"';
    } else {
      const parts = String(item && (item.imageRepo || item.image) || '').split('@')[0].split('/').filter(Boolean);
      const path = parts.length > 1 && /[.:]/.test(parts[0]) ? parts.slice(1) : parts;
      const name = (path[0] === 'library' ? path.slice(1) : path).join('/').replace(/:[^/]*$/, '');
      if (name) query = '"' + name + '"';
    }
    return query ? { label: 'Git', href: 'https://github.com/' + repo + '/search?q=' + encodeURIComponent(query) + '&type=code' } : null;
  }

  /* --------------------------------------------------------------- lanes */

  // The poster in reading order: what to merge, what is moving, what has no PR
  // and why. Held updates move with something else, so they stay off it.
  const LANES = ['review', 'moving', 'stuck', 'held'];

  function pullUrl(renovate, number) {
    const repo = githubRepo(renovate.repository);
    return repo && number ? 'https://github.com/' + repo + '/pull/' + number : '';
  }

  // Where an update stands, in words that say who moves it next. The longer
  // reason rides along as a tooltip.
  function stateFor(workflow, item, context) {
    const { renovate, commitsUnread, now } = context;
    const run = renovate.activeRun || null;
    const why = workflow.detail || '';
    const state = (lane, label, href) => ({ kind: workflow.kind, lane, label, why, href: href || '' });
    switch (workflow.kind) {
      case 'open-pr':
        return { ...state('review', 'Review PR #' + workflow.number, workflow.url), number: workflow.number };
      case 'merged': {
        const waited = ms(workflow.at) === null ? 0 : now - ms(workflow.at);
        return state('moving', waited > 3600000 ? 'Merged ' + ago(workflow.at, now) + ' ago, still not live' : 'Merged, rolling out', workflow.url);
      }
      case 'queued':
        return state('moving', 'PR queued', renovate.dashboardIssueUrl);
      case 'scheduled':
        return state('moving', 'PR scheduled', renovate.dashboardIssueUrl);
      case 'approval':
        return state('stuck', 'PR needs approval', renovate.dashboardIssueUrl);
      case 'error':
        return state('stuck', 'No PR: Renovate failed', renovate.dashboardIssueUrl);
      case 'closed':
        return state('stuck', 'PR closed, not merged', pullUrl(renovate, workflow.number) || renovate.dashboardIssueUrl);
      case 'chart-managed':
      case 'version-policy':
        return state('held', '');
      default:
        break;
    }
    // Not knowing whether there is a PR is not the same as having none.
    const unread = { ...state('stuck', 'GitHub didn’t answer'), why: 'Its PRs and commits could not be read, so this update may already have a PR.' };
    if (!renovate.configured) return renovate.error ? unread : { ...state('stuck', 'No PR: Renovate is off'), why: 'Renovate is not connected. Change the version in Git.' };
    if (workflow.kind === 'floating') return state('stuck', 'No PR: Git only says ' + item.currentVersion);
    if (workflow.kind === 'untracked') return state('stuck', 'No PR: Renovate can’t see it');
    if (workflow.kind === 'skipped') return state('stuck', 'No PR: Renovate skips it');
    if (run) return { ...state('moving', 'Renovate is running', run.url), why: 'A Renovate run is in progress and may open its PR.' };
    if (commitsUnread) return unread;
    if (workflow.kind === 'new') return state('moving', 'PR comes with the next run');
    return state('stuck', 'No PR');
  }

  function baseRow(item, kind, context) {
    const from = item.currentVersion || '';
    const to = item.latestVersion || '';
    const source = kind === 'chart'
      ? [item.chart, item.repo].filter(Boolean).join(' · ')
      : String(item.imageRepo || item.image || '').replace(/^docker\.io\/(library\/)?/, '');
    const refs = (kind === 'chart' ? chartLinks(item) : imageLinks(item.imageRepo || item.image));
    const git = gitSearchLink(item, kind, context.renovate.repository);
    if (git) refs.push(git);
    return {
      item,
      id: kind + ':' + (item.namespace || '') + '/' + (item.name || item.id || ''),
      kind,
      name: String(item.name || item.id || (kind === 'chart' ? 'release' : 'workload')),
      namespace: String(item.namespace || ''),
      source,
      from,
      to,
      bump: bump(from, to),
      toDigest: shortDigest(item.detail),
      detail: String(item.detail || ''),
      statusText: String(item.statusText || ''),
      refs,
    };
  }

  // The row says what its PR will do, which a registry report from this morning
  // may not know. A major PR names only its major, so there the report knows more.
  function retarget(row, title, context) {
    const update = context.policy.parseTitle(title);
    if (!update || context.policy.coversVersion(update.to, row.to)) return row;
    const known = context.policy.findDependency(row.item, context.renovate, row.kind);
    const to = (known && known.updates || []).find((version) => context.policy.coversVersion(update.to, version)) || update.to;
    return { ...row, to, bump: bump(row.from, to) };
  }

  // An open PR no report row accounts for: newer than the last registry check,
  // or for something that never runs as a workload, such as a GitHub Action.
  function prRows(pr, tracked, context) {
    const { policy, renovate } = context;
    const update = policy.parseTitle(pr.title);
    const state = stateFor({ kind: 'open-pr', number: pr.number, url: pr.url, detail: pr.title }, null, context);
    // Renovate lists the version it found beside each dependency, which tells
    // the members of a family such as Immich from what merely shares its name.
    const target = (row) => ((policy.findDependency(row.item, renovate, row.kind) || {}).updates || []).find((version) => update && policy.coversVersion(update.to, version));
    const owners = tracked.filter((row) => policy.titleScore(pr.title, { ...row.item, latestVersion: target(row) || '' }, row.kind) > 0);
    if (owners.length) return owners.map((row) => ({ ...retarget({ ...row, to: '' }, pr.title, context), state }));
    // Two dependencies can share a name, such as the rust image and the rust
    // toolchain, so the one that is due this version goes first.
    const named = update && !update.family ? (renovate.detectedDependencies || []).filter((dependency) => policy.packageKey(dependency.name) === policy.packageKey(update.subject)) : [];
    const known = named.find((dependency) => (dependency.updates || []).some((version) => policy.coversVersion(update.to, version))) || named[0];
    const from = known ? policy.bareVersion(known.currentValue) : '';
    const to = update ? (known && (known.updates || []).find((version) => policy.coversVersion(update.to, version))) || update.to : '';
    const title = String(pr.title || '').replace(/^[a-z]+(?:\([^)]*\))?!?:\s*/i, '');
    return [{ id: 'pr:' + pr.number, kind: 'pr', name: update ? update.scope || projectName(update.subject) : title, namespace: '', source: update ? update.subject : title, from, to, bump: bump(from, to), toDigest: '', detail: '', statusText: '', refs: [], state }];
  }

  // One PR is one line however many workloads it moves, and so is one version
  // of one thing: a chart that forty releases share is a single update.
  function mergeRows(rows) {
    const groups = new Map();
    for (const row of rows) {
      const key = row.state.number ? '#' + row.state.number : [row.kind, row.source, row.to, row.toDigest, row.state.label].join(' ');
      groups.set(key, [...(groups.get(key) || []), row]);
    }
    return [...groups.values()].map((group) => {
      if (group.length === 1) return group[0];
      const names = group.map((row) => row.name).sort((a, b) => a.localeCompare(b));
      const name = names.length === 2 ? names.join(' + ') : (group[0].kind === 'chart' ? group[0].item.chart : projectName(group[0].source)) + ' ×' + names.length;
      return { ...group[0], name, names };
    });
  }

  // The release a chart-managed image belongs to, by the name they share.
  function parentRelease(row, charts) {
    const owner = charts.filter((chart) => chart.namespace === row.namespace && row.name.startsWith(chart.name + '-'))
      .sort((a, b) => b.name.length - a.name.length)[0];
    return owner ? owner.item.chart || owner.name : '';
  }

  function searchText(row) {
    return [row.name, row.namespace, row.kind, row.source, row.from, row.to, row.detail, row.state && row.state.label]
      .filter(Boolean).join(' ').toLowerCase();
  }

  function matches(row, filter) {
    if (filter.kind && filter.kind !== 'all' && row.kind !== filter.kind) return false;
    return !filter.query || searchText(row).includes(filter.query);
  }

  // vaultwarden/server is vaultwarden, linuxserver/docker-jackett is jackett.
  function projectName(subject) {
    const parts = subject.split('/');
    const last = parts.pop().replace(/^docker-/, '').replace(/[:@].*$/, '');
    return parts.length && /^(?:server|app|web|api)$/.test(last) ? parts.pop() : last;
  }

  // What Renovate and Flux image automation landed in Git, newest first. A
  // merged Renovate PR carries the name of whoever merged it, so its message
  // decides, not its author.
  function landedFrom(activity, policy = defaultPolicy) {
    const events = activity && Array.isArray(activity.events) ? activity.events : [];
    return events.flatMap((event) => {
      if (!event || event.kind !== 'commit' || !event.actor) return [];
      const text = String(event.text || '');
      const flux = event.actor.name === 'flux';
      const update = policy.parseTitle(text);
      const image = flux && text.match(/^update (\S+) image$/i);
      if (!update && !flux && event.actor.name !== 'renovate') return [];
      const subject = update ? update.subject : image ? image[1] : text;
      const state = (event.tags || []).find(([key]) => key === 'state');
      return [{
        id: event.id,
        at: event.at,
        kind: /helm release|chart/i.test(text) ? 'chart' : !flux && / action /i.test(text) ? 'action' : 'image',
        name: update && update.scope || projectName(subject),
        to: shortVersion(update ? update.to : image ? String(event.detail || '').split('→').pop().trim() : ''),
        by: flux ? 'image automation' : 'renovate',
        state: state ? state[1] : '',
        links: Array.isArray(event.links) ? event.links : [],
        title: text,
      }];
    });
  }

  // Those by day, each name once a day at the version it ended on.
  function landedDays(rows, options) {
    const { now = Date.now(), timeZone } = options || {};
    const date = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    const title = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric' });
    const today = date.format(now);
    const days = new Map();
    for (const row of rows) {
      const at = ms(row.at);
      if (at === null) continue;
      const key = date.format(at);
      if (!days.has(key)) days.set(key, { key, title: key === today ? 'Today' : title.format(at), rows: [] });
      const day = days.get(key);
      if (!day.rows.some((other) => other.name === row.name)) day.rows.push(row);
    }
    // Upgrades read before the builds of our own sites.
    for (const day of days.values()) day.rows.sort((a, b) => (a.by === 'renovate' ? 0 : 1) - (b.by === 'renovate' ? 0 : 1));
    return [...days.values()];
  }

  function buildModel(input) {
    const options = input || {};
    const policy = options.policy || defaultPolicy;
    const renovate = options.renovate || {};
    const now = options.now ?? Date.now();
    const filter = {
      kind: options.kind || 'all',
      query: String(options.query || '').trim().toLowerCase(),
    };
    const commitsUnread = Boolean(options.activity && options.activity.sources && options.activity.sources.git === 'unavailable');
    const context = { policy, renovate, commitsUnread, now };
    const landed = landedFrom(options.activity, policy);
    const merged = landed.filter((row) => row.by === 'renovate')
      .map((row) => ({ title: row.title, at: row.at, url: row.links[0] ? row.links[0].href : '' }));

    const available = [];
    const unchecked = [];
    const current = [];
    for (const [kind, payload] of [['image', options.images], ['chart', options.charts]]) {
      const items = payload && Array.isArray(payload.items) ? payload.items : [];
      for (const item of items) {
        if (!item) continue;
        const row = baseRow(item, kind, context);
        if (item.status === 'update') {
          const workflow = policy.classifyUpdate(item, renovate, payload.checkedAt, { kind, merged });
          const state = stateFor(workflow, item, context);
          available.push({ ...(state.number ? retarget(row, workflow.detail, context) : row), state });
        } else if (item.status === 'current') {
          current.push(row);
        } else {
          row.reason = row.detail || row.statusText || 'unknown';
          unchecked.push(row);
        }
      }
    }
    const all = [...available, ...unchecked, ...current].sort((a, b) => a.name.localeCompare(b.name));

    // Every open Renovate PR has a line here, whatever the registries say. One
    // that has just merged stays on GitHub's cached list for a moment.
    const done = new Set([...available.map((row) => row.state.number), ...merged.map((commit) => commit.title)]);
    const extra = (renovate.openPrs || []).filter((pr) => !done.has(Number(pr.number)) && !done.has(pr.title))
      .flatMap((pr) => prRows(pr, all, context));

    const size = { major: 0, minor: 1, patch: 2, build: 3, '': 4 };
    const waiting = mergeRows([...available, ...extra])
      .sort((a, b) => LANES.indexOf(a.state.lane) - LANES.indexOf(b.state.lane) || size[a.bump] - size[b.bump] || a.name.localeCompare(b.name));
    const rows = waiting.filter((row) => row.state.lane !== 'held');
    const charts = all.filter((row) => row.kind === 'chart');
    const held = waiting.filter((row) => row.state.lane === 'held').map((row) => ({ ...row, parent: parentRelease(row, charts) }));
    current.sort((a, b) => a.name.localeCompare(b.name));
    unchecked.sort((a, b) => a.name.localeCompare(b.name));

    const days = landedDays(landed, options);
    const inLane = (lane) => rows.filter((row) => row.state.lane === lane).length;
    const found = (kind) => all.filter((row) => matches(row, { ...filter, kind })).length;

    const failed = [['Images', options.images], ['Charts', options.charts]].filter(([, payload]) => payload && payload.error);
    const down = failed.length === 2 && !all.length;

    return {
      filter,
      rows,
      held,
      unchecked,
      days,
      index: all.filter((row) => matches(row, filter)),
      counts: {
        available: rows.length,
        review: inLane('review'),
        moving: inLane('moving'),
        stuck: inLane('stuck'),
        held: held.length,
        unchecked: unchecked.length,
        current: current.length,
        tracked: all.length,
        images: found('image'),
        charts: found('chart'),
        landed: days.reduce((sum, day) => sum + day.rows.length, 0),
      },
      reportsLoaded: Boolean(options.images && options.charts),
      down,
      errors: failed.map(([label, payload]) => (down ? '' : label + ': ') + payload.error),
    };
  }

  /* -------------------------------------------------------------- markup */

  function linkMarkup(link, label) {
    return '<a href="' + escape(link.href) + '" target="_blank" rel="noreferrer"' + (link.title ? ' title="' + escape(link.title) + '"' : '') + '>' +
      escape(label || link.label) + '<span class="sr-only"> (new tab)</span></a>';
  }

  // Type set to its measure: how wide a line runs, in em, in Inter Tight Bold
  // tracked -.045em, the bare side of its first glyph, which hangs outside, and
  // how far a tail such as the p in pg16 falls out of the line.
  const NARROW = { ' ': .2, '.': .31, '-': .44, 1: .4, 2: .6, 5: .62, 7: .56, f: .36, i: .24, j: .24, l: .24, r: .38, t: .36, a: .56, c: .56, e: .57, s: .53, m: .89, w: .82, M: .89, W: 1.01 };
  const FLUSH = '17acdegoqs';
  const TAILS = /[gjpqy_,;()]/;
  function breadth(text) {
    return [...String(text)].reduce((sum, char) => sum + (NARROW[char] ?? .66) - .045, 0);
  }
  function setting(text, beside) {
    const total = breadth(text) + (beside ? .3 * breadth(beside) + .32 : 0);
    const bearing = /[tfvwxyTVWXY]/.test(text[0]) ? 0 : FLUSH.includes(text[0]) ? .016 : .031;
    return '--breadth:' + total.toFixed(2) + ';--hang:' + bearing + (TAILS.test(text) ? ';--drop:.18' : '');
  }

  // One line of the poster: the new version as large as the sheet allows, only
  // what changed picked out, and the old one small at the far edge. A rebuilt
  // tag keeps its name, so there the new digest is what changed.
  function rowMarkup(row, index) {
    const build = row.bump === 'build';
    const parts = build || !row.to ? [{ text: shortVersion(row.to) || 'PR #' + row.state.number }] : diff(row.from, row.to);
    const aside = build ? row.toDigest : row.to ? shortVersion(row.from) : '';
    const spoken = build ? shortVersion(row.to) + ', new build ' + row.toDigest : !row.to ? parts[0].text : (row.from ? shortVersion(row.from) + ' to ' : '') + shortVersion(row.to);
    const state = row.state.href ? linkMarkup({ href: row.state.href, title: row.state.why }, row.state.label)
      : '<span title="' + escape(row.state.why) + '">' + escape(row.state.label) + '</span>';
    return '<li class="up-row" data-lane="' + escape(row.state.lane) + '" style="--i:' + index + ';' + setting(parts.map((part) => part.text).join(''), aside) + '">' +
      '<div class="up-head"><h2 title="' + escape(row.names ? row.names.join(', ') : row.source) + '">' + escape(row.name) + '</h2><span class="up-state">' + state + '</span>' +
        '<span class="up-links">' + row.refs.map((ref) => linkMarkup(ref)).join('') + '</span></div>' +
      '<p class="up-type"><span class="sr-only">' + escape(spoken) + '</span>' +
        '<span class="up-to" aria-hidden="true">' + parts.map((part) => part.was === undefined ? escape(part.text) : '<b data-was="' + escape(part.was) + '"><i>' + escape(part.text) + '</i></b>').join('') + '</span>' +
        '<span class="up-from" aria-hidden="true">' + (build ? '<b>' + escape(aside) + '</b>' : escape(aside)) + '</span></p>' +
    '</li>';
  }

  function sayMarkup(text, name) {
    return '<p class="up-type ' + name + '" style="' + setting(text) + '"' + (name === 'is-waiting' ? ' aria-hidden="true"' : '') + '><span class="up-to">' + escape(text) + '</span></p>';
  }

  function posterMarkup(model) {
    if (!model.reportsLoaded) return sayMarkup('0.0.0', 'is-waiting') + '<p class="sr-only">Loading…</p>';
    const errors = [...new Set(model.errors)].map((error) => '<p class="up-error">' + escape(error) + '</p>').join('');
    const { rows, counts } = model;
    if (model.down) return sayMarkup('Unavailable', 'is-down') + errors;
    if (!rows.length) return errors || sayMarkup(counts.unchecked ? 'No confirmed updates' : counts.held ? 'Nothing to merge' : 'All current', 'is-clear');
    return errors + '<ol class="up-rows' + (rows.length > 4 ? ' is-many' : '') + '" style="--n:' + rows.length + ';--half:' + Math.ceil(rows.length / 2) + '">' + rows.map(rowMarkup).join('') + '</ol>';
  }

  function landedMarkup(model) {
    if (!model.days.length) return '';
    return '<section class="up-block"><h2 id="updatesLanded">Landed</h2><div class="up-days">' + model.days.map((day, index) =>
      '<div class="up-day" style="--i:' + index + '"><h3>' + escape(day.title) + '</h3><ul>' + day.rows.map((row) => {
        const pending = row.state === 'pending';
        const name = row.links[0] ? linkMarkup({ href: row.links[0].href, title: row.title }, row.name) : escape(row.name);
        return '<li' + (pending ? ' class="is-pending"' : '') + '>' + name + ' <span>' + escape(row.to) + '</span>' + (pending ? '<span class="sr-only">, rolling out</span>' : '') + '</li>';
      }).join('') + '</ul></div>').join('') + '</div></section>';
  }

  function reasonsMarkup(id, title, groups) {
    return '<section class="up-block"><h2 id="' + id + '">' + title + '</h2><dl class="up-reasons">' +
      [...groups].sort((a, b) => b[1].length - a[1].length).map(([reason, entries]) => '<dt>' + escape(reason) + '</dt><dd>' + entries.join('') + '</dd>').join('') +
    '</dl></section>';
  }

  function grouped(rows, reasonFor, entryFor) {
    const reasons = new Map();
    for (const row of rows) {
      const reason = reasonFor(row);
      reasons.set(reason, [...(reasons.get(reason) || []), entryFor(row)]);
    }
    return reasons;
  }

  // Newer versions that arrive with something else, by what brings them.
  function heldMarkup(model) {
    if (!model.held.length) return '';
    return reasonsMarkup('updatesHeld', 'Held', grouped(model.held,
      (row) => row.state.kind === 'version-policy' ? row.state.why.replace(/\.$/, '') : row.parent ? 'Comes with the ' + row.parent + ' chart' : 'Comes with its chart or operator',
      (row) => '<span title="' + escape(row.state.why) + '">' + escape(row.name) + ' <span>' + escape(changeLabel({ currentVersion: shortVersion(row.from), latestVersion: shortVersion(row.to) })) + '</span></span>'));
  }

  // What the registries would not answer for, by the reason they gave.
  function uncheckedMarkup(model) {
    if (!model.unchecked.length) return '';
    return reasonsMarkup('updatesUnchecked', 'Unchecked', grouped(model.unchecked,
      (row) => row.reason.replace(/^./, (char) => char.toUpperCase()).replace(/(?: from https?:\S+)?\.?$/, ''),
      (row) => row.refs[0] ? linkMarkup(row.refs[0], row.name) : '<span>' + escape(row.name) + '</span>'));
  }

  // Everything tracked: a name opens its releases, a version the line in Git.
  function indexMarkup(model) {
    if (!model.reportsLoaded) return '';
    if (!model.index.length) return '<p>No match</p>';
    return '<ul>' + model.index.map((row) => {
      const git = row.refs.find((ref) => ref.label === 'Git');
      const home = row.refs.find((ref) => ref.label !== 'Git');
      const version = shortVersion(row.from) || '–';
      return '<li>' + (home ? linkMarkup({ href: home.href, title: row.source }, row.name) : '<span>' + escape(row.name) + '</span>') +
        (git ? linkMarkup({ href: git.href, title: row.from }, version) : '<span>' + escape(version) + '</span>') + '</li>';
    }).join('') + '</ul>';
  }

  // The bar: what the page holds. A count further down the page jumps to it.
  function countsMarkup(model) {
    if (!model.reportsLoaded || model.down) return '';
    const c = model.counts;
    const jump = (id, count, word) => count ? '<button type="button" data-updates-jump="' + id + '">' + count + ' ' + word + '</button>' : '';
    return '<span>' + c.available + (c.available === 1 ? ' update' : ' updates') + '</span>' +
      jump('updatesHeld', c.held, 'held') + jump('updatesLanded', c.landed, 'landed') + jump('updatesUnchecked', c.unchecked, 'unchecked');
  }

  // Renovate's PRs as GitHub counts them, none included, and its run while it is
  // running or has failed. A list GitHub would not refresh says how old it is.
  function renovateMarkup(renovate, now) {
    if (!renovate || !renovate.configured) return '';
    const run = renovate.activeRun || renovate.lastRun || null;
    const failed = !renovate.activeRun && run && run.conclusion && run.conclusion !== 'success';
    const repo = githubRepo(renovate.repository);
    const prs = Number(renovate.openPrCount || 0);
    const age = renovate.error ? ago(renovate.checkedAt, now) : '';
    return (repo ? linkMarkup({ href: 'https://github.com/' + repo + '/pulls?q=is%3Apr+is%3Aopen+label%3Arenovate' }, (prs || 'No') + (prs === 1 ? ' open PR' : ' open PRs') + (age && age !== 'now' ? ' ' + age + ' ago' : '')) : '') +
      (run && run.url && (renovate.activeRun || failed) ? linkMarkup({ href: run.url }, 'Run #' + (run.runNumber || '') + (failed ? ' ' + run.conclusion : '')) : '');
  }

  // The button that starts it says how long ago it last ran.
  function renovateLabel(renovate, now) {
    if (!renovate) return 'Run Renovate';
    if (!renovate.configured) return renovate.error ? 'Renovate unavailable' : 'Renovate off';
    const run = renovate.activeRun || renovate.lastRun || null;
    const age = run ? ago(renovate.activeRun ? run.createdAt || run.updatedAt : run.updatedAt, now) : '';
    return (renovate.activeRun ? 'Renovating' : 'Run Renovate') + (age ? ' <span>' + escape(renovate.activeRun || age === 'now' ? age : age + ' ago') + '</span>' : '');
  }

  function bodyMarkup(model) {
    return posterMarkup(model) + heldMarkup(model) + landedMarkup(model) + uncheckedMarkup(model);
  }

  // The Overview digest shows a floating-tag rebuild as a build, not "x → x".
  function changeLabel(item) {
    const from = item && item.currentVersion || '?';
    const to = item && item.latestVersion || '?';
    return bump(from, to) === 'build' ? from + ' · new build' : from + ' → ' + to;
  }

  return {
    ago,
    bump,
    diff,
    shortVersion,
    imageLinks,
    chartLinks,
    gitSearchLink,
    landedFrom,
    landedDays,
    buildModel,
    countsMarkup,
    renovateMarkup,
    renovateLabel,
    bodyMarkup,
    indexMarkup,
    changeLabel,
  };
});
