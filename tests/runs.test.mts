import { test } from "node:test";
import assert from "node:assert/strict";
import { ageText, runState } from "../src/lib/runs/state";

const now = Date.parse("2026-12-16T12:00:00Z");
const base = { total: 742, done: 691, now, startedAt: now - 30 * 60_000, lastProgressAt: now - 20_000 };

test("running: a recent result", () => {
  const s = runState(base);
  assert.equal(s.key, "running");
  assert.match(s.label, /Running · 691 of 742 answers done · last result 20 seconds ago/);
});
test("starting: nothing final yet", () => assert.equal(runState({ ...base, done: 0, lastProgressAt: null, startedAt: now - 60_000 }).key, "starting"));
test("finishing: no waiting row and not quiet", () => assert.equal(runState({ ...base, done: 742 }).key, "finishing"));
test("not moving: quiet for 2 days", () => {
  const s = runState({ ...base, startedAt: now - 2 * 86_400_000, lastProgressAt: now - 2 * 86_400_000 });
  assert.equal(s.key, "stuck");
  assert.equal(s.tone, "warn");
  assert.match(s.label, /Not moving · 691 of 742 answers done · last result 2 days ago/);
});
test("a quiet run whose waits are explained is waiting for a provider, not stuck", () => {
  assert.equal(runState({ ...base, lastProgressAt: now - 40 * 60_000, explainedWaiting: true }).key, "provider");
});
test("a quiet run that finished all rows but did not close is not calm", () => {
  assert.equal(runState({ ...base, done: 742, lastProgressAt: now - 40 * 60_000, startedAt: now - 3_600_000 }).key, "stuck");
});
test("ending beats everything, stopped clock beats running", () => {
  assert.equal(runState({ ...base, ending: "person", paidOut: 12, backgroundStopped: true }).key, "ending");
  assert.match(runState({ ...base, ending: "person", paidOut: 12 }).label, /Stopping · waiting for 12 answers already paid for/);
  assert.equal(runState({ ...base, backgroundStopped: true }).key, "stopped");
});
test("a retried run counts quiet time from the retry", () => {
  const s = runState({ ...base, lastProgressAt: now - 3 * 3_600_000, startedAt: now - 5 * 3_600_000, retriedAt: now - 60_000 });
  assert.equal(s.key, "running");
});
test("plain ages", () => {
  assert.equal(ageText(1000), "1 second");
  assert.equal(ageText(90_000), "1 minute");
  assert.equal(ageText(7_200_000), "2 hours");
});
