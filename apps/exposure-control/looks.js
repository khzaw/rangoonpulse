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

  // The wall's own letters: the capitals and figures of Science Gothic at half, normal
  // and double width, between which every point runs in a straight line. Drawn as
  // outlines they open and close without the browser setting type on the way.
  // scripts/build_panel_type.py writes this table; `letters` says how it reads.
  const LETTERS = {
    'A': '528 894 1436/-5 0 0 350,175 361 631 -350,353 531 796 -350,533 894 1436 350,338 670 1175 350,323 604 1053 274 216 212,189 271 344 274 216 212,173 203 220 350/220 343 473 137 77 69,294 537 926 137 77 69,259 442 701 -34 -114 -184',
    'B': '527 850 1499/38 96 153 350,38 96 153 -350,333 602 1191 -350,~372 645 1233 -350,~435 713 1300 -335 -334 -335,~480 760 1348 -299 -296 -298,~504 785 1374 -240 -234 -235,504 785 1374 -195 -189 -186,504 785 1374 -147 -150 -147,~504 785 1374 -95 -97 -92,~469 739 1326 -25 -26 -23,423 692 1277 -9 -8 -7,~475 745 1330 6 9 8,~512 793 1382 82 88 82,512 793 1382 142 149 142,512 793 1382 192 189 184,~512 793 1382 237 235 233,~488 768 1356 298 297 297,~443 722 1308 335 334 335,~380 654 1241 350,341 610 1199 350/229 288 345 204 202 202,280 554 1143 204 202 202,~303 578 1167 204 202 202,~320 601 1190 185 181 181,320 601 1190 164 161 161,320 601 1190 106 109 108,~320 601 1190 83 86 85,~303 578 1167 64 67 66,280 554 1143 64 67 66,229 288 345 64 67 66/229 288 345 -74 -78 -77,276 549 1138 -74 -78 -77,~298 573 1162 -74 -78 -77,~315 596 1185 -94 -97 -96,315 596 1185 -117 -120 -119,315 596 1185 -165 -161 -161,~315 596 1185 -186 -182 -182,~298 573 1162 -204 -203 -203,276 549 1138 -204 -203 -203,229 288 345 -204 -203 -203',
    'C': '494 860 1396/31 83 142 -210 -208 -208,~31 83 142 -294 -292 -292,~122 175 234 -359 -357 -357,213 267 327 -359 -357 -357,297 609 1086 -359 -357 -357,~392 702 1179 -359 -357 -357,~479 794 1271 -294 -292 -292,479 794 1271 -210 -208 -208,479 794 1271 -113 -115 -112,288 603 1079 -78 -79 -77,288 603 1079 -191 -192 -189,223 274 334 -191 -192 -189,223 274 334 191 192 189,291 606 1083 191 192 189,291 606 1083 65 66 64,483 798 1275 102 104 101,483 798 1275 204 202 202,~483 798 1275 292 290 290,~394 708 1185 359 357 357,300 612 1089 359 357 357,213 267 327 359 357 357,~119 171 231 359 357 357,~31 83 142 292 290 290,31 83 142 204 202 202',
    'D': '525 941 1480/229 288 345 189,251 502 890 189,~268 549 964 189,~292 620 1073 175 169 171,~308 667 1146 134 122 127,~315 691 1181 57 49 52,315 691 1181 -5 -4 -5,~315 691 1181 -65 -55 -58,~307 667 1145 -138 -126 -128,~291 619 1072 -177 -170 -171,~267 549 962 -189,251 502 890 -189,229 288 345 -189/38 96 153 350,38 96 153 -350,249 539 931 -350,~319 615 1040 -350,~418 742 1206 -314 -307 -308,~480 835 1320 -232 -220 -221,~508 887 1378 -98 -88 -89,508 887 1378 0,~508 887 1378 103 94 96,~475 832 1314 239 227 229,~409 738 1197 318 311 312,~312 611 1033 350,249 539 931 350',
    'E': '434 832 1308/38 96 153 350,38 96 153 -350,403 766 1207 -350,403 766 1207 -193,229 288 345 -193,229 288 345 -80,389 573 872 -80,389 573 872 67,229 288 345 67,229 288 345 193,410 776 1224 193,410 776 1224 350',
    'F': '415 792 1233/38 96 119 350,38 96 119 -350,398 756 1161 -350,398 756 1161 -189,229 288 311 -189,229 288 311 -67,369 549 834 -67,369 549 834 94,229 288 311 94,229 288 311 350',
    'G': '522 910 1462/31 83 142 -210 -208 -208,~31 83 142 -294 -292 -292,~123 175 234 -359 -357 -357,216 267 327 -359 -357 -357,306 643 1136 -359 -357 -357,~400 737 1229 -359 -357 -357,~492 829 1321 -294 -292 -292,492 829 1321 -210 -208 -208,492 829 1321 -163,300 637 1129 -126,300 637 1129 -202 -200 -200,223 274 334 -202 -200 -200,223 274 334 202 200 200,304 640 1133 202 200 200,304 640 1133 82,266 456 733 82,266 456 733 -64,496 832 1325 -64,496 832 1325 204 202 202,~496 832 1325 292 290 290,~406 742 1235 359 357 357,310 646 1139 359 357 357,216 267 327 359 357 357,~120 171 231 359 357 357,~31 83 142 292 290 290,31 83 142 204 202 202',
    'H': '540 958 1518/38 96 153 350,38 96 153 -350,229 288 345 -350,229 288 345 -91 -98 -96,310 671 1173 -91 -98 -96,310 671 1173 -350,502 862 1364 -350,502 862 1364 350,310 671 1173 350,310 671 1173 70 70 68,229 288 345 70 70 68,229 288 345 350',
    'I': '266 384 498/38 96 153 350,38 96 153 -350,229 288 345 -350,229 288 345 350',
    'J': '497 804 1286/463 715 1138 -350,463 715 1138 210 208 208,~463 715 1138 294 292 292,~372 623 1046 359 357 357,281 531 953 359 357 357,201 236 266 359 357 357,~107 143 173 359 357 357,~19 51 80 294 292 292,19 51 80 210 208 208,19 51 80 45 47 45,211 242 272 11 9 9,211 242 272 194 192 192,271 524 946 194 192 192,271 524 946 -350',
    'K': '552 902 1454/536 833 1333 -350,399 485 595 13 -19 -18,393 485 595 -62 -28 -23,557 901 1453 350,337 625 1064 350,218 246 267 -6 -5 3,229 288 345 -6 -5 3,229 288 345 350,38 96 153 350,38 96 153 -350,229 288 345 -350,229 288 345 -12 -19 -18,219 259 277 -12 -19 -18,337 599 1013 -350',
    'L': '402 728 1206/38 96 153 350,38 96 153 -350,229 288 345 -350,229 288 345 182 182 187,396 712 1191 182 182 187,396 712 1191 350',
    'M': '642 1032 1644/38 96 153 350,38 96 153 -350,190 264 337 -350,320 518 843 -89 20 80,442 764 1309 -350,604 936 1491 -350,604 936 1491 350,412 744 1299 350,412 744 1299 -19 -62 -143,310 505 823 211 296 296,204 262 319 -14 -57 -133,204 262 319 350',
    'N': '570 962 1520/38 96 153 350,38 96 153 -350,167 240 297 -350,355 688 1190 -48 71 132,355 688 1190 -350,533 865 1367 -350,533 865 1367 350,402 721 1223 350,215 274 331 50 -68 -131,215 274 331 350',
    'O': '526 947 1528/31 83 142 -210 -208 -208,~31 83 142 -302 -300 -300,~133 184 244 -359 -357 -357,216 267 327 -359 -357 -357,309 679 1201 -359 -357 -357,~392 762 1284 -359 -357 -357,~495 864 1386 -302 -300 -300,495 864 1386 -210 -208 -208,495 864 1386 204 202 202,~495 864 1386 299 297 297,~397 767 1288 359 357 357,309 679 1201 359 357 357,216 267 327 359 357 357,~128 179 239 359 357 357,~31 83 142 299 297 297,31 83 142 204 202 202/223 274 334 -188 -189 -189,223 274 334 188 189 189,303 673 1194 188 189 189,303 673 1194 -188 -189 -189,223 274 334 -188 -189 -189,~223 274 334 -188 -189 -189,~223 274 334 -188 -189 -189',
    'P': '514 830 1464/38 96 153 350,38 96 153 -350,316 607 1193 -350,~399 691 1276 -350,~502 793 1378 -293,502 793 1378 -204 -201 -201,502 793 1378 -18 -20 -22,~502 793 1378 27 19 17,~476 769 1354 85 72 72,~428 721 1307 118 105 105,~359 652 1238 130 118 120,316 607 1193 130 118 120,229 288 345 130 118 120,229 288 345 350/229 288 345 -29 -41 -39,277 556 1143 -29 -41 -39,~294 578 1165 -29 -41 -39,~310 601 1187 -45 -60 -58,310 601 1187 -59 -84 -82,310 601 1187 -161 -148 -148,~310 601 1187 -175 -169 -169,~294 578 1165 -191 -190 -190,277 556 1143 -191 -190 -190,229 288 345 -191 -190 -190',
    'Q': '526 947 1528/31 83 142 -210 -208 -208,~31 83 142 -302 -300 -300,~133 184 244 -359 -357 -357,216 267 327 -359 -357 -357,309 679 1201 -359 -357 -357,~392 762 1284 -359 -357 -357,~495 864 1386 -302 -300 -300,495 864 1386 -210 -208 -208,495 864 1386 204 202 202,~495 864 1386 299 297 297,~397 767 1288 359 357 357,309 679 1201 359 357 357,216 267 327 359 357 357,~128 179 239 359 357 357,~31 83 142 299 297 297,31 83 142 204 202 202/223 274 334 -188 -189 -189,223 274 334 188 189 189,303 673 1194 188 189 189,303 673 1194 -188 -189 -189,223 274 334 -188 -189 -189,~223 274 334 -188 -189 -189,~223 274 334 -188 -189 -189/254 563 1016 491,241 414 721 106 106 105,324 535 824 95 54 29,389 735 1224 491',
    'R': '545 868 1496/38 96 153 350,38 96 153 -350,311 603 1189 -350,~397 687 1272 -350,~496 789 1374 -291 -293 -293,496 789 1374 -198 -201 -201,496 789 1374 -63 -48 -32,~496 789 1374 -7 22 47,~456 710 1278 57 90 113,420 633 1189 72 94 113,420 607 1001 72 94 113,544 852 1429 350,333 611 1106 350,240 381 704 108 106 117,229 288 345 108 106 117,229 288 345 350/229 288 345 -39 -50 -43,274 554 1138 -39 -50 -43,~291 576 1160 -39 -50 -43,~307 599 1182 -55 -69 -62,307 599 1182 -69 -93 -86,307 599 1182 -161 -148 -148,~307 599 1182 -175 -169 -169,~291 576 1160 -191 -190 -190,274 554 1138 -191 -190 -190,229 288 345 -191 -190 -190',
    'S': '475 841 1383/16 56 115 155 159 159,199 239 298 129 133 133,199 239 298 209 208 208,276 597 1080 209 208 208,276 597 1080 71,210 255 314 71,~168 212 272 71,~99 144 203 58,~52 96 156 24,~26 71 130 -36,26 71 130 -84,26 71 130 -210 -209 -209,~26 71 130 -256 -255 -255,~53 98 158 -314 -313 -313,~101 147 207 -347 -346 -346,~166 215 275 -358 -357 -357,203 256 316 -358 -357 -357,273 585 1068 -358 -357 -357,~311 627 1109 -358 -357 -357,~375 695 1177 -347 -346 -346,~422 743 1226 -315 -313 -313,~449 770 1253 -257 -256 -256,449 770 1253 -211 -210 -210,449 770 1253 -163 -164 -164,270 587 1070 -139,270 587 1070 -209 -208 -208,205 254 313 -209 -208 -208,205 254 313 -79,270 595 1078 -79,~312 636 1119 -79,~381 704 1187 -67,~431 753 1236 -35,~459 780 1263 22,459 780 1263 69,459 780 1263 204 203 203,~459 780 1263 299 298 298,~361 681 1164 358 357 357,280 595 1078 358 357 357,194 240 300 358 357 357,~152 197 257 358 357 357,~86 129 189 346 345 345,~40 81 141 312 311 311,~16 56 115 252 251 251,16 56 115 204 203 203',
    'T': '468 748 1265/138 278 537 350,138 278 537 -182 -182 -189,6 16 15 -182 -182 -189,6 16 15 -350,462 732 1250 -350,462 732 1250 -182 -182 -189,330 470 728 -182 -182 -189,330 470 728 350',
    'U': '526 894 1458/34 89 148 -350,226 281 339 -350,226 281 339 188 186 186,300 613 1118 188 186 186,300 613 1118 -350,491 804 1310 -350,491 804 1310 205 203 203,~491 804 1310 300 298 298,~393 706 1211 359 357 357,306 619 1125 359 357 357,219 274 332 359 357 357,~176 231 289 359 357 357,~108 163 221 347 345 345,~60 115 173 313 311 311,~34 89 148 252 250 250,34 89 148 205 203 203',
    'V': '514 858 1353/186 351 597 350,-5 0 0 -350,194 222 249 -350,266 440 689 33 115 169,336 654 1124 -350,519 857 1353 -350,329 518 764 350',
    'W': '721 1079 1634/134 239 404 350,-5 0 0 -350,185 211 233 -350,239 338 494 38 63 125,296 467 738 -350,442 623 916 -350,499 754 1160 40 65 125,554 886 1425 -350,726 1079 1635 -350,587 838 1231 350,420 669 1059 350,363 538 817 -28 -54 -120,305 407 576 350',
    'X': '490 838 1292/-5 4 2 350,136 290 496 -7 -4 -4,0 0 0 -350,193 247 314 -350,245 416 643 -188 -139 -113,299 581 979 -350,472 795 1255 -350,346 536 784 -9 -20 -18,496 838 1292 350,305 593 984 350,238 409 638 170 119 91,172 225 277 350',
    'Y': '506 848 1332/157 335 570 350,157 335 570 112 48 68,-5 0 0 -350,191 250 299 -350,260 437 674 -96 -103 -65,328 625 1054 -350,511 849 1331 -350,349 527 762 112 47 72,349 527 762 350',
    'Z': '492 766 1180/31 41 40 350,31 41 40 251 279 270,224 425 727 -191 -191 -195,228 427 727 -185 -187 -190,58 85 84 -185 -187 -190,58 85 84 -350,450 715 1130 -350,450 715 1130 -251 -279 -270,257 332 444 191 191 195,254 330 443 185 187 190,453 718 1133 185 187 190,453 718 1133 350',
    '0': '534 897 1359/222 281 338 359 357 357,~134 193 250 359 357 357,~38 96 153 299 297 297,38 96 153 204 202 202,38 96 153 -210 -208 -208,~38 96 153 -302 -300 -300,~139 198 255 -359 -357 -357,222 281 338 -359 -357 -357,310 615 1021 -359 -357 -357,~393 698 1104 -359 -357 -357,~496 801 1206 -302 -300 -300,496 801 1206 -210 -208 -208,496 801 1206 204 202 202,~496 801 1206 299 297 297,~398 703 1108 359 357 357,310 615 1021 359 357 357/229 288 345 188,304 609 1014 188,304 609 1014 -188 -189 -189,229 288 345 -188 -189 -189,229 288 345 188,~229 288 345 188 189 189,~229 288 345 188',
    '1': '350 476 681/108 175 296 350,108 175 296 -180 -180 -183,14 38 77 -175 -173 -170,14 38 77 -305 -303 -300,300 367 488 -360 -360 -363,300 367 488 350',
    '2': '510 856 1328/38 96 153 350,38 96 153 193 195 186,~38 96 153 130 133 119,~96 163 237 38 46 8,139 231 324 5 18 -5,267 544 969 -99 -110 -118,~279 561 992 -113 -117 -123,~288 571 1005 -143 -134 -143,288 571 1005 -158 -149 -158,288 571 1005 -209 -208 -208,219 291 352 -209 -208 -208,219 291 352 -109 -97 -100,39 105 166 -136 -132 -132,39 105 166 -211 -213 -213,~39 105 166 -251 -252 -252,~64 129 190 -307,~108 174 235 -342 -341 -341,~170 240 301 -358 -357 -357,207 282 343 -358 -357 -357,299 580 1014 -358 -357 -357,~337 622 1056 -358 -357 -357,~399 688 1122 -343 -342 -341,~443 734 1168 -310 -309 -306,~468 758 1192 -255 -256 -252,468 758 1192 -215 -217 -213,468 758 1192 -163 -144 -159,~468 758 1192 -133 -114 -123,~455 743 1173 -84 -65 -62,~428 710 1134 -41 -26 -15,~383 659 1071 -3 5 16,352 623 1027 17 19 23,248 326 383 116 139 136,~230 301 357 135 149 141,~216 282 339 168 170 167,216 282 339 184 186 183,216 282 339 201,303 592 1019 201,303 592 1019 128 124 124,480 779 1205 152 156 156,480 779 1205 204,~480 779 1205 294,~388 683 1109 350,318 602 1028 350',
    '3': '527 872 1358/38 96 153 159 155 151,221 268 325 126 124 120,221 268 325 207 205 201,263 553 982 207 205 201,~281 575 1004 207 205 201,~305 604 1032 185 179 175,305 604 1032 166 158 154,305 604 1032 105 104 104,~305 604 1032 85,~280 577 1006 62,259 557 986 62,224 371 573 62,224 371 573 -71,250 543 972 -71,~268 563 992 -71,~290 590 1018 -95 -94 -94,290 590 1018 -113,290 590 1018 -170 -160 -156,~290 590 1018 -187 -180 -176,~268 562 991 -207 -205 -201,249 541 970 -207 -205 -201,225 274 331 -207 -205 -201,225 274 331 -129 -115 -111,41 102 159 -162 -146 -142,41 102 159 -223 -221 -217,~41 102 159 -257 -255 -251,~63 124 181 -308 -306 -301,~106 166 223 -342 -340 -336,~171 231 288 -359 -357 -353,214 275 332 -359 -357 -353,301 583 1012 -359 -357 -353,~345 628 1056 -359 -357 -353,~410 695 1124 -339 -338 -334,~452 739 1168 -302 -299 -295,~474 762 1191 -249 -240 -236,474 762 1191 -215 -201 -197,474 762 1191 -142 -151 -151,~474 762 1191 -83 -85 -85,~418 708 1137 -20,358 653 1082 -10,~422 708 1137 -5 -6 -6,~489 776 1205 58 61 61,489 776 1205 131 137 137,489 776 1205 209 198 194,~489 776 1205 252 242 238,~462 749 1178 310 303 299,~414 700 1129 345 340 336,~347 633 1062 359 357 353,307 593 1022 359 357 353,210 269 326 359 357 353,~131 190 246 359 357 353,~38 96 153 303 301 297,38 96 153 217 215 211',
    '4': '524 848 1344/6 16 15 224 209 210,6 16 15 93 68 59,216 456 821 -350,442 663 1025 -350,442 663 1025 72 56 61,499 785 1245 72 56 61,499 785 1245 224 209 210,442 663 1025 224 209 210,442 663 1025 350,252 474 833 350,252 474 833 224 209 210/175 231 330 76 60 61,252 474 833 76 60 61,252 474 833 -98 -166 -199',
    '5': '436 804 1244/187 388 617 356,~173 359 548 356,~139 283 412 352 354 352,~101 204 290 345 348 344,~64 128 191 335 336 333,47 99 159 329 327 327,11 64 123 186 187 188,~23 92 158 191 193 196,~54 157 250 201 203 205,~90 237 370 209 210 211,~129 335 519 214,147 396 609 214,~165 434 697 214,~196 492 820 207 207 205,~219 531 897 188 189 186,~233 550 931 156 157 155,233 550 931 131 133 132,~233 550 931 109 111 109,~223 535 898 79 80 78,~202 497 818 59 60 59,~169 429 687 50 50 51,145 377 589 50 50 51,~124 327 510 50 50 51,~85 240 378 55 54 54,~51 164 266 62 62 61,~23 94 168 71 71 70,12 61 121 76 76 77,42 96 156 -350,381 656 1034 -350,349 622 1001 -193 -192 -192,165 218 277 -193 -192 -192,158 209 268 -86 -75 -73,~166 226 291 -88 -79 -77,~182 272 362 -90 -85 -83,~198 327 455 -92 -90 -88,~217 391 569 -93 -93 -91,227 425 637 -93 -93 -91,~268 504 769 -93 -93 -91,~341 623 954 -71 -67 -68,~394 703 1071 -19 -13 -16,~425 743 1123 68 73 68,425 743 1123 132 132 128,~425 743 1123 207 204 191,~381 684 1066 295 292 278,~312 586 943 342 340 332,~228 458 751 356',
    '6': '497 848 1279/247 428 643 359 357 354,~172 321 471 359 357 354,~85 183 263 341 346 344,~41 103 151 281 298 297,~28 72 115 164 200 199,28 72 115 65 111 111,~28 72 115 -38 3 -12,~64 125 196 -197 -171 -189,~133 233 354 -304 -293 -304,~237 400 587 -359,305 515 738 -359,~314 540 803 -359,~328 571 914 -358 -357 -352,330 577 935 -357 -356 -348,390 664 1031 -212 -221 -200,~385 658 1017 -213 -222 -203,~375 640 960 -216 -224 -208,~365 618 885 -217 -225 -213,~354 595 800 -218 -226 -215,349 583 758 -218 -226 -215,~310 491 645 -218 -226 -215,~257 368 476 -189 -194 -187,~226 294 363 -118 -117 -114,~212 264 306 1 13 10,212 264 306 90 112 106,~212 264 306 121 146 143,~214 280 326 165 185 184,~221 318 393 193 205 204,~234 383 521 206 210 208,244 432 630 206 210 208,~258 483 747 206 210 208,~273 543 883 198 203 204,~281 575 953 181 185 188,~283 584 972 152 154 157,283 584 972 130 129 130,~283 584 972 111 104 103,~279 570 951 82 74 72,~268 534 883 62 58 57,~248 472 756 52 53 53,231 424 649 52 53 53,~210 394 578 52 53 53,~172 317 447 57 58 57,~139 239 333 67 67 66,~109 169 242 81 79 78,94 145 211 89 86 86,94 145 211 -47 -37 -40,~102 171 235 -54 -49 -50,~133 238 316 -71 -68 -68,~176 313 428 -86 -82 -82,~230 392 572 -95 -90 -90,262 428 660 -95 -90 -90,~328 519 815 -95 -90 -90,~408 650 1011 -78 -78 -81,~453 735 1123 -28 -35 -40,~469 776 1164 61 50 46,469 776 1164 134 123 123,~469 776 1164 204 205 206,~454 747 1133 293 299 299,~408 670 1026 342 345 344,~320 535 819 359 357 354',
    '7': '477 728 1128/11 33 52 -151 -116 -116,11 33 52 -350,470 713 1113 -350,470 713 1113 -212 -211 -215,298 430 570 350,107 222 322 350,290 508 866 -201 -198 -198,192 216 236 -201 -198 -198,192 216 236 -118 -83 -83',
    '8': '541 908 1394/219 272 319 177 161 161,~219 272 319 193 182 182,~241 300 348 214 209 209,261 324 372 214 209 209,280 583 1022 214 209 209,~299 607 1046 214 209 209,~322 636 1074 193 182 182,322 636 1074 177 161 161,322 636 1074 113 114 114,~322 636 1074 101 104 104,~316 629 1068 85 89 89,~305 616 1055 74 77 77,~289 598 1037 69 71 71,280 587 1026 69 71 71,261 320 367 69 71 71,~251 309 356 69 71 71,~236 292 339 74 77 77,~225 279 326 85 89 89,~219 272 319 101 104 104,219 272 319 113 114 114/313 620 1059 -178 -163 -163,~313 620 1059 -194 -184 -184,~292 593 1031 -214 -209 -209,274 570 1008 -214 -209 -209,267 339 386 -214 -209 -209,~249 315 363 -214 -209 -209,~228 288 335 -194 -184 -184,228 288 335 -178 -163 -163,228 288 335 -114 -119 -119,~228 288 335 -95 -100 -100,~248 314 361 -75 -76 -76,265 336 384 -75 -76 -76,276 572 1010 -75 -76 -76,~293 594 1033 -75 -76 -76,~313 620 1059 -95 -100 -100,313 620 1059 -114 -119 -119/34 87 138 205 203 203,34 87 138 134,~34 87 138 59,~86 155 203 2,118 212 256 -6,~88 157 205 -14,~45 102 153 -82,45 102 153 -135,45 102 153 -211 -209 -209,~45 102 153 -280 -278 -278,~133 189 240 -359 -357 -357,221 277 328 -359 -357 -357,320 631 1066 -359 -357 -357,~408 719 1154 -359 -357 -357,~495 806 1241 -280 -278 -278,495 806 1241 -211 -209 -209,495 806 1241 -135,~495 806 1241 -82,~452 750 1188 -14,423 696 1138 -6,~455 753 1191 1,~507 821 1256 58,507 821 1256 133,507 821 1256 205 203 203,~507 821 1256 293 291 291,~401 715 1150 359 357 357,321 635 1070 359 357 357,219 272 324 359 357 357,~180 233 284 359 357 357,~112 165 216 344 342 342,~62 115 166 308 306 306,~34 87 138 249 247 247',
    '9': '504 860 1324/252 421 653 -359 -358 -357,~327 529 825 -359 -358 -357,~414 667 1033 -339 -336 -340,~458 746 1145 -275 -276 -283,~471 777 1182 -155 -166 -178,471 777 1182 -56 -78 -89,~471 777 1182 47 34 33,~435 724 1100 203 198 204,~366 615 941 307 306 309,~262 449 709 359 358 357,194 335 558 359 358 357,~180 312 494 359 358 357,~163 280 382 357 356 350,161 272 361 356 355 346,107 186 265 212 220 198,~112 191 279 213 221 201,~122 207 336 216 223 206,~132 228 411 217 224 211,~144 253 496 218 225 213,149 266 537 218 225 213,~189 361 651 218 225 213,~242 484 820 188 197 187,~273 557 933 117 126 117,~286 586 989 -3 3 -5,286 586 989 -93 -94 -101,~286 586 989 -124 -135 -139,~285 569 970 -169 -183 -184,~278 529 902 -197 -208 -207,~265 465 775 -210 -216 -214,254 418 666 -210 -216 -214,~241 368 549 -210 -216 -214,~226 307 413 -203 -210 -210,~218 275 343 -186 -192 -194,~216 265 324 -156 -160 -163,216 265 324 -135 -136 -136,~216 265 324 -116 -112 -109,~219 278 345 -87 -82 -78,~228 313 413 -67 -65 -63,~244 375 540 -57 -59 -59,258 425 647 -57 -59 -59,~274 456 718 -57 -59 -59,~304 534 849 -62 -64 -63,~330 612 962 -71 -73 -72,~355 681 1054 -85 -86 -84,366 705 1085 -93 -92 -92,366 705 1085 46 36 36,~358 681 1061 54 46 46,~331 616 980 71 66 64,~292 541 867 86 80 78,~243 461 723 95 89 87,214 421 636 95 89 87,~159 325 481 95 89 87,~88 192 285 76 74 78,~47 110 173 25 29 37,~30 73 132 -64 -55 -49,30 73 132 -134 -124 -126,~30 73 132 -202 -200 -208,~46 103 164 -289 -292 -301,~93 181 272 -339 -342 -346,~180 316 478 -359 -358 -357',
    '&': '605 872 1236/145 160 174 355 355 352,~120 130 148 355 355 352,~71 80 100 335 338 332,~33 44 61 303 307 300,~9 24 38 261 265 258,9 24 38 240 240 237,9 24 38 123 111 105,~9 24 38 91 77 64,~30 52 68 46 26 10,59 83 97 16 5 -4,129 215 313 -63 -85 -105,~121 204 304 -81 -98 -114,~107 188 292 -112 -123 -132,~98 178 284 -144 -150 -153,~93 173 281 -179 -181 -177,93 173 281 -201 -199 -191,93 173 281 -214 -219 -208,~93 173 281 -282 -285 -276,~171 248 360 -358 -357 -353,240 317 429 -358 -357 -353,323 485 784 -358 -357 -353,~394 558 845 -358 -357 -353,~474 640 924 -288 -286 -281,474 640 924 -225 -223 -228,474 640 924 -166 -162 -159,321 481 765 -146 -134 -123,321 481 765 -214 -214 -211,266 347 456 -214 -214 -211,266 347 456 -175 -176 -171,395 574 838 38 53 89,492 711 1060 -71 -73 -66,585 816 1192 49 32 35,483 680 980 163 157 182,605 872 1236 350,404 635 935 350,367 555 836 288 270 285,357 520 817 302 303 300,~344 504 797 316 317 314,~318 475 759 336 338 334,~290 443 721 349 350 347,~260 405 681 355 355 352,242 381 658 355 355 352/177 193 210 205 205 202,246 405 660 205 205 202,277 448 682 162 164 183,219 315 420 67 30 5,177 193 210 116 114 113,177 193 210 205 205 202,~177 193 210 205 205 202,~177 193 210 205 205 202',
    "'": '260 366 469/34 87 138 -258,34 87 138 -317,~34 87 138 -361,~47 100 151 -376,83 136 187 -376,178 231 282 -376,~214 267 318 -376,~227 280 331 -361,227 280 331 -317,227 280 331 -258,176 229 280 -58,85 138 189 -58',
    '+': '472 721 964/451 658 865 -3,451 658 865 116,300 426 547 116,300 426 547 304 350 350,171 295 417 304 350 350,171 295 417 116,20 62 99 116,20 62 99 -3,171 295 417 -3,171 295 417 -188 -234 -234,300 426 547 -188 -234 -234,300 426 547 -3',
    '-': '270 510 803/26 67 107 -27,244 442 696 -27,244 442 696 122,26 67 107 122',
    '.': '263 380 482/34 87 138 290,34 87 138 208 217 217,~34 87 138 165 174 174,~53 106 157 145 155 155,97 150 202 145 155 155,165 229 280 145 155 155,~210 274 325 145 155 155,~230 293 345 164 173 173,230 293 345 208 217 217,230 293 345 290,~230 293 345 334,~210 274 325 354,166 229 281 354,97 150 202 354,~53 106 157 354,~34 87 138 334',
    '/': '316 517 806/154 322 567 -365,299 474 737 -365,162 195 240 400,17 43 69 400',
    ' ': '227 312 462',
    kerns: 'AA 10 22 39,AJ 4 10 21,AT -39 -61 -116,AV -56 -93 -125,AW -36 -40 -66,AX 10 22 39,AY -49 -94 -125,AZ 5 16 33,BT 5 12 20,CT 5 12 20,DX -14 -27 0,DY -12 -28 -3,EA 6 14 28,ET 4 12 24,EV 4 23 24,EW 5 14 26,EX 6 14 26,EY 4 12 23,EZ 0 9 22,FA -22 -79 -123,FJ -28 -58 -54,FT 6 16 28,FV 6 26 28,FW 6 16 29,FX 6 16 28,FY 6 16 28,KA 10 22 39,KT 6 15 28,KV 6 20 28,KW 6 16 28,KX 10 22 36,KY 6 15 28,KZ 5 16 33,LA 9 20 37,LJ 5 14 26,LS 5 12 20,LT -46 -62 -74,LV -43 -45 -102,LW -24 -18 -22,LX 9 20 36,LY -50 -102 -116,LZ 4 16 31,PA -16 -18 -38,PT 5 16 26,PW 5 12 20,RA 8 20 28,RT -4 10 20,RX 8 20 28,RZ 5 15 24,TA -39 -61 -116,TJ -50 -58 -24,TT 14 18 36,TV 8 24 37,TW 8 20 37,TX 6 15 28,TY 8 19 36,TZ -4 10 26,VA -56 -93 -125,VJ -32 -41 -68,VT 8 24 37,VV 10 29 36,VW 10 26 38,VX 6 20 28,VY 10 26 36,VZ 0 10 27,WA -36 -40 -66,WT 8 20 37,WV 10 26 38,WW 10 22 38,WX 6 16 28,WY 10 22 36,WZ 0 10 27,XA 10 22 39,XT 6 15 28,XV 6 20 28,XW 6 16 28,XX 10 22 36,XY 6 15 28,XZ 5 16 33,YA -49 -94 -125,YJ -47 -109 -82,YT 8 19 36,YV 10 26 36,YW 10 22 36,YX 6 15 28,YY 10 22 36,YZ 0 10 27,ZA 4 16 32,ZJ 0 9 21,ZT 2 13 30,ZV 4 25 32,ZW 4 16 32,ZX 4 16 32,ZY 4 16 32,ZZ -6 10 28,10 -13 -19 -32,12 -13 -22 -34,13 -13 -22 -34,18 -12 -16 -25,19 -10 -12 -22,24 4 9 20,41 -18 -30 -36,44 4 12 23,47 -16 -28 -15,49 -22 -36 -28,54 6 12 20,59 -8 -24 -20,61 -24 -25 -63,64 4 12 22,67 -26 -26 -16,69 -10 -22 -6,71 6 16 27,74 -20 -12 -49,77 6 16 30',
  };
  const HALF = 50;
  const NORMAL = 100;
  const DOUBLE = 200;
  const CAPS = .7; // height of a capital, in em like all below
  const LEAD = .13; // between two lines, and at most
  const SLACK = .5;
  const SPACE = [.42, .7, 1.2]; // between two words that share a line
  const at = ([half, normal, double], setting) => setting < NORMAL
    ? half + (normal - half) * (setting - HALF) / (NORMAL - HALF)
    : normal + (double - normal) * (setting - NORMAL) / (DOUBLE - NORMAL);
  // The setting at which samples come to `room`, or the nearest there is.
  function toFill([half, normal, double], room) {
    if (room <= half) return HALF;
    if (room >= double) return DOUBLE;
    return room < normal ? HALF + (NORMAL - HALF) * (room - half) / (normal - half) : NORMAL + (DOUBLE - NORMAL) * (room - normal) / (double - normal);
  }

  const drawn = new Map();
  function letter(character) {
    if (!drawn.has(character)) {
      const [advance, ...contours] = LETTERS[character].split('/').map((contour, index) => index
        ? contour.split(',').map((point) => {
          const bends = point[0] === '~';
          const [half, normal, double, y, ...ys] = point.slice(bends).split(' ').map(Number);
          return { bends, x: [half, normal, double], y: ys.length ? [y, ...ys] : [y, y, y] };
        })
        : contour.split(' ').map(Number));
      const points = contours.flat();
      const edge = (side) => [0, 1, 2].map((k) => points.length ? side(...points.map(({ x }) => x[k])) : 0);
      drawn.set(character, { advance, contours, left: edge(Math.min), right: edge(Math.max) });
    }
    return drawn.get(character);
  }
  let kerns = null;
  const kern = (pair) => (kerns ||= new Map(LETTERS.kerns.split(',').map((row) => [row.slice(0, 2), row.slice(3).split(' ').map(Number)]))).get(pair);
  // The characters a word is drawn with: capitals, no accents, and nothing it has no outline for.
  const spell = (text) => Array.from(String(text).normalize('NFD').toUpperCase()).filter((character) => character.length === 1 && LETTERS[character]);

  // Where each character of a word begins at the three widths, in thousandths of an em
  // from the left of its ink, and where the ink ends.
  const words = new Map();
  function measured(text) {
    if (!words.has(text)) {
      const characters = spell(text);
      const starts = [];
      let pen = [0, 0, 0];
      characters.forEach((character, index) => {
        const { advance, left } = letter(character);
        const closer = index ? kern(characters[index - 1] + character) : null;
        pen = pen.map((x, k) => x + (closer ? closer[k] : 0) - (index ? 0 : left[k]));
        starts.push(pen);
        // Set a little tighter than running text, and most of all between words.
        pen = pen.map((x, k) => x + advance[k] - (character === ' ' ? 60 : 0));
      });
      const last = characters.length - 1;
      words.set(text, { characters, starts, width: [0, 1, 2].map((k) => last < 0 ? 0 : starts[last][k] + letter(characters[last]).right[k]) });
    }
    return words.get(text);
  }
  // How wide the ink of a word is at the three settings, in em.
  const ink = (text) => measured(text).width.map((width) => width / 1000);

  // A word as one path, `size` px to the em, about the middle of its height and from
  // the left of its ink. With `out` it is at the right end of a line: at 0 it ends there,
  // at 1 it has left the screen, past a margin of `edge` px.
  function word(text, setting, size, out, edge = 0) {
    const { characters, starts, width } = measured(text);
    const scale = size / 1000;
    const wide = at(width, setting);
    const shift = out === undefined ? 0 : out * (wide + edge / scale) - wide;
    const px = (value) => Math.round(value * scale * 100) / 100;
    let path = '';
    characters.forEach((character, index) => {
      const from = at(starts[index], setting) + shift;
      for (const contour of letter(character).contours) {
        const spots = contour.map(({ bends, x, y }) => ({ bends, x: from + at(x, setting), y: at(y, setting) }));
        path += 'M' + px(spots[0].x) + ' ' + px(spots[0].y);
        for (let k = 1; k <= spots.length; k += 1) {
          const spot = spots[k % spots.length];
          if (!spot.bends) { if (k < spots.length) path += 'L' + px(spot.x) + ' ' + px(spot.y); continue; }
          // Between two points it bends towards, the curve passes halfway.
          const next = spots[(k + 1) % spots.length];
          const [x, y] = next.bends ? [(spot.x + next.x) / 2, (spot.y + next.y) / 2] : [next.x, next.y];
          path += 'Q' + px(spot.x) + ' ' + px(spot.y) + ' ' + px(x) + ' ' + px(y);
          if (!next.bends) k += 1;
        }
        path += 'Z';
      }
    });
    return path;
  }

  // One name to a line, all of one size: as tall as the stage allows, while the longest
  // still fits. On a short line each name opens until it reaches the margin. On a long
  // one they stand at one width, the longest of them short of the margin, which leaves
  // the one under the pointer room to open. A name with a `strip` shares its line with a
  // time, and if it is `live` also with `facts` px of facts, which go `under` it where
  // the line has no room for them. `room` keeps the height of a line as it was. In px.
  const LONG = 12;
  const REACH = .74;
  const WIDEST = 136; // at rest, so that opening shows
  function nameWall(names, { width, height, least, facts, under, room }) {
    const inks = names.map(({ text }) => ink(text));
    const most = (k) => Math.max(.1, ...inks.map((one) => one[k]));
    const lay = (stage) => {
      const each = room || Math.max(least, stage / Math.max(1, names.length));
      const size = Math.min(each / (CAPS + LEAD), width / most(0), width / Math.min(...inks.map((one) => one[1] || 1)));
      return { room: each, size, pitch: Math.floor(Math.max(least, Math.min(each, size * (CAPS + SLACK)))) };
    };
    let plan = lay(height);
    const beside = width / plan.size >= LONG && facts < width * .42;
    if (!beside) plan = lay(height - under * names.filter(({ live }) => live).length);
    const { size } = plan;
    const measure = width / size;
    const long = measure >= LONG;
    const rest = Math.min(WIDEST, toFill([0, 1, 2].map(most), measure * REACH));
    const slot = at(ink('00M'), rest) + SPACE[1];
    return {
      ...plan, long, beside, slot: slot * size,
      places: names.map(({ strip, live, time }, index) => {
        const name = inks[index];
        if (!strip) return { setting: long ? rest : toFill(name, measure), open: toFill(name, measure), size };
        if (long) {
          const free = measure - (live || time ? slot : 0) - (live && beside ? facts / size + SPACE[1] : 0);
          return { setting: toFill(name, free), time: rest, size: size * Math.min(1, free / name[0]) };
        }
        const line = time ? ink(time).map((em, k) => em + SPACE[k] + name[k]) : name;
        const setting = toFill(line, measure);
        return { setting, time: setting, size: size * Math.min(1, measure / line[0]) };
      }),
    };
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

  return { escape, numeral, lead, bend, trace, cron, cronRuns, cronNext, cronWords, turnOf, dial, reach, ink, word, nameWall, gates, cipher, vault };
});
