import assert from "node:assert/strict";
import test from "node:test";
import { nextOccurrence, ruleConfig } from "../src/policies/automation.policy.js";

test("monthly recurrence clamps short months and returns to the original date", () => {
  const schedule = { frequency: "MONTHLY" as const, startAt: "2026-01-31T06:00:00.000Z" };
  const february = nextOccurrence(schedule, new Date(schedule.startAt));
  assert.equal(february.toISOString(), "2026-02-28T06:00:00.000Z");
  assert.equal(nextOccurrence(schedule, february).toISOString(), "2026-03-31T06:00:00.000Z");
});

test("custom recurrence aligns with its start and bounds the interval", () => {
  const schedule = { frequency: "CUSTOM" as const, startAt: "2026-01-01T09:00:00.000Z", everyMinutes: 10 };
  assert.equal(nextOccurrence(schedule, new Date("2026-01-01T09:12:00Z")).toISOString(), "2026-01-01T09:20:00.000Z");
  assert.equal(ruleConfig.safeParse({ trigger: "RECURRING", schedule: { ...schedule, everyMinutes: 1 }, action: { title: "Example" } }).success, false);
  assert.equal(ruleConfig.safeParse({ trigger: "TASK_UPDATED", action: {} }).success, false);
});
