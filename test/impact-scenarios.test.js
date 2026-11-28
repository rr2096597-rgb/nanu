import test from "node:test";
import assert from "node:assert/strict";
import { FACTORS, estimateTripImpact, compareScenarios } from "../src/impact.js";

const modes = Object.keys(FACTORS);
const distances = [0, 1, 5, 12, 25, 50, 100, 120, 250, 500, 1000, 2500, 5000, 10000];

// 35+ deterministic scenarios across all supported travel modes and distances.
for (const [index, mode] of modes.entries()) {
  for (const km of distances.slice(index, index + 7)) {
    test(`scenario ${mode} at ${km} monthly km is finite and deterministic`, () => {
      const input = { monthlyKm: km, currentMode: mode, alternativeMode: mode,
        currentOccupancy: FACTORS[mode].occupancy, alternativeOccupancy: FACTORS[mode].occupancy };
      const first = estimateTripImpact(input);
      const second = estimateTripImpact(input);
      assert.deepEqual(first, second);
      assert.equal(first.monthlyKgCo2Avoided, 0);
      assert.equal(first.annualKgCo2Avoided, 0);
      assert.ok(Number.isFinite(first.baselineKg));
      assert.ok(Number.isFinite(first.alternativeKg));
      assert.ok(first.baselineKg >= 0);
    });
  }
}

test("all transport mode pairs return finite emissions for a standard commute", () => {
  for (const currentMode of modes) for (const alternativeMode of modes) {
    const result = estimateTripImpact({ monthlyKm: 120, currentMode, alternativeMode });
    assert.ok(Number.isFinite(result.monthlyKgCo2Avoided));
    assert.ok(result.baselineKg >= 0 && result.alternativeKg >= 0);
  }
});

test("distance rejects non-finite, negative and over-limit values", () => {
  for (const monthlyKm of [-1, 10001, NaN, Infinity, -Infinity, "not-a-number"]) {
    assert.throws(() => estimateTripImpact({ monthlyKm, currentMode: "car", alternativeMode: "bus" }));
  }
});

test("occupancy rejects zero, negative, fractional below one and extreme values", () => {
  for (const occupancy of [0, -1, 0.5, 101, NaN, Infinity, "bad"]) {
    assert.throws(() => estimateTripImpact({ monthlyKm: 10, currentMode: "car", alternativeMode: "bus", currentOccupancy: occupancy }));
  }
});

test("unknown transport modes are rejected", () => {
  assert.throws(() => estimateTripImpact({ monthlyKm: 10, currentMode: "helicopter", alternativeMode: "bus" }));
  assert.throws(() => estimateTripImpact({ monthlyKm: 10, currentMode: "car", alternativeMode: "spaceship" }));
});

test("scenario comparison contains three finite, named cases", () => {
  const rows = compareScenarios({ monthlyKm: 75, currentMode: "car", alternativeMode: "bus", currentOccupancy: 1, alternativeOccupancy: 30 });
  assert.deepEqual(rows.map(row => row.name), ["Current routine", "Improved routine", "Walking / cycling (if suitable)"]);
  assert.equal(rows.length, 3);
  for (const row of rows) assert.ok(Number.isFinite(row.monthlyEmissionsKg) && row.monthlyEmissionsKg >= 0);
});

test("walking has zero direct tailpipe emissions", () => {
  const result = estimateTripImpact({ monthlyKm: 100, currentMode: "car", alternativeMode: "walk" });
  assert.equal(result.alternativeKg, 0);
  assert.ok(result.monthlyKgCo2Avoided > 0);
});

test("same-mode comparison produces zero avoided emissions", () => {
  const result = estimateTripImpact({ monthlyKm: 123, currentMode: "two-wheeler", alternativeMode: "two-wheeler" });
  assert.equal(result.monthlyKgCo2Avoided, 0);
});

test("emission calculation scales linearly with distance", () => {
  const one = estimateTripImpact({ monthlyKm: 10, currentMode: "car", alternativeMode: "bus", currentOccupancy: 1, alternativeOccupancy: 30 });
  const two = estimateTripImpact({ monthlyKm: 20, currentMode: "car", alternativeMode: "bus", currentOccupancy: 1, alternativeOccupancy: 30 });
  assert.equal(two.baselineKg, one.baselineKg * 2);
  assert.equal(two.alternativeKg, one.alternativeKg * 2);
});

test("annual estimate is exactly twelve monthly estimates", () => {
  for (const currentMode of modes) {
    const result = estimateTripImpact({ monthlyKm: 333, currentMode, alternativeMode: "walk" });
    assert.ok(Math.abs(result.annualKgCo2Avoided - result.monthlyKgCo2Avoided * 12) < 1e-10);
  }
});
