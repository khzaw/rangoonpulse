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

  return { escape, hours, field };
});
