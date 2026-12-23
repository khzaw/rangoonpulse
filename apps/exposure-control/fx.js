/* Presentation layer for the control panel: motion, palette and toasts. Owns no data. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(null);
  else root.Fx = factory(root);
})(typeof window === 'object' ? window : globalThis, function (window) {
  'use strict';

  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const reducedMotion = () => Boolean(window?.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  /* ------------------------------------------------------------ ranking */

  // Subsequence match that rewards word starts and runs, so "dall" finds
  // "Disable all" before "Deploy all sites".
  function score(query, text) {
    const needle = String(query || '').toLowerCase().replace(/\s+/g, '');
    const hay = String(text || '').toLowerCase();
    if (!needle) return 1;
    let total = 0;
    let at = -1;
    let run = 0;
    for (const char of needle) {
      const next = hay.indexOf(char, at + 1);
      if (next < 0) return 0;
      run = next === at + 1 ? run + 1 : 0;
      const wordStart = next === 0 || /[\s/·:_-]/.test(hay[next - 1]);
      total += 1 + run * 2 + (wordStart ? 4 : 0) - Math.min(3, (next - at - 1) * 0.1);
      at = next;
    }
    return total + (hay.startsWith(needle) ? 8 : 0);
  }

  function rank(query, items) {
    const list = Array.isArray(items) ? items : [];
    if (!String(query || '').trim()) return list.slice();
    return list
      .map((item, index) => ({ item, index, value: Math.max(score(query, item.label) * 2, score(query, [item.group, item.hint, item.keywords].filter(Boolean).join(' '))) }))
      .filter((entry) => entry.value > 0)
      .sort((a, b) => b.value - a.value || a.index - b.index)
      .map((entry) => entry.item);
  }

  /* ------------------------------------------------------- interactions */

  // Changes take effect immediately. Only the new label enters the live
  // region, and identical polling results leave it alone.
  function swapText(node, text, effect = 'is-swapping-text') {
    if (node.textContent === text) return;
    node.textContent = text;
    if (text && node.isConnected) replay(node, effect);
  }

  // Use the field's existing input handler so clearing preserves other
  // filters, open rows and drafts. The palette keeps its native Escape.
  function clearable(input) {
    const button = input.ownerDocument.createElement('button');
    button.type = 'button';
    button.className = 'search-clear';
    button.setAttribute('aria-label', 'Clear search');
    if (input.type === 'search') {
      button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-close"/></svg>';
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || event.isComposing || !input.value) return;
        event.preventDefault();
        clear();
      });
    } else {
      button.textContent = 'Clear';
    }
    function clear() {
      input.focus({ preventScroll: true });
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      replay(input, 'is-clearing');
    }
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', clear);
    input.after(button);
  }

  // One text gives way to another from the left, with a few passing characters
  // at the edge between them. A newer run on the same node ends this one, which
  // then resolves false.
  const decryptions = new WeakMap();
  function decrypt(node, from, to, duration = 440) {
    const run = {};
    decryptions.set(node, run);
    node.textContent = to;
    if (!window?.requestAnimationFrame || reducedMotion() || window.document.documentElement.classList.contains('keyboard')) return Promise.resolve(true);
    node.innerHTML = '<b></b><i></i><span></span>';
    const [settled, edge, rest] = node.children;
    const glyphs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const length = Math.max(from.length, to.length);
    const width = Math.max(4, Math.ceil(length / 24));
    let began = 0;
    return new Promise((resolve) => {
      function frame(now) {
        if (decryptions.get(node) !== run) { resolve(false); return; }
        began ||= now;
        const at = Math.floor(Math.min(1, (now - began) / duration) * (length + width)) - width;
        if (at >= length) { node.textContent = to; resolve(true); return; }
        const start = Math.max(0, at);
        settled.textContent = to.slice(0, start);
        edge.textContent = to.slice(start, at + width).replace(/\S/g, () => glyphs[Math.floor(Math.random() * glyphs.length)]);
        rest.textContent = from.slice(at + width);
        window.requestAnimationFrame(frame);
      }
      frame(window.performance.now());
    });
  }

  let errorId = 0;
  function fieldError(input, message) {
    const row = input.parentElement;
    let error = row.querySelector('.field-error');
    if (!error) {
      error = input.ownerDocument.createElement('span');
      error.id = 'field-error-' + ++errorId;
      error.className = 'field-error';
      row.appendChild(error);
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', error.id);
      input.addEventListener('input', () => {
        input.removeAttribute('aria-invalid');
        input.removeAttribute('aria-describedby');
        error.remove();
      }, { once: true });
    }
    error.textContent = message;
    input.focus();
    replay(input, 'is-shaking');
  }

  /* --------------------------------------------------------- digit roll */

  // Each digit is a ten-row strip moved by --d; `from` supplies the digits a
  // previous value showed, aligned from the right, so only changes travel.
  function rollMarkup(text, from) {
    const next = String(text ?? '');
    const previous = String(from ?? '');
    return Array.from(next).map((char, index) => {
      if (!/\d/.test(char)) return '<span class="roll-char">' + escape(char) + '</span>';
      const old = previous[previous.length - (next.length - index)];
      return '<span class="roll-digit" data-d="' + char + '" style="--d:' + (/\d/.test(old || '') ? old : 0) + '"><span class="roll-strip" aria-hidden="true">0<br>1<br>2<br>3<br>4<br>5<br>6<br>7<br>8<br>9</span></span>';
    }).join('');
  }

  // The readable value stays in the DOM once; the moving strips are decoration.
  function roll(element, text, previous) {
    const next = String(text ?? '');
    if (!element) return;
    if (!/\d/.test(next)) { element.textContent = next; return; }
    // An unknown reading isn't zero. Show the first real value in place,
    // and roll only between two measured values.
    const first = !/\d/.test(previous || '');
    const still = first || previous === next || reducedMotion() || !window?.requestAnimationFrame;
    element.innerHTML = '<span class="sr-only">' + escape(next) + '</span><span aria-hidden="true">' + rollMarkup(next, still ? next : previous) + '</span>';
    if (first) replay(element, 'is-popping');
    if (still) return;
    const settle = () => element.querySelectorAll('.roll-digit').forEach((digit) => digit.style.setProperty('--d', digit.dataset.d));
    // Two frames: the first paints the starting digits, the second moves them.
    window.requestAnimationFrame(() => window.requestAnimationFrame(settle));
  }

  /* --------------------------------------------------------- live ticks */

  // Characters that differ, walked from the right so a carry ripples leftward
  // the way an odometer turns over: 12:59:59 → 13:00:00 moves six glyphs in turn.
  function tickPlan(previous, next) {
    const before = Array.from(String(previous ?? ''));
    const after = Array.from(String(next ?? ''));
    const plan = [];
    for (let index = after.length - 1; index >= 0; index -= 1) {
      if (before[index] !== after[index]) plan.push({ index, char: after[index], order: plan.length });
    }
    return plan;
  }

  // One slot per character. A changed glyph lifts out while its successor
  // rises in beneath it; `after` continues a cascade begun by another element.
  // Returns how many glyphs moved so a neighbour can carry on from there.
  function tick(element, text, { animate = true, after = 0, stagger = 55 } = {}) {
    if (!element) return 0;
    const next = String(text ?? '');
    const slots = element.children;
    const glyph = (char, state) => '<span class="tick-glyph' + (state ? ' ' + state : '') + '">' + escape(char) + '</span>';
    if (slots.length !== Array.from(next).length) {
      element.innerHTML = Array.from(next).map((char) => '<span class="tick-slot">' + glyph(char) + '</span>').join('');
      return 0;
    }
    const shown = Array.from(slots, (slot) => slot.lastElementChild?.textContent || '').join('');
    const plan = tickPlan(shown, next);
    const motion = animate && !reducedMotion();
    for (const step of plan) {
      const slot = slots[step.index];
      slot.querySelectorAll('.is-leaving').forEach((old) => old.remove());
      const current = slot.lastElementChild;
      if (!motion || !current) { slot.innerHTML = glyph(step.char); continue; }
      const delay = (after + step.order) * stagger + 'ms';
      current.className = 'tick-glyph is-leaving';
      current.style.animationDelay = delay;
      current.addEventListener('animationend', () => current.remove(), { once: true });
      current.addEventListener('animationcancel', () => current.remove(), { once: true });
      slot.insertAdjacentHTML('beforeend', glyph(step.char, 'is-entering'));
      const entering = slot.lastElementChild;
      entering.style.animationDelay = delay;
      // A settled glyph drops its filled animation so nothing stays composited.
      entering.addEventListener('animationend', () => { entering.className = 'tick-glyph'; entering.style.animationDelay = ''; }, { once: true });
    }
    return plan.length;
  }

  /* -------------------------------------------------------------- moving */

  const holdsStill = () => !window?.requestAnimationFrame || reducedMotion() || window.document.documentElement.classList.contains('keyboard');

  // Numbers that make for new values without passing them, and keep their speed when
  // the value changes on the way, so a quick pointer cannot make them jump. `draw` gets
  // a node and its numbers in every frame that moves them. With a higher `pull` they
  // arrive sooner; `from` and `wait` let them set off from elsewhere, or later.
  function follow(draw) {
    const known = new WeakMap();
    const moving = new Set();
    let frame = 0;
    const land = (node, item) => { Object.assign(item, { at: item.to, speed: item.to.map(() => 0) }); moving.delete(node); draw(node, item.at); };
    function step(now) {
      frame = 0;
      for (const node of moving) {
        const item = known.get(node);
        const time = (now - item.since) / 1000;
        if (time <= 0) continue;
        item.since = now;
        const kept = Math.exp(-item.pull * time);
        const off = item.at.map((at, k) => at - item.to[k]);
        const push = item.speed.map((speed, k) => speed + item.pull * off[k]);
        item.speed = item.speed.map((speed, k) => (speed - item.pull * push[k] * time) * kept);
        item.at = item.to.map((to, k) => to + (off[k] + push[k] * time) * kept);
        if (item.to.every((to, k) => Math.abs(item.at[k] - to) + Math.abs(item.speed[k]) / item.pull < (Math.abs(to) || 1) * 2e-4)) land(node, item);
        else draw(node, item.at);
      }
      if (moving.size) frame ||= window.requestAnimationFrame(step);
    }
    return {
      set(node, to, { pull = 12, from, wait = 0 } = {}) {
        const item = known.get(node) || { at: from || to, speed: to.map(() => 0), to: null };
        const same = item.to && !from && item.to.every((value, k) => value === to[k]);
        known.set(node, item);
        if (same && moving.has(node)) return;
        if (from && item.to) Object.assign(item, { at: from, speed: to.map(() => 0) });
        Object.assign(item, { to, pull });
        if (holdsStill() || item.at.every((value, k) => value === to[k])) { land(node, item); return; }
        if (!moving.has(node) || from) item.since = window.performance.now() + wait;
        if (from) draw(node, item.at);
        moving.add(node);
        frame ||= window.requestAnimationFrame(step);
      },
      redraw(node) { if (known.has(node)) draw(node, known.get(node).at); },
    };
  }

  // Nodes slide from where they stand on the screen to where `change` leaves them, on
  // one curve and off the main thread, even if `change` scrolls the page. Those that
  // `opens` picks also show as much more or less of themselves as the nodes below them
  // uncover or cover, so that nothing of them sticks out past the last one. Nodes that
  // are on their way all set off again from there, unless nothing changes for any.
  const SLIDE = { duration: 520, easing: 'cubic-bezier(.3, .7, 0, 1)' };
  const slides = new WeakMap();
  const covers = new WeakMap();
  function send(moves, node, by, frames) {
    moves.get(node)?.cancel();
    if (Math.abs(by) < .5) return null;
    const move = node.animate(frames, SLIDE);
    moves.set(node, move);
    return move.finished.finally(() => { if (moves.get(node) === move) moves.delete(node); });
  }
  function slide(nodes, change, opens = () => false) {
    if (holdsStill()) { change(); return Promise.resolve(); }
    const place = (node) => {
      const { top, height } = node.getBoundingClientRect();
      const { transform, clipPath } = window.getComputedStyle(node);
      const shift = slides.has(node) ? new window.DOMMatrixReadOnly(transform).m42 : 0;
      const cut = covers.has(node) ? parseFloat(clipPath.split(' ')[2]) || 0 : 0;
      return { seen: top, rest: top - shift, height, shown: height - cut };
    };
    const before = nodes.map(place);
    const scrolled = window.scrollY;
    change();
    const after = nodes.map(place);
    const same = window.scrollY === scrolled && after.every(({ rest, height }, index) => Math.abs(rest - before[index].rest) + Math.abs(height - before[index].height) < .5);
    return Promise.allSettled(nodes.flatMap((node, index) => {
      if (same) return [slides, covers].map((moves) => moves.get(node)?.finished);
      const by = before[index].seen - after[index].rest;
      const more = opens(node) ? after[index].height - before[index].shown : 0;
      return [
        send(slides, node, by, [{ transform: 'translateY(' + by.toFixed(2) + 'px)' }, { transform: 'none' }]),
        send(covers, node, more, [{ clipPath: 'inset(0 0 ' + more.toFixed(2) + 'px)' }, { clipPath: 'inset(0)' }]),
      ];
    }));
  }

  /* ------------------------------------------------------------- strokes */

  // A clock whose numerals are strokes that bend from one into the next; looks.js
  // draws them. They stand in cells of one width, except that the first begins
  // the line. `show` sets a time at once and `turn` moves to it. `unfold` opens it
  // out of the dashes of a clock that is not set: `read` gives the time some
  // milliseconds from now, and what returns is how many of them it takes.
  const UNFOLD = 1560;
  function strokes(element, { numeral, lead, bend, trace }) {
    const colon = (x) => '<path d="M' + x + ' 117h130v126h-130zM' + x + ' 498h130v126h-130z"/>';
    const cell = (x) => '<path data-cell transform="translate(' + x + ')"/>';
    element.innerHTML = '<svg viewBox="0 0 4200 726" aria-hidden="true">' + cell(0) + '<g>' + cell(310) + colon(660) + cell(1140) + cell(1760) + colon(2110) + cell(2590) + cell(3210) + '</g></svg>';
    const line = element.querySelector('g');
    const cells = Array.from(element.querySelectorAll('[data-cell]'), (node) => ({ node, digit: null, form: null, move: null }));
    let place = null;
    let frame = 0;
    const stand = ([x, after]) => {
      place = [x, after];
      cells[0].node.setAttribute('transform', 'translate(' + x.toFixed(1) + ')');
      line.setAttribute('transform', 'translate(' + after.toFixed(1) + ')');
    };
    function rest(item, digit) {
      Object.assign(item, { digit, form: null, move: null });
      item.node.setAttribute('d', numeral(digit));
      item.node.classList.remove('is-turning');
      if (item === cells[0]) stand(lead(digit));
    }
    // Starts at once, and takes its time to settle.
    const ease = (t) => 1 - (1 - t ** 1.4) ** 4;
    function step(now) {
      frame = 0;
      for (const item of cells) {
        const move = item.move;
        if (!move || now < move.from) continue;
        const t = (now - move.from) / move.length;
        if (t >= 1) { rest(item, item.digit); continue; }
        item.node.classList.add('is-turning');
        item.form = move.bend(ease(t));
        item.node.setAttribute('d', trace(item.form));
        if (move.stand) stand(move.stand.map(([from, to]) => from + (to - from) * ease(t)));
      }
      if (cells.some((item) => item.move)) frame = window.requestAnimationFrame(step);
    }
    function start(item, digit, wait, length) {
      const move = { bend: bend(item.form || item.digit, digit), from: window.performance.now() + wait, length };
      if (item === cells[0] && item.digit !== null) move.stand = lead(digit).map((to, index) => [place[index], to]);
      Object.assign(item, { digit, move });
      frame ||= window.requestAnimationFrame(step);
    }
    const show = (digits) => cells.forEach((item, index) => rest(item, Number(digits[index])));
    return {
      show,
      turn(digits) {
        if (reducedMotion() || cells[0].digit === null) { show(digits); return; }
        // A change of several runs from the last of them to the first.
        let order = 0;
        for (const index of [5, 4, 3, 2, 1, 0]) if (cells[index].digit !== Number(digits[index])) start(cells[index], Number(digits[index]), 70 * order++, 640);
      },
      unfold(read) {
        if (reducedMotion() || window.document.documentElement.classList.contains('keyboard')) { show(read(0)); return 0; }
        const digits = read(UNFOLD);
        stand(lead(Number(digits[0])));
        cells.forEach((item, index) => {
          Object.assign(item, { digit: null, form: null });
          item.node.setAttribute('d', trace(bend(null, 0)(0)));
          start(item, Number(digits[index]), 160 + index * 80, UNFOLD - 560);
        });
        return UNFOLD;
      },
    };
  }

  /* ------------------------------------------------------------- pages */

  // Whatever should move in together keys off one class for one beat: a page
  // when it comes on screen, a region when its first data lands.
  const ARRIVAL = 2600;
  const arrivals = new WeakMap();
  function arrive(node) {
    if (!window || reducedMotion() || window.document.documentElement.classList.contains('keyboard')) return;
    window.clearTimeout(arrivals.get(node));
    node.classList.add('is-arriving');
    arrivals.set(node, window.setTimeout(() => node.classList.remove('is-arriving'), ARRIVAL));
  }

  // The screen changes behind a sheet of its own colour: what was there sinks into
  // it, and what comes rises out of it. The page itself never moves. In a view
  // transition it can: a browser may draw its pictures of the page lower than the page.
  const SINK = 90;
  const RISE = 280;
  let waiting = null;
  function make() {
    const change = waiting;
    waiting = null;
    change?.();
  }
  function behindSheet(change, name) {
    const document = window.document;
    const root = document.documentElement;
    make();
    if (document.hidden || reducedMotion() || root.classList.contains('keyboard')) { change(); return; }
    const sheet = document.createElement('div');
    sheet.className = 'sheet ' + name;
    sheet.style.backgroundColor = window.getComputedStyle(root).backgroundColor;
    document.body.append(sheet);
    waiting = change;
    sheet.animate({ opacity: [0, 1] }, { duration: SINK, fill: 'forwards' }).finished.then(() => {
      if (waiting === change) make();
      return sheet.animate({ opacity: [1, 0] }, { duration: RISE, easing: 'cubic-bezier(.2, .6, .35, 1)', fill: 'forwards' }).finished;
    }).finally(() => sheet.remove());
  }

  // Pages change over while the navigation holds still.
  const turn = (update) => behindSheet(update, 'is-page');

  // Every part takes its new colour in the same frame, whatever fades it has.
  function recolour(apply) {
    const root = window.document.documentElement;
    behindSheet(() => {
      root.classList.add('is-recolouring');
      apply();
      void root.offsetWidth;
      root.classList.remove('is-recolouring');
    }, 'is-theme');
  }

  // Browser chrome follows the page's own canvas colour.
  function tint() {
    const document = window.document;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', window.getComputedStyle(document.documentElement).backgroundColor);
  }

  /* --------------------------------------------------------------- glide */

  // Slides one indicator to whichever child currently matches `active`.
  function glide(container, indicator, active, axis) {
    if (!container || !indicator) return () => {};
    let placed = false;
    function sync() {
      const target = container.querySelector(active);
      if (!target || !target.offsetParent) { indicator.style.opacity = '0'; placed = false; return; }
      const from = container.getBoundingClientRect();
      const to = target.getBoundingClientRect();
      if (!placed) indicator.style.transition = 'none';
      indicator.style.opacity = '1';
      // Offsets are measured from the padding box the indicator is placed in.
      if (axis === 'x') {
        indicator.style.width = to.width + 'px';
        indicator.style.transform = 'translateX(' + (to.left - from.left - container.clientLeft + container.scrollLeft) + 'px)';
      } else {
        indicator.style.height = to.height + 'px';
        indicator.style.transform = 'translateY(' + (to.top - from.top - container.clientTop + container.scrollTop) + 'px)';
      }
      if (!placed) { void indicator.offsetWidth; indicator.style.transition = ''; placed = true; }
    }
    new window.MutationObserver(sync).observe(container, { subtree: true, attributes: true, attributeFilter: ['aria-current', 'aria-selected', 'aria-pressed', 'open'] });
    if (window.ResizeObserver) {
      // A new width can also change the window's scrollbar, and a count that
      // appears in one child moves the others along. Measure after the current
      // layout settles, outside the observer callback.
      const sizes = new window.ResizeObserver(() => window.requestAnimationFrame(sync));
      [container, ...container.children].forEach((node) => { if (node !== indicator) sizes.observe(node); });
    }
    window.document.fonts?.ready.then(sync);
    sync();
    return sync;
  }

  /* -------------------------------------------------------------- toasts */

  // Toasts form one deck at the top centre: the newest in front, two older
  // ones peeking below it. Hovering or focusing the deck fans it out and
  // pauses every timer.
  const TOAST_ICONS = {
    done: '<path class="success-check" pathLength="1" d="m4 12 5 5L20 6"/>',
    danger: '<path d="m8 8 8 8M16 8l-8 8"/>',
    warning: '<path d="M12 6.5v7M12 17v.5"/>',
    info: '<circle cx="12" cy="12" r="7"/><path d="M12 8.5V12l2.5 1.5"/>',
    busy: '<path d="M12 5a7 7 0 1 1-7 7"/>',
  };
  const TOAST_LIFETIME = { done: 3600, info: 5200, warning: 7000, danger: 9000, busy: 90000 };
  const toasts = new Map();
  let deckExpanded = false;

  function toastHost() {
    let host = window.document.getElementById('toasts');
    if (!host) {
      host = window.document.createElement('section');
      host.id = 'toasts';
      host.className = 'toasts';
      host.setAttribute('aria-label', 'Notifications');
      host.setAttribute('aria-live', 'polite');
      const expand = (on) => {
        if (deckExpanded === on) return;
        deckExpanded = on;
        host.classList.toggle('is-expanded', on);
        for (const entry of toasts.values()) (on ? pauseToast : startToast)(entry);
        layoutToasts();
      };
      let hovering = false;
      host.addEventListener('pointerenter', (event) => {
        if (event.pointerType !== 'mouse') return;
        hovering = true;
        expand(true);
      });
      host.addEventListener('pointerleave', (event) => {
        if (event.pointerType !== 'mouse') return;
        hovering = false;
        expand(host.contains(window.document.activeElement));
      });
      host.addEventListener('focusin', () => expand(true));
      host.addEventListener('focusout', (event) => expand(hovering || host.contains(event.relatedTarget)));
      window.document.body.appendChild(host);
    }
    return host;
  }

  function startToast(entry) {
    window.clearTimeout(entry.timer);
    if (deckExpanded) return;
    entry.startedAt = Date.now();
    entry.timer = window.setTimeout(() => dismiss(entry.scope), entry.remaining);
  }

  function pauseToast(entry) {
    window.clearTimeout(entry.timer);
    if (entry.startedAt) entry.remaining = Math.max(1200, entry.remaining - (Date.now() - entry.startedAt));
    entry.startedAt = 0;
  }

  // Collapsed, each older card keeps its bottom edge 8px under the one in
  // front of it; expanded, the cards stack in full with a 8px gap.
  function layoutToasts() {
    const host = window.document.getElementById('toasts');
    if (!host) return;
    const deck = [...toasts.values()].sort((a, b) => b.order - a.order);
    if (!deck.length) { host.style.height = '0px'; return; }
    const heights = deck.map((entry) => entry.node.offsetHeight);
    const frontHeight = heights[0] || 0;
    let offset = 0;
    deck.forEach((entry, index) => {
      const style = entry.node.style;
      entry.node.classList.toggle('is-front', index === 0);
      entry.node.style.zIndex = String(deck.length - index);
      if (deckExpanded) {
        style.setProperty('--y', offset + 'px');
        style.setProperty('--s', '1');
        style.setProperty('--o', '1');
      } else {
        style.setProperty('--y', (frontHeight - heights[index] + index * 8) + 'px');
        style.setProperty('--s', String(1 - Math.min(index, 3) * 0.05));
        style.setProperty('--o', index < 3 ? '1' : '0');
      }
      offset += heights[index] + 8;
    });
    host.style.height = (deckExpanded ? Math.max(0, offset - 8) : frontHeight + Math.min(deck.length - 1, 2) * 8) + 'px';
  }

  function dismiss(scope) {
    const entry = toasts.get(scope);
    if (!entry) return;
    toasts.delete(scope);
    window.clearTimeout(entry.timer);
    entry.node.inert = true;
    entry.node.classList.add('is-leaving');
    if (reducedMotion() || window.document.documentElement.classList.contains('keyboard')) entry.node.remove();
    else window.setTimeout(() => entry.node.remove(), 220);
    if (!toasts.size) {
      deckExpanded = false;
      window.document.getElementById('toasts')?.classList.remove('is-expanded');
    }
    layoutToasts();
  }

  const replays = new WeakMap();
  function replay(node, className) {
    if (!window || reducedMotion() || window.document.documentElement.classList.contains('keyboard')) return;
    if (node.classList.contains(className)) {
      window.clearTimeout(replays.get(node));
      node.classList.remove(className);
      void node.offsetWidth;
    }
    node.classList.add(className);
    replays.set(node, window.setTimeout(() => node.classList.remove(className), 300));
  }

  // One toast per scope, updated in place: "Opening…" becomes "Public" on the
  // same card, and the icon morphs instead of a second card stacking up.
  // Options: tone (done|busy|danger|warning|info), detail, action {label, run}.
  function toast(scope, text, options = {}) {
    if (!window) return;
    if (!text) { dismiss(scope); return; }
    const busy = options.busy ?? /(…|\.\.\.)$/.test(text);
    const tone = options.tone || (options.error ? 'danger' : busy ? 'busy' : 'done');
    const detail = options.detail ? String(options.detail) : '';
    let entry = toasts.get(scope);
    if (!entry) {
      // Several areas failing for one reason should read as one message.
      for (const other of toasts.values()) if (other.text === text && other.detail === detail) return;
      const node = window.document.createElement('div');
      node.className = 'toast is-entering';
      node.innerHTML =
        '<button type="button" class="toast-main">' +
          '<span class="toast-icon" aria-hidden="true"><svg viewBox="0 0 24 24"></svg></span>' +
          '<span class="toast-copy"><span class="toast-title"></span><span class="toast-detail"></span></span>' +
        '</button>';
      node.querySelector('.toast-main').addEventListener('click', () => dismiss(scope));
      toastHost().appendChild(node);
      entry = { scope, node, order: 0, tone: '' };
      toasts.set(scope, entry);
    }
    const { node } = entry;
    const changed = entry.text !== text || entry.detail !== detail;
    entry.order = ++toast.order;
    entry.text = text;
    entry.detail = detail;
    node.querySelector('.toast-title').textContent = text;
    const detailNode = node.querySelector('.toast-detail');
    detailNode.textContent = detail;
    detailNode.hidden = !detail;
    node.querySelector('.toast-main').setAttribute('aria-label', text + (detail ? ', ' + detail : '') + '. Dismiss');
    if (entry.tone !== tone) {
      node.querySelector('.toast-icon svg').innerHTML = TOAST_ICONS[tone] || TOAST_ICONS.done;
      if (entry.tone) replay(node.querySelector('.toast-icon'), 'is-morphing');
      entry.tone = tone;
    }
    node.dataset.tone = tone;
    if (changed && !node.classList.contains('is-entering')) replay(node.querySelector('.toast-copy'), 'is-updating');

    node.querySelector('.toast-action')?.remove();
    if (options.action && options.action.label && typeof options.action.run === 'function') {
      const action = window.document.createElement('button');
      action.type = 'button';
      action.className = 'toast-action';
      action.textContent = options.action.label;
      action.addEventListener('click', () => options.action.run());
      node.appendChild(action);
    }

    entry.remaining = options.duration || TOAST_LIFETIME[tone] + (options.action ? 2400 : 0);
    startToast(entry);
    layoutToasts();
    if (node.classList.contains('is-entering')) {
      // Enter from above the deck, then settle into place.
      void node.offsetWidth;
      node.classList.remove('is-entering');
    }
  }
  toast.order = 0;


  /* ------------------------------------------------------------- palette */

  function palette({ getCommands, placeholder }) {
    const document = window.document;
    const dialog = document.createElement('dialog');
    dialog.className = 'palette';
    dialog.setAttribute('aria-label', 'Command palette');
    dialog.innerHTML =
      '<div class="palette-content">' +
        '<div class="palette-field">' +
        '<input class="palette-input" aria-label="Search commands" type="text" role="combobox" aria-expanded="true" aria-controls="paletteList" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="' + escape(placeholder || 'Search commands') + '" />' +
        '<button type="button" class="palette-close" aria-label="Close search"><kbd>esc</kbd><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-close"/></svg></button></div>' +
        '<div id="paletteList" class="palette-list" role="listbox" aria-label="Commands"></div>' +
      '</div>';
    document.body.appendChild(dialog);
    const input = dialog.querySelector('.palette-input');
    clearable(input);
    const list = dialog.querySelector('.palette-list');
    dialog.querySelector('.palette-close').onclick = () => dialog.close();
    // iOS leaves the layout viewport full-height above the software keyboard.
    const fitKeyboard = () => dialog.style.setProperty('--visible-height', window.visualViewport.height + 'px');
    dialog.addEventListener('close', () => window.visualViewport?.removeEventListener('resize', fitKeyboard));
    let commands = [];
    let visible = [];
    let active = 0;

    function paint() {
      visible = rank(input.value, commands).slice(0, 40);
      active = Math.max(0, Math.min(active, visible.length - 1));
      let group = null;
      list.innerHTML = visible.length ? visible.map((command, index) => {
        const heading = !input.value.trim() && command.group !== group ? '<div class="palette-group" role="presentation">' + escape(command.group) + '</div>' : '';
        group = command.group;
        return heading + '<div class="palette-item' + (command.danger ? ' is-danger' : '') + '" role="option" id="palette-option-' + index + '" data-index="' + index + '" aria-selected="' + (index === active) + '">' +
          '<span class="palette-label">' + escape(command.label) + '</span>' +
          (command.hint ? '<span class="palette-hint">' + escape(command.hint) + '</span>' : '') + '</div>';
      }).join('') : '<div class="palette-empty">No match</div>';
      input.setAttribute('aria-activedescendant', visible.length ? 'palette-option-' + active : '');
    }

    function move(delta) {
      if (!visible.length) return;
      active = (active + delta + visible.length) % visible.length;
      list.querySelectorAll('[role="option"]').forEach((option, index) => option.setAttribute('aria-selected', String(index === active)));
      input.setAttribute('aria-activedescendant', 'palette-option-' + active);
      list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    }

    function run(index) {
      const command = visible[index];
      if (!command) return;
      dialog.close();
      command.run();
    }

    function open() {
      if (dialog.open) return;
      commands = getCommands();
      input.value = '';
      active = 0;
      paint();
      dialog.showModal();
      if (window.visualViewport) {
        fitKeyboard();
        window.visualViewport.addEventListener('resize', fitKeyboard);
      }
      list.scrollTop = 0;
      input.focus();
    }

    input.addEventListener('input', () => { active = 0; paint(); list.scrollTop = 0; });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') { event.preventDefault(); move(1); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); move(-1); }
      else if (event.key === 'Enter') { event.preventDefault(); run(active); }
    });
    list.addEventListener('click', (event) => {
      const option = event.target.closest('[data-index]');
      if (option) run(Number(option.dataset.index));
    });
    list.addEventListener('pointermove', (event) => {
      if (event.pointerType === 'touch') return;
      const option = event.target.closest('[data-index]');
      if (option && Number(option.dataset.index) !== active) move(Number(option.dataset.index) - active);
    });
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
    return { open, close: () => dialog.close(), toggle: () => (dialog.open ? dialog.close() : open()) };
  }

  // Reads a drawing by pointer, touch drag or arrow keys. `view()` gives the drawing
  // on screen: `at(x, y)` finds the { line, column } under a point of it, `step()`
  // moves from one to the next, and `peak` is where the keys start. `show(null)`
  // puts the resting state back.
  function survey(stage, view, show) {
    let spot = null;
    let held = false;
    function set(next) {
      if (next === spot || next && spot && next.line === spot.line && next.column === spot.column) return;
      spot = next;
      show(spot);
    }
    function read(event) {
      const { left, top, width, height } = stage.getBoundingClientRect();
      const share = (value) => Math.max(0, Math.min(1, value));
      const next = view()?.at(share((event.clientX - left) / width), share((event.clientY - top) / height));
      if (next) set(next);
    }
    const reset = () => { held = false; set(null); };
    stage.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || !view()) return;
      held = true;
      stage.setPointerCapture(event.pointerId);
      stage.focus({ preventScroll: true });
      read(event);
    });
    stage.addEventListener('pointermove', (event) => { if (held || event.pointerType === 'mouse') read(event); });
    stage.addEventListener('pointerup', () => { held = false; });
    stage.addEventListener('pointercancel', reset);
    stage.addEventListener('pointerleave', (event) => { if (!held && event.pointerType === 'mouse') reset(); });
    stage.addEventListener('blur', reset);
    // A tap leaves its reading up until the next tap elsewhere.
    window?.document.addEventListener('pointerdown', function outside(event) {
      if (!stage.isConnected) window.document.removeEventListener('pointerdown', outside);
      else if (spot && !stage.contains(event.target)) reset();
    });
    stage.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') return reset();
      const drawing = view();
      const moves = {
        ArrowLeft: { column: -1 }, ArrowRight: { column: 1 }, ArrowUp: { line: -1 }, ArrowDown: { line: 1 },
        PageUp: { column: 6 }, PageDown: { column: -6 }, Home: { column: -Infinity }, End: { column: Infinity },
      };
      if (!drawing?.peak || !Object.hasOwn(moves, event.key)) return;
      event.preventDefault();
      set(drawing.step(spot || drawing.peak, moves[event.key]));
    });
    // A repaint keeps the reading that was up, if the drawing still has it.
    return { set, refresh: () => { const kept = spot; spot = null; if (kept && view()?.has(kept)) set(kept); else show(null); } };
  }

  return { escape, score, rank, replay, swapText, clearable, decrypt, fieldError, rollMarkup, roll, tickPlan, tick, follow, slide, SLIDE, strokes, arrive, turn, tint, glide, toast, dismiss, palette, survey, recolour };
});
