/* Drawing helpers for the ten looks. Pure functions: they own no data and touch no DOM. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Looks = factory();
})(typeof window === 'object' ? window : globalThis, function () {
  'use strict';

  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const round = (value) => Math.round(value * 100) / 100;

  /* ------------------------------------------------------------ overview */

  // A day of samples as hourly means; an hour without a reading stays null.
  function hours(values, columns = 24) {
    const samples = Array.isArray(values) ? values : [];
    return Array.from({ length: columns }, (_, column) => {
      const from = Math.floor(column * samples.length / columns);
      const seen = samples.slice(from, Math.max(from + 1, Math.floor((column + 1) * samples.length / columns))).filter(Number.isFinite);
      return seen.length ? seen.reduce((sum, value) => sum + value, 0) / seen.length : null;
    });
  }

  // Those hours as one flat field standing on zero, no gaps between them, the
  // current hour set apart. `full` is the value that fills the frame.
  function field(means, { width = 240, height = 100, full = 1 } = {}) {
    const columns = means.length;
    const step = width / columns;
    const tops = means.map((mean) => mean === null ? null : round(height - clamp(mean / (full || 1), .006, 1) * height));
    const block = (top, column) => top === null ? '' : 'M' + round(column * step) + ' ' + height + 'V' + top + 'h' + round(step) + 'V' + height + 'z';
    // Neighbours share one outline, so no seam shows between them.
    let past = '';
    for (let column = 0; column < columns - 1; column += 1) {
      if (tops[column] === null) continue;
      if (column === 0 || tops[column - 1] === null) past += 'M' + round(column * step) + ' ' + height;
      past += 'V' + tops[column] + 'H' + round((column + 1) * step);
      if (column === columns - 2 || tops[column + 1] === null) past += 'V' + height + 'z';
    }
    return '<svg class="field art" viewBox="0 0 ' + width + ' ' + height + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<path d="' + past + '"/><path class="field-now" d="' + block(tops[columns - 1], columns - 1) + '"/></svg>';
  }

  /* ---------------------------------------------------------------- jobs */

  const MINUTE = 60000;
  const DAY = 1440 * MINUTE;
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // One cron field as the sorted values it allows, or null when it is not one.
  function cronField(text, low, high, names, base) {
    const values = new Set();
    const read = (part) => {
      const named = names ? names.findIndex((name) => name.toLowerCase() === part.toLowerCase()) : -1;
      return named >= 0 ? named + base : /^\d+$/.test(part) ? Number(part) : NaN;
    };
    for (const item of String(text).split(',')) {
      const [range, stride, extra] = item.split('/');
      const step = stride === undefined ? 1 : Number(stride);
      const [from, to] = range === '*' ? [low, high] : range.split('-').map(read);
      const last = to !== undefined ? to : stride === undefined ? from : high;
      if (extra !== undefined || !(step >= 1) || !(from >= low) || !(last <= high) || from > last) return null;
      for (let value = from; value <= last; value += step) values.add(value);
    }
    return [...values].sort((a, b) => a - b);
  }

  // The five standard fields. As in Kubernetes, a job limited by both date and
  // weekday runs when either matches.
  function cron(expression) {
    const fields = String(expression || '').trim().split(/\s+/);
    if (fields.length !== 5) return null;
    const [minutes, hours, dates, months, week] = [
      cronField(fields[0], 0, 59), cronField(fields[1], 0, 23), cronField(fields[2], 1, 31),
      cronField(fields[3], 1, 12, MONTHS, 1), cronField(fields[4], 0, 7, WEEKDAYS, 0),
    ];
    if (!minutes || !hours || !dates || !months || !week) return null;
    const weekdays = [...new Set(week.map((day) => day % 7))].sort((a, b) => a - b);
    return { fields, minutes, hours, dates, months, weekdays, anyDate: fields[2] === '*', anyWeekday: fields[4] === '*' };
  }

  // The wall clock of a zone at an instant, written as if that clock were UTC.
  const zones = new Map();
  function wall(at, timeZone) {
    if (!zones.has(timeZone)) zones.set(timeZone, new Intl.DateTimeFormat('en-GB', { timeZone: timeZone || 'UTC', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }));
    const part = Object.fromEntries(zones.get(timeZone).formatToParts(at).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute);
  }
  function instant(clock, timeZone) {
    const guess = 2 * clock - wall(clock, timeZone);
    return guess - (wall(guess, timeZone) - clock);
  }

  // Every run after `from`, up to `to`, at most `limit` of them.
  function cronRuns(expression, timeZone, from, to, limit = 300) {
    const plan = cron(expression);
    const runs = [];
    if (!plan) return runs;
    try {
      const end = wall(to, timeZone);
      for (let day = Math.floor(wall(from, timeZone) / DAY) * DAY; day <= end; day += DAY) {
        const date = new Date(day);
        const onDate = plan.dates.includes(date.getUTCDate());
        const onWeekday = plan.weekdays.includes(date.getUTCDay());
        if (!plan.months.includes(date.getUTCMonth() + 1) || !(plan.anyDate || plan.anyWeekday ? onDate && onWeekday : onDate || onWeekday)) continue;
        for (const hour of plan.hours) for (const minute of plan.minutes) {
          const at = instant(day + (hour * 60 + minute) * MINUTE, timeZone);
          if (at > from && at <= to) runs.push(at);
          if (runs.length >= limit) return runs;
        }
      }
    } catch { /* an unknown zone has no runs to show */ }
    return runs;
  }
  const cronNext = (expression, timeZone, now) => cronRuns(expression, timeZone, now, now + 400 * DAY, 1)[0] ?? null;

  const two = (value) => String(value).padStart(2, '0');
  const ordinal = (value) => value + (value % 100 > 10 && value % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][value % 10] || 'th');

  // "Every 15 min", "Daily 02:30", "Mon, Thu 04:40"; what has no short name stays cron.
  function cronWords(expression) {
    const plan = cron(expression);
    if (!plan) return String(expression || '');
    const [minute, hour] = plan.fields;
    const allMonths = plan.months.length === 12;
    const daily = plan.anyDate && plan.anyWeekday && allMonths;
    const step = (text) => (/^\*\/(\d+)$/.exec(text) || [])[1];
    if (daily && hour === '*') {
      if (minute === '*') return 'Every minute';
      if (step(minute)) return 'Every ' + step(minute) + ' min';
      if (plan.minutes.length === 1) return 'Hourly :' + two(plan.minutes[0]);
    }
    if (daily && step(hour) && plan.minutes.length === 1) return 'Every ' + step(hour) + ' h';
    if (plan.minutes.length * plan.hours.length > 3) return plan.fields.join(' ');
    const times = plan.hours.flatMap((h) => plan.minutes.map((m) => two(h) + ':' + two(m))).join(', ');
    if (daily) return 'Daily ' + times;
    const week = plan.weekdays.map((day) => (day + 6) % 7).sort((a, b) => a - b);
    const run = week.length > 2 && week[week.length - 1] - week[0] === week.length - 1;
    const name = (day) => WEEKDAYS[(day + 1) % 7];
    const days = [
      plan.anyWeekday ? '' : run ? name(week[0]) + '–' + name(week[week.length - 1]) : week.map(name).join(', '),
      plan.anyDate ? '' : plan.dates.map((date) => allMonths ? ordinal(date) : String(date)).join(', '),
    ].filter(Boolean);
    if (!allMonths) days.push([days.pop(), plan.months.map((month) => MONTHS[month - 1]).join(', ')].join(' ').trim());
    return days.join(', ') + ' ' + times;
  }

  // How far round the dial an instant sits: midnight at the top, 0 to 1.
  const turnOf = (at, timeZone) => (wall(at, timeZone) % DAY) / DAY;

  // A 24-hour face with one numbered ring per job, the busiest outside. A run
  // inside the coming day is a solid mark, one further off a faint mark at its hour.
  function dial(jobs, { now, timeZone }) {
    const C = 300;
    const spot = (turn, radius) => {
      const angle = (turn - .25) * 2 * Math.PI;
      return round(C + Math.cos(angle) * radius) + ' ' + round(C + Math.sin(angle) * radius);
    };
    const mark = (turn, inner, outer) => 'M' + spot(turn, inner) + 'L' + spot(turn, outer);
    const hour = Array.from({ length: 24 }, (_, index) => index);
    const gap = jobs.length > 1 ? Math.min(35, 140 / (jobs.length - 1)) : 0;
    const scale = '<path class="dial-scale" d="' + hour.map((h) => mark(h / 24, 268, h % 6 ? 273 : 277)).join('') + '"/>' +
      hour.filter((h) => h % 2 === 0).map((h) => {
        const [x, y] = spot(h / 24, 290).split(' ');
        return '<text class="dial-hour" x="' + x + '" y="' + y + '"' + (h % 6 ? '' : ' data-main') + '>' + (h || 24) + '</text>';
      }).join('');
    const plans = jobs.map((job) => {
      const runs = job.suspended ? [] : cronRuns(job.schedule, job.timeZone, now, now + DAY);
      const next = runs.length || job.suspended ? null : cronNext(job.schedule, job.timeZone, now);
      return { job, turns: runs.map((run) => turnOf(run, timeZone)), next: next === null ? null : turnOf(next, timeZone), dense: runs.length > 24 };
    });
    // The ring numbers share one hour near the foot, clear of the hand and of
    // every mark but those of a crowded ring, which gives up the one beneath.
    const apart = (a, b) => Math.abs((a - b + 1.5) % 1 - .5);
    const taken = [turnOf(now, timeZone), ...plans.flatMap(({ turns, next, dense }) => dense ? [] : next === null ? turns : [next])];
    const foot = [12, 13, 11, 14, 10, 15, 9, 16, 8].map((h) => h / 24).find((turn) => taken.every((used) => apart(turn, used) > .03)) ?? .5;
    const half = Math.min(13, gap ? gap * .36 : 13);
    const marks = [];
    const names = [];
    const rings = plans.map(({ job, turns, next, dense }, index) => {
      const radius = round(250 - index * gap);
      const id = ' data-ring="' + escape(job.id) + '"';
      // Marks travel in hour groups, so a crowded ring stays a handful of paths.
      const groups = new Map();
      for (const turn of turns.length < 300 ? turns : []) {
        if (dense && apart(turn, foot) < .004) continue;
        const onHour = Math.abs(turn * 24 - Math.round(turn * 24)) < .001;
        const reach = dense ? (onHour ? half * .8 : half * .42) : half;
        const key = Math.floor(turn * 24 + .0001) % 24;
        groups.set(key, (groups.get(key) || '') + mark(turn, radius - reach, radius + reach));
      }
      const ring = '<g' + id + ' style="--i:' + index + '"' + (job.state ? ' data-state="' + escape(job.state) + '"' : '') + '>';
      marks.push(ring + '<g class="dial-runs' + (dense ? ' is-dense' : '') + '">' + [...groups].sort((a, b) => a[0] - b[0]).map(([key, d]) => '<path style="--h:' + key + '" d="' + d + '"/>').join('') + '</g></g>');
      const [x, y] = spot(foot, radius).split(' ');
      names.push('<text class="dial-name"' + id + ' x="' + x + '" y="' + y + '">' + (index + 1) + '</text>');
      return ring +
        '<circle class="dial-track" cx="300" cy="300" r="' + radius + '" pathLength="1"' + (turns.length >= 300 ? ' data-solid' : '') + '/>' +
        (next === null ? '' : '<path class="dial-later" style="--h:' + Math.floor(next * 24) + '" d="' + mark(next, radius - half, radius + half) + '"/>') +
        (job.state === 'running' ? '<circle class="dial-run" cx="300" cy="300" r="' + radius + '" pathLength="1"/>' : '') +
        '<circle class="dial-hit" cx="300" cy="300" r="' + radius + '" stroke-width="' + Math.max(12, gap || 30) + '"/></g>';
    }).join('');
    const sheet = (name, body) => '<svg class="art ' + name + '" viewBox="0 0 600 600" aria-hidden="true">' + body + '</svg>';
    return sheet('dial-face', scale + rings) + sheet('dial-marks', marks.join('')) + sheet('dial-names', names.join(''));
  }

  /* ------------------------------------------------------- public access */

  // How far along its ruler the time left on a share reaches, 0 to 1. The eight
  // steps are equal, so a quarter of an hour and a whole day both show; between
  // two marks the time runs by ratio, and no expiry covers the lot.
  const MARKS = [.25, .5, 1, 2, 6, 12, 24];
  function reach(hoursLeft) {
    if (hoursLeft === null) return 1;
    const step = MARKS.findIndex((mark) => hoursLeft <= mark);
    if (step < 0) return 7 / 8;
    return (step + (step ? Math.log(hoursLeft / MARKS[step - 1]) / Math.log(MARKS[step] / MARKS[step - 1]) : Math.max(0, hoursLeft) / MARKS[0])) / 8;
  }

  // Science Gothic opens from half its normal width to double. Measures below are
  // in em at those three settings, and run in a straight line between them.
  const HALF = 50;
  const NORMAL = 100;
  const DOUBLE = 200;
  const CAPS = .7; // height of a capital
  const LEAD = .13; // between two lines, and at most
  const SNUG = .22;
  const SPACE = [.42, .7, 1.2]; // between two names
  // The bare side of a first and a last letter hangs outside the measure, so the
  // ink of every line meets the margin. Letters not listed have none.
  const BARE = [
    { BDEFHIKLMNPR: [.038, .098, .155], CGOQU: [.031, .087, .147], S: [.015, .058, .12], J: [.018, .05, .073] },
    { HIJMNU: [.036, .097, .153], GOQ: [.029, .081, .144], BCS: [.015, .062, .122], DE: [.021, .053, .095], FPR: [.009, .032, .075] },
  ];
  const bare = (side, letter) => (Object.entries(BARE[side]).find(([letters]) => letters.includes(letter)) || [0, [0, 0, 0]])[1];
  // `advance` is how far the name runs, bare sides and all, at the three settings.
  // looks.css sets the space inside a name .06em tighter, so that it stays one name.
  function ink(text, advance) {
    const [left, right] = [bare(0, text[0]), bare(1, text[text.length - 1])];
    const spaces = text.split(' ').length - 1;
    return { left, right, width: advance.map((width, k) => width - left[k] - right[k] - spaces * .06) };
  }
  const at = ([half, normal, double], setting) => setting < NORMAL
    ? half + (normal - half) * (setting - HALF) / (NORMAL - HALF)
    : normal + (double - normal) * (setting - NORMAL) / (DOUBLE - NORMAL);
  // The setting at which samples come to `room`, or the nearest there is.
  function toFill([half, normal, double], room) {
    if (room <= half) return HALF;
    if (room >= double) return DOUBLE;
    return room < normal ? HALF + (NORMAL - HALF) * (room - half) / (normal - half) : NORMAL + (DOUBLE - NORMAL) * (room - normal) / (double - normal);
  }
  const run = (names, gaps = names.length - 1) => [0, 1, 2].map((k) => names.reduce((sum, name) => sum + name.width[k], gaps * SPACE[k]));

  // One line set to its measure. The name at `wide` opens up by half, and the
  // others give way until they can give no more.
  function justify(names, measure, wide = -1) {
    const setting = toFill(run(names), measure);
    const settings = names.map(() => setting);
    if (wide >= 0 && names.length > 1) {
      const others = names.filter((_, index) => index !== wide);
      const room = measure - at(SPACE, setting) * others.length;
      settings[wide] = Math.max(setting, Math.min(setting * 1.5, toFill(names[wide].width, room - run(others, 0)[0])));
      const rest = Math.min(setting, toFill(run(others, 0), room - at(names[wide].width, settings[wide])));
      others.forEach((name) => { settings[names.indexOf(name)] = rest; });
    }
    let x = 0;
    return names.map((name, index) => {
      const width = at(name.width, settings[index]);
      const place = { name, x, width, setting: settings[index] };
      x += width + at(SPACE, setting);
      return place;
    });
  }

  // The fewest lines that hold the names in order.
  function fewest(names, measure) {
    let lines = 0;
    for (let first = 0; first < names.length; lines += 1) {
      let last = first + 1;
      while (last < names.length && run(names.slice(first, last + 1))[0] <= measure) last += 1;
      first = last;
    }
    return lines;
  }

  // The names in so many lines, as even as their order allows.
  function breaks(names, measure, count) {
    let held = [{ cost: 0, lines: [] }];
    for (let line = 0; line < count; line += 1) {
      const next = [];
      for (let first = line; first < names.length; first += 1) {
        for (let last = first + 1; held[first] && last <= names.length; last += 1) {
          const spare = measure - run(names.slice(first, last))[0];
          if (spare < -1e-6) break;
          const cost = held[first].cost + spare ** 2;
          if (!next[last] || cost < next[last].cost) next[last] = { cost, lines: [...held[first].lines, names.slice(first, last)] };
        }
      }
      held = next;
    }
    return held[names.length].lines;
  }

  // Where the names of one line stand. Their boxes meet, so the pointer is always
  // on one of them. `from` is where a word starts in the same line before it opens.
  function setLine({ names, size }, width, wide) {
    const line = justify(names, width / size, wide);
    const slack = names.length > 1 ? (width / size - run(names, 0)[0]) / (names.length - 1) : 0;
    let from = 0;
    return line.map(({ name, x, width: em, setting }, index) => {
      const before = index ? (x - line[index - 1].x - line[index - 1].width) / 2 : 0;
      const after = index < line.length - 1 ? (line[index + 1].x - x - em) / 2 : 0;
      const place = { setting, left: (x - before) * size, width: (before + em + after) * size, x: (x - at(name.left, setting)) * size, from: (from - name.left[0]) * size, box: [x * size, 0, em * size, CAPS * size] };
      from += name.width[0] + slack;
      return place;
    });
  }

  // The whole wall. Names are set solid, as large as the stage lets them be. One
  // with a `strip` leaves its line for a strip of its own, with its time at the far
  // end, between two lines and as near its place as they allow. A strip needs
  // `above` and `below` its name. Sizes are in px. If names would have to be
  // smaller than `floor`, the wall outgrows the stage instead.
  function typeWall(names, { width, height, floor }) {
    const solid = names.filter((name) => !name.strip);
    const strips = names.filter((name) => name.strip);
    const narrowest = Math.max(1, ...names.map((name) => name.width[0]));
    const plan = (size) => {
      const lead = LEAD * size;
      const row = CAPS * size;
      // Fully open, but never much smaller or larger than the names around it.
      const open = strips.map((name) => {
        const [half, , double] = run([name, name.strip.time].filter(Boolean));
        return Math.min(width / half, size * 2.4, Math.max(width / double, size * 1.25));
      });
      const used = open.reduce((sum, em, index) => sum + strips[index].strip.above + CAPS * em + strips[index].strip.below, 0);
      const least = fewest(solid, width / size);
      const most = Math.min(solid.length, Math.floor((height - used - (strips.length - 1) * lead) / (row + lead)));
      const count = Math.max(least, most);
      const gaps = count + strips.length - 1;
      return { size, open, count, fits: least <= most, lead: gaps > 0 ? Math.max(lead, (height - used - count * row) / gaps) : 0 };
    };
    let set = plan(Math.min(floor, width / narrowest));
    for (let size = floor + 1; set.fits && size * narrowest <= width; size += 1) {
      const next = plan(size);
      if (!next.fits) break;
      // Larger is better until the lines stop holding together.
      if (next.lead <= SNUG * size || set.lead > SNUG * set.size) set = next;
    }
    const { size, open, count } = set;
    const lead = Math.min(set.lead, size / 2);
    const lines = (count ? breaks(solid, width / size, count) : []).map((line) => ({ names: line, size }));
    const ends = lines.reduce((sums, line) => [...sums, sums[sums.length - 1] + line.names.length], [0]);
    const places = new Map();
    let y = 0;
    let row = 0;
    ends.forEach((end, index) => {
      strips.forEach((name, which) => {
        const place = names.slice(0, names.indexOf(name)).filter((other) => !other.strip).length;
        const near = ends.reduce((best, other, spot) => Math.abs(other - place) < Math.abs(ends[best] - place) ? spot : best, 0);
        if (near !== index) return;
        const em = open[which];
        const { above, below, time } = name.strip;
        const setting = toFill(run([name, time].filter(Boolean)), width / em);
        const tall = above + CAPS * em + below;
        places.set(name, { strip: true, row, size: em, setting, left: 0, width, top: y, height: tall, x: -at(name.left, setting) * em, from: -name.left[0] * em, y: above, hang: time ? at(time.right, setting) * em : 0 });
        row += 1;
        y += tall + lead;
      });
      if (!lines[index]) return;
      setLine(lines[index], width).forEach((place, spot) => {
        place.box[1] = y;
        places.set(lines[index].names[spot], { ...place, strip: false, row, line: lines[index], size, top: y - lead / 2, height: CAPS * size + lead, y: lead / 2 });
      });
      row += 1;
      y += CAPS * size + lead;
    });
    return { size, height: Math.max(0, y - lead), places: names.map((name) => places.get(name)) };
  }

  // The wall moves on one curve: a soft start and a long landing. Names that change
  // size on the way, by `ratio`, open or close on a curve bent to match. On the plain
  // one their lines would run past the margin halfway.
  const curve = (time) => 1 - (1 - time) ** 4 * (1 + 4 * time);
  const easing = (ratio = 1) => 'linear(' + Array.from({ length: 25 }, (_, step) => {
    const done = curve(step / 24);
    return +(ratio * done / (1 + (ratio - 1) * done)).toFixed(4);
  }).join() + ')';

  // The names that would pass over another on the way to their new places, as few
  // of them as will clear the way for the rest. A box is [left, top, width, height].
  function crossing(moves) {
    const box = ({ from, to }, done) => from.map((value, k) => value + (to[k] - value) * done);
    const meet = (one, other) => [.15, .3, .45, .6, .75, .9].some((done) => {
      const [a, b] = [box(one, done), box(other, done)];
      return [0, 1].every((k) => a[k] + 2 < b[k] + b[k + 2] && b[k] + 2 < a[k] + a[k + 2]);
    });
    const met = moves.map((one) => moves.filter((other) => other !== one && meet(one, other)));
    const down = new Set();
    for (;;) {
      const cost = moves.map((one, index) => {
        const count = down.has(one) ? 0 : met[index].filter((other) => !down.has(other)).length;
        return count && count + Math.min(.9, Math.hypot(one.to[0] - one.from[0], one.to[1] - one.from[1]) / 2000);
      });
      const worst = Math.max(0, ...cost);
      if (!worst) return down;
      down.add(moves[cost.indexOf(worst)]);
    }
  }

  /* -------------------------------------------------------------- travel */

  // Travel's destinations as numbered gates, one band per group and one run of
  // numbers. The first nine open with their number key. A closed gate says why.
  // Without data the bands hang unlit with only their numbers up.
  function gates(bundles) {
    const groups = bundles || Array.from({ length: 3 }, () => ({ targets: [{}, {}, {}] }));
    const across = Math.min(4, Math.max(1, ...groups.map((group) => (group.targets || []).length)));
    let number = 0;
    const gate = (target) => {
      number += 1;
      if (!bundles) return '<li aria-hidden="true"><a><b>' + number + '</b><span>&nbsp;</span></a></li>';
      const why = target.state === 'ready' ? '' : target.statusCode ? 'HTTP ' + target.statusCode : target.detail || 'no answer';
      return '<li><a href="' + escape(target.url || '#') + '" target="_blank" rel="noreferrer"' + (number < 10 ? ' aria-keyshortcuts="' + number + '"' : '') + (why ? ' data-closed title="' + escape(target.detail || why) + '"' : '') + '>' +
        '<b>' + number + '</b><span>' + escape(target.name || target.id) + (why ? '<small>' + escape(why) + '</small>' : '') + '</span>' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20 20 4M7 4h13v13"/></svg></a></li>';
    };
    return groups.map((group) => '<section class="wf-band"><h2>' + escape(group.name || group.id) + '</h2><ul style="--across:' + across + '">' + (group.targets || []).map(gate).join('') + '</ul></section>').join('');
  }

  /* ------------------------------------------------------------- secrets */

  // Filler that only looks encrypted, and says nothing about what it stands for.
  // A seed always gives the same text, so a line keeps its texture.
  const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function cipher(seed, length) {
    let state = 2166136261;
    for (const char of String(seed)) state = Math.imul(state ^ char.codePointAt(0), 16777619);
    state = state || 1;
    let text = '';
    while (text.length < length) {
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
      text += GLYPHS[state >>> 26];
    }
    return text;
  }

  // One line per secret under its namespace: the name in clear, then cipher to
  // the edge of the window. The names of its keys lie under the cipher.
  function vault(items) {
    const groups = new Map();
    for (const item of items || []) groups.set(item.namespace, [...(groups.get(item.namespace) || []), item]);
    let row = 0;
    const code = (seed) => '<span class="cf-code">' + cipher(seed, 440) + '</span>';
    const line = (item) => {
      const count = Number(item.keyCount || 0);
      row += 1;
      return '<button class="cf-line" type="button" style="--i:' + row + '" aria-expanded="false" aria-controls="secretPanel" aria-label="' + escape(item.name) + ', ' + count + (count === 1 ? ' key' : ' keys') + (item.existsLive ? '' : ', not live') + '" data-secret-namespace="' + escape(item.namespace) + '" data-secret-name="' + escape(item.name) + '">' +
        '<b data-code="' + cipher(item.name, item.name.length) + '">' + escape(item.name) + '</b> <i>' + count + '</i> ' + (item.existsLive ? '' : '<em>Not live</em> ') +
        '<span class="cf-tail"><span class="cf-keys">' + escape((item.keys || []).join(' ')) + ' </span>' + code(item.namespace + '/' + item.name) + '</span></button>';
    };
    return [...groups].map(([namespace, secrets]) => {
      row += 1;
      return '<div class="cf-group"><h2 style="--i:' + row + '">' + escape(namespace) + '<span aria-hidden="true"> ' + code(namespace) + '</span></h2><div>' + secrets.map(line).join('') + '</div></div>';
    }).join('');
  }

  return { escape, hours, field, cron, cronRuns, cronNext, cronWords, turnOf, dial, reach, ink, typeWall, setLine, easing, crossing, gates, cipher, vault };
});
