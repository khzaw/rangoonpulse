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

  // The case and its display tilt together inside a stationary hit target.
  function tilt(button) {
    const pointer = window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
    button.addEventListener('pointermove', (event) => {
      if (!pointer.matches || event.pointerType !== 'mouse') return;
      const x = event.offsetX / button.clientWidth - .5;
      const y = event.offsetY / button.clientHeight - .5;
      button.style.setProperty('--pitch', (-y * 10).toFixed(1) + 'deg');
      button.style.setProperty('--yaw', (x * 14).toFixed(1) + 'deg');
    });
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

  /* -------------------------------------------------------- signal field */

  // One heartbeat over u in [0, 1): P wave, QRS spike, T wave.
  function ecg(u) {
    const bump = (center, width) => Math.exp(-(((u - center) / width) ** 2));
    return 0.13 * bump(0.2, 0.045) - 0.16 * bump(0.335, 0.014) + bump(0.37, 0.016) - 0.26 * bump(0.405, 0.016) + 0.27 * bump(0.6, 0.06);
  }

  function sweep(x, o) {
    const loop = o.width + o.gap;
    const age = (((o.head - x) % loop) + loop) % loop;
    return age < o.tail ? (1 - age / o.tail) ** 1.6 : 0;
  }

  // Measure to the whole segment so a steep spike stays continuous.
  function fieldLevel(x, y, o) {
    const at = (px) => o.mid - o.amp * (o.flat ? 0 : ecg((((px / o.period) % 1) + 1) % 1));
    const a = at(x - o.step);
    const b = at(x);
    const distance = Math.max(0, Math.min(a, b) - y, y - Math.max(a, b)) / o.sigma;
    return sweep(x, o) * Math.exp(-distance * distance);
  }

  // The tiny front-panel display has a fixed pixel grid. The case scales it
  // with the rest of the drawing, without remeasuring on every frame.
  function field(canvas) {
    if (!canvas?.getContext || !window) return { setVitals() {}, destroy() {} };
    const context = canvas.getContext('2d');
    const width = 70;
    const height = 24;
    const step = 1.5;
    canvas.width = width * 2;
    canvas.height = height * 2;
    context.scale(2, 2);
    const signal = { width, step, gap: 0, head: width * .8, tail: width, period: width, amp: 12, mid: 16, sigma: 1.1, flat: true };
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let visible = true;
    let frame = 0;
    let last = 0;
    let bpm = 0;

    // Only brightness changes between frames. Rasterize each shape once
    // and skip dark pixels, including the empty space above the trace.
    function trace(flat) {
      const columns = [];
      for (let x = 1; x < width; x += step) {
        const cells = [];
        const peak = { ...signal, flat, head: x };
        for (let y = 1; y < height; y += step) {
          const level = fieldLevel(x, y, peak);
          if (level >= .05) cells.push({ y, level });
        }
        columns.push({ x, cells });
      }
      return columns;
    }
    const baseline = trace(true);
    const heartbeat = trace(false);

    function draw() {
      context.clearRect(0, 0, width, height);
      for (const { x, cells } of signal.flat ? baseline : heartbeat) {
        const brightness = .44 + sweep(x, signal) * .56;
        for (const { y, level } of cells) {
          context.globalAlpha = level * brightness;
          context.fillRect(x - .65, y - .65, 1.3, 1.3);
        }
      }
    }

    function tick(now) {
      const elapsed = Math.min(80, now - last);
      if (elapsed >= 40) {
        last = now;
        signal.head = (signal.head + width * bpm * elapsed / 60000) % width;
        draw();
      }
      frame = window.requestAnimationFrame(tick);
    }

    function sync() {
      window.cancelAnimationFrame(frame);
      context.fillStyle = window.getComputedStyle(canvas).color;
      draw();
      if (visible && !window.document.hidden && !signal.flat && !motion.matches) frame = window.requestAnimationFrame(tick);
    }

    const observer = window.IntersectionObserver ? new window.IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    }) : null;
    observer?.observe(canvas);
    motion.addEventListener('change', sync);
    window.document.addEventListener('visibilitychange', sync);
    return {
      setVitals({ load, live }) {
        signal.flat = !live;
        bpm = live && Number.isFinite(load) ? 46 + Math.max(0, Math.min(1, load)) * 94 : 0;
        sync();
      },
      destroy() {
        window.cancelAnimationFrame(frame);
        observer?.disconnect();
        motion.removeEventListener('change', sync);
        window.document.removeEventListener('visibilitychange', sync);
      },
    };
  }

  /* ----------------------------------------------------------- spotlight */

  // One delegated listener; panels read --mx/--my to light the dots beneath
  // the pointer. Fine pointers only: touch has no hover to follow.
  function spotlight(selector) {
    if (!window?.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    let pending = null;
    let queued = false;
    window.document.addEventListener('pointermove', (event) => {
      pending = event;
      if (queued) return;
      queued = true;
      window.requestAnimationFrame(() => {
        queued = false;
        const target = pending.target?.closest?.(selector);
        if (!target) return;
        const bounds = target.getBoundingClientRect();
        target.style.setProperty('--mx', (pending.clientX - bounds.left).toFixed(1) + 'px');
        target.style.setProperty('--my', (pending.clientY - bounds.top).toFixed(1) + 'px');
      });
    }, { passive: true });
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
      // Changing the rail can also change the window's scrollbar. Measure
      // after the current layout settles, outside the observer callback.
      new window.ResizeObserver(() => window.requestAnimationFrame(sync)).observe(container);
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
        '<div class="palette-field"><span class="palette-prompt" aria-hidden="true">›</span>' +
        '<input class="palette-input" aria-label="Search commands" type="text" role="combobox" aria-expanded="true" aria-controls="paletteList" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="' + escape(placeholder || 'Search commands') + '" />' +
        '<button type="button" class="palette-close icon-btn" aria-label="Close search"><kbd>esc</kbd><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-close"/></svg></button></div>' +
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

  // One slider may span multiple plots. Keep the initial plot during a
  // drag so crossing the gutter never jumps back to the previous day.
  function scrub(slider, plot, inspect) {
    let dragPlot = null;
    const end = () => Number(slider.getAttribute('aria-valuemax'));
    const current = () => Number(slider.getAttribute('aria-valuenow'));
    const enabled = () => slider.getAttribute('aria-disabled') === 'false';
    function read(event) {
      const area = dragPlot || event.target.closest(plot);
      if (!area || !enabled()) return;
      const { left, width } = area.getBoundingClientRect();
      const index = Math.round(Math.max(0, Math.min(1, (event.clientX - left) / width)) * end());
      if (index !== current() || !slider.classList.contains('is-inspecting')) inspect(index);
    }
    function reset() {
      dragPlot = null;
      if (slider.classList.contains('is-inspecting')) inspect(-1);
    }
    slider.addEventListener('pointerdown', (event) => {
      if (!enabled() || !event.isPrimary) return;
      dragPlot = event.target.closest(plot);
      if (!dragPlot) return;
      dragPlot.setPointerCapture(event.pointerId);
      slider.focus({ preventScroll: true });
      read(event);
    });
    slider.addEventListener('pointermove', read);
    slider.addEventListener('pointerup', () => { dragPlot = null; });
    slider.addEventListener('pointercancel', reset);
    slider.addEventListener('pointerleave', (event) => {
      if (!dragPlot && event.pointerType === 'mouse') reset();
    });
    slider.addEventListener('blur', reset);
    slider.addEventListener('keydown', (event) => {
      if (!enabled()) return;
      if (event.key === 'Escape') return reset();
      const index = current();
      const page = Math.max(1, Math.round(end() / 24));
      const keys = {
        ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1,
        Home: 0, End: end(), PageDown: index - page, PageUp: index + page,
      };
      if (!Object.hasOwn(keys, event.key)) return;
      event.preventDefault();
      inspect(Math.max(0, Math.min(end(), keys[event.key])));
    });
  }

  /* -------------------------------------------------------- theme reveal */

  // The new theme opens from the control that chose it. Rare action, so it
  // may be a little special; it is skipped entirely under reduced motion.
  function reveal(origin, apply) {
    const document = window.document;
    if (!document.startViewTransition || reducedMotion() || !origin) { apply(); return; }
    const bounds = origin.getBoundingClientRect();
    const x = bounds.left + bounds.width / 2;
    const y = bounds.top + bounds.height / 2;
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    document.documentElement.classList.add('is-theming');
    const transition = document.startViewTransition(apply);
    transition.ready.then(() => document.documentElement.animate(
      { clipPath: ['circle(0px at ' + x + 'px ' + y + 'px)', 'circle(' + radius + 'px at ' + x + 'px ' + y + 'px)'] },
      { duration: 280, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', pseudoElement: '::view-transition-new(root)' },
    )).catch(() => {});
    transition.finished.finally(() => document.documentElement.classList.remove('is-theming'));
  }

  return { escape, score, rank, replay, swapText, clearable, fieldError, tilt, rollMarkup, roll, tickPlan, tick, ecg, fieldLevel, field, spotlight, glide, toast, dismiss, palette, scrub, reveal };
});
