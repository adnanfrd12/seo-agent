import test from "node:test";
import assert from "node:assert/strict";
import { METRIC_GROUPS, METRICS, metricLabel } from "../src/lib/ort/dictionary";

test("the metric dictionary has the 70 defined terms, each with a unique key and a definition", () => {
  const all = METRIC_GROUPS.flatMap((g) => g.items);
  assert.equal(all.length, 70);
  assert.equal(new Set(all.map((m) => m.key)).size, all.length);
  for (const m of all) { assert.ok(m.label.length > 0, m.key); assert.ok(m.definition.length > 10, m.key); }
});

test("the list columns carry the owner's names, never the short formula names", () => {
  assert.equal(metricLabel("pos"), "Current ranking");
  assert.equal(metricLabel("oldpos"), "Previous ranking");
  assert.equal(metricLabel("chg"), "Change in ranking");
  assert.equal(metricLabel("best"), "Best ranking");
  assert.equal(metricLabel("startpos"), "When tracking started");
  for (const bad of ["Old", "New", "Start", "Best", "Change", "Volume", "CPC"]) assert.ok(!Object.values(METRICS).some((m) => m.label === bad), bad);
  assert.throws(() => metricLabel("nope"));
});
