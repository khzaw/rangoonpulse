const assert = require('node:assert/strict');
const { test } = require('node:test');
const { authorized, validateSnapshot, singaporeMonth, monthToDateWindow, monthToDate } = require('./power-ledger');
const Pulse = require('./pulse');

const row = {
  month: '2026-10', costSgd: 1.2345, observedSamples: 20, expectedSamples: 40,
  collectedUntil: '2026-11-01T00:00:00+08:00',
};
const snapshot = () => ({ token: 'never-return-this', recordedAt: '2026-11-01T00:15:00+08:00', months: [{ ...row }] });

test('ledger authentication is fail-closed and accepts only the configured token', () => {
  assert.equal(authorized('secret', 'secret'), true);
  for (const input of [null, undefined, 1, {}, 'bad', 'x'.repeat(300)]) assert.equal(authorized(input, 'secret'), false);
  assert.equal(authorized('', ''), false);
});

test('monthly snapshot is whitelisted, token-free, finalized at Singapore month-end and coverage-aware', () => {
  const result = validateSnapshot(snapshot(), Date.parse('2026-11-02'));
  assert.equal(result.token, undefined);
  assert.equal(result.months[0].final, true);
  assert.equal(result.months[0].partial, true);
  assert.equal(result.months[0].coveragePercent, 50);
  assert.equal(result.months[0].collectedUntil, '2026-10-31T16:00:00.000Z');
});

test('invalid totals, duplicate months, future dates and impossible coverage are rejected', () => {
  const variants = [
    { costSgd: null }, { costSgd: '1' }, { costSgd: -1 }, { costSgd: Infinity },
    { month: '2026-13' }, { month: '<script>' }, { observedSamples: 41 },
    { expectedSamples: -1 }, { collectedUntil: '2026-12-01T00:00:00+08:00' },
    { collectedUntil: '2026-09-30T00:00:00+08:00' },
  ];
  for (const change of variants) assert.throws(() => validateSnapshot({ ...snapshot(), months: [{ ...row, ...change }] }, Date.parse('2026-11-02')));
  assert.throws(() => validateSnapshot({ ...snapshot(), months: [row, row] }, Date.parse('2026-11-02')));
  assert.throws(() => validateSnapshot(snapshot(), Date.parse('2026-10-01')));
});

test('monthly chart has distinct empty and unavailable states without invented values', () => {
  assert.match(Pulse.monthlyLedger(), /Awaiting the first collection/);
  assert.match(Pulse.monthlyLedger({ state: 'unavailable', months: [] }), /history unavailable/);
  assert.doesNotMatch(Pulse.monthlyLedger({ state: 'unavailable' }), /monthly-bars/);
});

test('monthly chart uses measured totals, partial patterns, real zero and keyboard-readable labels', () => {
  const data = validateSnapshot(snapshot(), Date.parse('2026-11-02'));
  data.months.push({ ...data.months[0], month: '2026-11', costSgd: 0, final: false });
  const html = Pulse.monthlyLedger(data, Date.parse('2026-11-02'));
  assert.match(html, /monthly-bars/);
  assert.match(html, /Recorded monthly homelab electricity costs/);
  assert.match(html, /Iris included from 28 Oct 2026, 16:30 SGT; earlier totals cluster-only/);
  assert.match(html, /height:0\.000%/);
  assert.match(html, /Final · partial coverage/);
  assert.match(html, /50% coverage/);
  assert.match(html, /tabindex="0"/);
  assert.match(html, /is-partial/);
  assert.doesNotMatch(html, /is-overdue/);
  assert.match(Pulse.monthlyLedger(data, Date.parse('2026-11-12')), /Collection overdue/);
  assert.doesNotMatch(Pulse.monthlyLedger({ months: [{ month: '<img>', costSgd: 0 }] }), /<img>/);
});

test('Singapore months begin at local midnight regardless of the UTC date', () => {
  assert.deepEqual(singaporeMonth(Date.parse('2026-11-30T16:00:00Z')), {
    month: '2026-12', start: Date.parse('2026-12-01T00:00:00+08:00'), end: Date.parse('2027-01-01T00:00:00+08:00'),
  });
  assert.equal(singaporeMonth(Date.parse('2026-11-30T15:59:59Z')).month, '2026-11');
  assert.equal(singaporeMonth(Date.parse('2026-12-31T16:00:00Z')).month, '2027-01');
});

test('month to date adds live samples after the saved checkpoint, with combined coverage', () => {
  const now = Date.parse('2026-12-20T09:00:00+08:00');
  const ledger = validateSnapshot({ recordedAt: '2026-12-14T00:15:00+08:00', months: [
    { ...row, month: '2026-11', costSgd: 15, collectedUntil: '2026-12-01T00:00:00+08:00' },
    { month: '2026-12', costSgd: 6, observedSamples: 900, expectedSamples: 1000, collectedUntil: '2026-12-14T00:10:00+08:00' },
  ] }, now);
  const window = monthToDateWindow(ledger, now);
  assert.equal(window.from, Date.parse('2026-12-14T00:10:00+08:00'));
  // 6 d 8 h 50 min is 4585 two-minute samples per host.
  const result = monthToDate(window, { costPerHourSum: 90, samples: 4 * 4585 - 40, series: 4 });
  assert.equal(result.state, 'live');
  assert.equal(result.month, '2026-12');
  assert.equal(result.recordedSgd, 6);
  assert.equal(result.liveSgd, 3);
  assert.equal(result.costSgd, 9);
  assert.equal(result.recordedThrough, '2026-12-13T16:10:00.000Z');
  assert.equal(result.coveragePercent, 100 * (900 + 18300) / (1000 + 18340));
});

test('month to date never carries last month forward or invents a live total', () => {
  const ledger = validateSnapshot({ recordedAt: '2026-12-01T00:15:00+08:00', months: [
    { ...row, month: '2026-11', costSgd: 15, collectedUntil: '2026-12-01T00:00:00+08:00' },
  ] }, Date.parse('2026-12-01T00:20:00+08:00'));
  const early = monthToDateWindow(ledger, Date.parse('2026-12-01T00:04:00+08:00'));
  assert.equal(early.from, Date.parse('2026-12-01T00:00:00+08:00'));
  assert.equal(early.recorded, null);
  const result = monthToDate(early, { costPerHourSum: 0, samples: 0, series: 0 });
  assert.equal(result.costSgd, 0);
  assert.equal(result.recordedThrough, null);
  assert.equal(result.coveragePercent, null);
  // Past a few evaluations, no samples at all is an outage, not a free month.
  const later = monthToDateWindow(ledger, Date.parse('2026-12-01T06:00:00+08:00'));
  assert.throws(() => monthToDate(later, { costPerHourSum: 0, samples: 0, series: 0 }), /No live power cost samples/);
  assert.throws(() => monthToDate(later, { costPerHourSum: NaN, samples: 10, series: 1 }));
  // A checkpoint ahead of this clock leaves no live window.
  const skewed = monthToDateWindow({ months: [{ month: '2026-12', costSgd: 1, observedSamples: 1, expectedSamples: 1, collectedUntil: '2026-12-02T00:00:00.000Z' }] }, Date.parse('2026-12-01T12:00:00Z'));
  assert.equal(skewed.from, skewed.now);
});
