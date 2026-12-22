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

  // The clock's numerals: the width of each, then its outline in Panel Sans 500
  // as one stroke. "|" parts the pieces of the stroke and "/" the left side of a
  // piece from the right. A side is a point, a line or a run of quadratic curves,
  // y down from the top. scripts/build_panel_sans.py writes this table.
  const NUMERALS = {
    0: [673, '336 99 280 99 241 130 201 162 181 223 160 284 160 372/336 0 248 0 183 45 119 91 83 174 48 258 48 372|160 372 160 503 206 573 252 643 336 643/48 372 48 486 83 569 118 652 183 697 248 742 336 742|336 643 421 643 467 573 513 503 513 372/336 742 425 742 490 697 555 652 590 569 625 486 625 372|513 372 513 284 492 223 472 162 432 130 393 99 336 99/625 372 625 257 590 174 554 91 490 45 425 0 336 0'],
    1: [406, '39 133 69 133 100 133 140 133 165 123 190 112 201 86 212 61 212 16 254 16 297 16/39 220 189 220|297 16 297 726/189 220 189 726'],
    2: [630, '62 233 74 126 143 63 213 0 331 0/174 240 184 172 224 135 263 99 331 99|331 0 407 0 461 26 514 53 543 100 571 147 571 209/331 99 374 99 402 113 430 128 445 153 459 177 459 211|571 209 571 263 553 302 535 341 493 375 451 408 379 446/459 211 459 244 446 267 433 290 403 311 374 333 325 358|379 446 287 495 240 543 193 590 190 627/325 358 223 412 165 466 107 520 83 583 59 646 59 726|190 627 571 627/59 726 571 726'],
    3: [625, '64 186 74 102 138 51 201 0 311 0/175 192 181 149 214 124 247 99 311 99|311 0 387 0 441 24 495 47 524 91 553 135 553 194/311 99 377 99 409 125 441 152 441 202|553 194 553 259 511 300 470 341 390 356 349 377 308 399/441 202 441 259 403 282 365 305 308 305|308 399 249 399/308 305 249 305|249 305 308 305/249 399 308 399|308 305 349 322 390 338 477 349 527 400 577 450 577 528/308 399 379 399 422 429 465 460 465 524|577 528 577 595 543 643 509 692 449 717 389 742 309 742/465 524 465 567 443 593 422 620 387 631 351 643 309 643|309 742 186 742 120 685 53 628 48 535/309 643 246 643 205 616 165 590 159 529'],
    4: [629, '386 726 386 652 386 578 386 529 386 480 386 323 386 166/494 726 494 652 494 578 494 529 494 480 494 248 494 16|386 166/494 16 373 16|386 166 151 480/373 16 28 486|151 480/28 486 28 578|151 480 269 480 386 480 440 480 494 480 538 480 581 480/28 578 207 578 386 578 440 578 494 578 538 578 581 578'],
    5: [641, '533 115 213 115/533 16 117 16|213 115 183 358/117 16 69 420|183 358 166 343/69 420 181 420|166 343 183 313 209 293 235 274 269 263 304 253 343 253/181 420 197 385 234 365 271 345 318 345|343 253 415 253 468 284 522 315 552 370 582 425 582 495/318 345 365 345 399 363 433 382 451 416 470 449 470 495|582 495 582 568 549 624 516 680 457 711 398 742 319 742/470 495 470 565 429 604 389 643 319 643|319 742 240 742 184 717 128 691 96 645 64 599 59 539/319 643 257 643 218 615 178 588 170 532'],
    6: [604, '456 183 444 144 417 121 389 98 335 98/563 174 542 95 488 48 433 0 335 0|335 98 253 98 206 168 159 238 155 382 158 437 162 491/335 0 256 0 202 33 147 65 113 123 79 180 64 257 48 333 48 422|162 491 162 536 180 571 198 606 231 626 264 646 309 646/48 422 48 524 78 595 108 667 166 705 224 742 308 742|309 646 374 646 415 604 456 563 456 491/308 742 385 742 443 712 501 682 533 626 566 569 566 491|456 491 456 446 438 413 421 379 389 361 358 343 316 343/566 491 566 419 537 365 507 311 454 282 400 252 329 252|316 343 272 343 237 361 202 379 182 413 162 446 162 491/329 252 279 252 239 270 200 287 173 316 147 344 136 378'],
    7: [531, '20 16 531 16/20 115 417 115|531 16 531 108/417 115|531 108 447 204 391 300 336 395 310 500 283 604 283 726/417 115 341 202 287 302 232 401 203 509 173 616 173 726'],
    8: [624, '312 393 263 374 213 355 149 340 111 300 72 260 72 195/312 304 251 304 217 278 184 253 184 200|72 195 72 138 101 94 131 50 184 25 238 0 312 0/184 200 184 154 217 126 250 98 312 98|312 0 386 0 440 25 494 50 523 94 552 138 552 195/312 98 375 98 408 126 440 154 440 200|552 195 552 260 514 300 475 339 411 355 361 374 312 393/440 200 440 253 407 278 373 304 312 304|312 393 231 393 191 428 150 463 150 521/312 304 262 320 211 335 133 352 85 403 38 454 38 532|150 521 150 582 194 612 238 643 312 643/38 532 38 600 73 647 107 694 169 718 231 742 312 742|312 643 386 643 430 612 474 582 474 521/312 742 394 742 455 718 517 694 552 647 586 600 586 532|474 521 474 463 434 428 394 393 312 393/586 532 586 454 539 403 492 352 413 335 362 320 312 304'],
    9: [606, '469 369 443 432 393 465 343 498 274 498/441 254 441 302 421 336 402 369 368 387 334 405 289 405|274 498 205 498 152 468 99 437 68 382 38 327 38 254/289 405 247 405 216 386 185 368 167 334 149 300 149 253|38 254 38 175 70 118 103 62 160 31 218 0 291 0/149 253 149 207 166 171 184 136 216 116 248 96 293 96|291 0 383 0 442 41 501 82 529 156 558 231 558 335/293 96 339 96 372 117 405 137 423 173 441 208 441 254 444 309 448 364|558 335 558 425 542 500 527 575 494 629 461 683 407 712 354 742 276 742/448 364 447 512 404 578 360 644 276 644|276 742 185 742 127 698 70 654 48 581/276 644 228 644 199 626 169 607 157 574'],
  };

  const STEPS = 144;
  const TURN = Math.PI * 2;
  const mix = (a, b, t) => a + (b - a) * t;
  const toward = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t)];
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];

  // Measured from here on by the middle of its width, where it stands in a cell.
  const pieces = (digit) => NUMERALS[digit][1].split('|').map((piece) => piece.split('/').map((side) =>
    side.match(/\S+ \S+/g).map((point) => { const [x, y] = point.split(' ').map(Number); return [x - NUMERALS[digit][0] / 2, y]; })));

  // The numeral itself, exactly as the face draws it.
  function numeral(digit) {
    const run = (sides) => sides.map((side) => side[0] + (side.length > 2 ? 'Q' + side.slice(1).join(' ') : 'L' + side[side.length - 1])).join('L');
    const left = pieces(digit).map((piece) => piece[0]);
    const right = pieces(digit).map((piece) => piece[1].slice().reverse()).reverse();
    const ring = same(left[0][0], left[left.length - 1].slice(-1)[0]);
    return 'M' + run(left) + (ring ? 'ZM' : 'L') + run(right) + 'Z';
  }

  // Points at even distances along one side of a piece.
  function pace(side, count) {
    if (side.length === 1) return Array(count + 1).fill(side[0]);
    const line = [side[0]];
    if (side.length === 2) line.push(side[1]);
    for (let i = 2; i < side.length; i += 2) {
      for (let k = 1; k <= 12; k += 1) line.push(toward(toward(side[i - 2], side[i - 1], k / 12), toward(side[i - 1], side[i], k / 12), k / 12));
    }
    const far = line.reduce((sums, point, i) => [...sums, i ? sums[i - 1] + Math.hypot(point[0] - line[i - 1][0], point[1] - line[i - 1][1]) : 0], []);
    const whole = far[far.length - 1];
    let i = 1;
    return Array.from({ length: count + 1 }, (_, step) => {
      while (i < far.length - 1 && far[i] < whole * step / count) i += 1;
      return toward(line[i - 1], line[i], (whole * step / count - far[i - 1]) / (far[i] - far[i - 1] || 1));
    });
  }

  // A numeral as pairs of points across the stroke, as many for each, so that
  // every pair of one has its place in another.
  function pairs(digit) {
    const drawn = pieces(digit);
    const long = drawn.map((sides) => sides.reduce((sum, side) => sum + pace(side, 8).reduce((far, point, i, all) => far + (i ? Math.hypot(point[0] - all[i - 1][0], point[1] - all[i - 1][1]) : 0), 0), 0));
    const joins = drawn.map((sides, i) => i > 0 && !same(sides[0][0], drawn[i - 1][0].slice(-1)[0]));
    const room = STEPS - joins.filter(Boolean).length;
    const whole = long.reduce((sum, value) => sum + value, 0);
    const list = [];
    let [sum, used] = [0, 0];
    drawn.forEach(([left, right], i) => {
      sum += long[i];
      const count = Math.round(sum / whole * room) - used;
      used += count;
      const across = pace(right, count);
      list.push(...pace(left, count).map((point, step) => [point, across[step]]).slice(i && !joins[i] ? 1 : 0));
    });
    return list;
  }

  // What a stroke keeps when it bends: the length of every step along its middle
  // and the way it points, and how the two sides stand to it.
  function stroke(points, hand) {
    const middle = points.map(([left, right]) => toward(left, right, .5));
    const way = [];
    const long = middle.slice(1).map((point, i) => {
      const [x, y] = [point[0] - middle[i][0], point[1] - middle[i][1]];
      const angle = Math.atan2(y, x);
      const last = i ? way[i - 1] : angle;
      // Where a stroke doubles back it turns on the spot, a quarter at a time.
      way.push(x || y ? angle - TURN * Math.round((angle - last) / TURN) : last + hand * TURN / 4);
      return Math.hypot(x, y);
    });
    const across = points.map(([left, right], i) => {
      const [before, after] = [way[Math.max(0, i - 1)], way[Math.min(way.length - 1, i)]];
      const lean = Math.atan2(right[1] - left[1], right[0] - left[0]) - (before + after) / 2 - TURN / 4;
      return [lean - TURN * Math.round(lean / TURN), Math.hypot(right[0] - left[0], right[1] - left[1]) / 2 * Math.max(.5, Math.cos((after - before) / 2))];
    });
    return { long, way, lean: across.map(([lean]) => lean), wide: across.map(([, wide]) => wide), at: centre(middle) };
  }
  const centre = (points) => points.reduce((sum, point) => [sum[0] + point[0] / points.length, sum[1] + point[1] / points.length], [0, 0]);
  const backward = ({ long, way, lean, wide, at }) => ({
    long: long.slice().reverse(), way: way.map((angle) => angle + TURN / 2).reverse(), lean: lean.slice().reverse(), wide: wide.slice().reverse(), at,
  });

  // Every way to run along a numeral: from either end, a ring from any point, and
  // a 3, which doubles back in the middle, by either hand.
  const known = new Map();
  function ways(digit) {
    if (!known.has(digit)) {
      const list = pairs(digit);
      const ring = same(list[0][0], list[STEPS][0]);
      const forward = ring ? Array.from({ length: 24 }, (_, cut) => stroke([...list.slice(cut * 6), ...list.slice(1, cut * 6 + 1)], 1)) :
        digit === 3 ? [stroke(list, 1), stroke(list, -1)] : [stroke(list, 1)];
      known.set(digit, [...forward, ...forward.map(backward)]);
    }
    return known.get(digit);
  }

  // The middle of a stroke, laid out from its steps.
  function lay({ long, way, at }) {
    let [x, y] = [0, 0];
    const points = [[0, 0], ...way.map((angle, i) => [x += Math.cos(angle) * long[i], y += Math.sin(angle) * long[i]])];
    const [cx, cy] = centre(points);
    return points.map((point) => [point[0] - cx + at[0], point[1] - cy + at[1]]);
  }

  // The outline of a stroke. A corner keeps its point at any angle.
  function trace(form) {
    const { way, lean, wide } = form;
    const sides = lay(form).map(([x, y], i) => {
      const [before, after] = [way[Math.max(0, i - 1)], way[Math.min(way.length - 1, i)]];
      const angle = (before + after) / 2 + TURN / 4 + lean[i];
      const half = wide[i] / Math.max(.5, Math.cos((after - before) / 2));
      const [dx, dy] = [Math.cos(angle) * half, Math.sin(angle) * half];
      return [[x - dx, y - dy], [x + dx, y + dy]];
    });
    const run = (points) => points.map(([x, y]) => x.toFixed(1) + ' ' + y.toFixed(1)).join('L');
    return 'M' + run(sides.map(([left]) => left)) + 'L' + run(sides.map(([, right]) => right).reverse()) + 'Z';
  }

  // A clock that is not set yet shows dashes.
  const DASH = { long: Array(STEPS).fill(330 / STEPS), way: Array(STEPS).fill(0), lean: Array(STEPS + 1).fill(0), wide: Array(STEPS + 1).fill(49), at: [0, 371] };

  // Where the first numeral of a line stands, and the cell after it.
  function lead(digit) {
    const half = NUMERALS[digit][0] / 2;
    const left = Math.min(...pieces(digit).flat(2).map(([x]) => x));
    return [20 - left, 24 - left + half];
  }

  // Bends a numeral, a dash (null) or a stroke caught between two into another
  // numeral, the way round that moves it least. `t` runs from 0 to 1.
  function bend(from, digit) {
    let best = null;
    let least = Infinity;
    const ends = ways(digit).map((form) => ({ form, middle: lay(form) }));
    for (const start of from === null ? [DASH] : typeof from === 'number' ? ways(from) : [from]) {
      const middle = lay(start);
      for (const end of ends) {
        const turns = TURN * Math.round(end.form.way.reduce((sum, angle, i) => sum + angle - start.way[i], 0) / STEPS / TURN);
        const cost = end.form.way.reduce((sum, angle, i) => sum + Math.hypot(end.middle[i][0] - middle[i][0], end.middle[i][1] - middle[i][1]) ** 2 + 9000 * (angle - turns - start.way[i]) ** 2, 0);
        if (cost < least) [least, best] = [cost, { start, end: { ...end.form, way: end.form.way.map((angle) => angle - turns) } }];
      }
    }
    const { start, end } = best;
    const list = (key, t) => start[key].map((value, i) => mix(value, end[key][i], t));
    return (t) => ({ long: list('long', t), way: list('way', t), lean: list('lean', t), wide: list('wide', t), at: toward(start.at, end.at, t) });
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

  return { escape, numeral, lead, bend, trace, cron, cronRuns, cronNext, cronWords, turnOf, dial, reach, ink, typeWall, setLine, easing, crossing, gates, cipher, vault };
});
