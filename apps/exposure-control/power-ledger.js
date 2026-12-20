"use strict";

const crypto = require("node:crypto");

function authorized(token, expected) {
  if (typeof token !== "string" || !expected || token.length > 256) return false;
  const a = Buffer.from(token), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function validateSnapshot(value, now = Date.now()) {
  if (!value || !Array.isArray(value.months) || value.months.length > 1200 ||
      !Number.isFinite(Date.parse(value.recordedAt)) || Date.parse(value.recordedAt) > now + 60000) {
    throw new Error("Invalid monthly ledger snapshot");
  }
  const seen = new Set();
  const months = value.months.map((row) => {
    if (!row || !/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month) || seen.has(row.month) ||
        typeof row.costSgd !== "number" || !Number.isFinite(row.costSgd) || row.costSgd < 0 ||
        !Number.isSafeInteger(row.observedSamples) || row.observedSamples < 0 ||
        !Number.isSafeInteger(row.expectedSamples) || row.expectedSamples < row.observedSamples ||
        !Number.isFinite(Date.parse(row.collectedUntil))) throw new Error("Invalid monthly ledger row");
    seen.add(row.month);
    const start = Date.parse(row.month + "-01T00:00:00+08:00");
    const next = new Date(start + 8 * 3600000);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const end = next.getTime() - 8 * 3600000;
    const through = Date.parse(row.collectedUntil);
    if (through < start || through > end || through > Date.parse(value.recordedAt)) throw new Error("Invalid collection boundary");
    return {
      month: row.month, costSgd: row.costSgd,
      observedSamples: row.observedSamples, expectedSamples: row.expectedSamples,
      collectedUntil: new Date(through).toISOString(),
      final: through === end,
      partial: row.observedSamples < row.expectedSamples,
      coveragePercent: row.expectedSamples ? 100 * row.observedSamples / row.expectedSamples : null,
    };
  }).sort((a, b) => a.month.localeCompare(b.month));
  return { recordedAt: new Date(value.recordedAt).toISOString(), months };
}

// Singapore keeps UTC+8 all year, so each calendar month is a fixed window.
const SINGAPORE_OFFSET_MS = 8 * 3600000;
function singaporeMonth(now = Date.now()) {
  const local = new Date(now + SINGAPORE_OFFSET_MS);
  const year = local.getUTCFullYear(), index = local.getUTCMonth();
  return {
    month: year + "-" + String(index + 1).padStart(2, "0"),
    start: Date.UTC(year, index, 1) - SINGAPORE_OFFSET_MS,
    end: Date.UTC(year, index + 1, 1) - SINGAPORE_OFFSET_MS,
  };
}

// The weekly ledger is durable but lags. Month to date is its total for the
// current Singapore month plus live samples after its checkpoint; Prometheus
// keeps only 14 days, so it cannot integrate a whole month by itself.
function monthToDateWindow(snapshot, now = Date.now()) {
  const { month, start } = singaporeMonth(now);
  const row = (Array.isArray(snapshot?.months) ? snapshot.months : []).find((entry) => entry?.month === month);
  const checkpoint = row ? Date.parse(row.collectedUntil) : NaN;
  return {
    month, start, now,
    from: Math.min(now, Math.max(start, Number.isFinite(checkpoint) ? checkpoint : start)),
    recorded: row && Number.isFinite(checkpoint) ? row : null,
  };
}

// Two-minute samples of SGD/hour integrate as `* 120 / 3600`, the same way the
// ledger collector does, so the figure does not jump when a collection lands.
const SAMPLE_SECONDS = 120;
function monthToDate(window, live) {
  const recorded = window.recorded;
  const seconds = (window.now - window.from) / 1000;
  // A missing sample is missing coverage, never zero consumption.
  const expected = live.series * Math.floor(seconds / SAMPLE_SECONDS);
  const observed = Math.min(live.samples, expected);
  if (!(live.costPerHourSum >= 0) || (!live.series && seconds >= 3 * SAMPLE_SECONDS)) {
    throw new Error("No live power cost samples since the last collection");
  }
  const liveSgd = live.costPerHourSum * SAMPLE_SECONDS / 3600;
  const recordedSgd = recorded ? recorded.costSgd : 0;
  const totalObserved = (recorded ? recorded.observedSamples : 0) + observed;
  const totalExpected = (recorded ? recorded.expectedSamples : 0) + expected;
  return {
    state: "live",
    month: window.month,
    costSgd: recordedSgd + liveSgd,
    recordedSgd,
    recordedThrough: recorded ? new Date(window.from).toISOString() : null,
    liveSgd,
    through: new Date(window.now).toISOString(),
    coveragePercent: totalExpected ? 100 * totalObserved / totalExpected : null,
  };
}

module.exports = { authorized, validateSnapshot, singaporeMonth, monthToDateWindow, monthToDate };
