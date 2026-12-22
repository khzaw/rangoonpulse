const assert = require('node:assert/strict');
const { test } = require('node:test');
const Looks = require('./looks.js');

test('a day becomes hourly means, and an hour without a reading stays empty', () => {
  assert.deepEqual(Looks.hours([20, 20, 40, 40], 2), [20, 40]);
  assert.deepEqual(Looks.hours([null, 5, 7, 9], 2), [5, 8], 'a gap is left out of the mean');
  assert.deepEqual(Looks.hours([null, null, 5, 5], 2), [null, 5]);
  assert.deepEqual(Looks.hours([], 3), [null, null, null]);
  assert.equal(Looks.hours(new Array(289).fill(1)).length, 24);
});

test('a field stands on zero, fills its frame at full and never overflows it', () => {
  const field = (means, full) => Looks.field(means, { width: 40, height: 100, full }).match(/ d="([^"]*)"/g).map((d) => d.slice(4, -1));
  assert.deepEqual(field([.25, .5, 1, .5], 1), ['M0 100V75H10V50H20V0H30V100z', 'M30 100V50h10V100z']);
  assert.deepEqual(field([9, 9, 9, 9], 1), ['M0 100V0H10V0H20V0H30V100z', 'M30 100V0h10V100z']);
  // A gap closes the shape instead of drawing a slope through missing hours.
  assert.deepEqual(field([.5, null, .5, null], 1), ['M0 100V50H10V100zM20 100V50H30V100z', '']);
  assert.match(Looks.field([0, 0]), /class="field-now"/);
  assert.doesNotMatch(Looks.field([0, 0], { full: 0 }), /NaN|Infinity/);
});

test('markup helpers escape every character that could end an attribute', () => {
  assert.equal(Looks.escape('<a href="x">\'&'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  assert.equal(Looks.escape(null), '');
});
