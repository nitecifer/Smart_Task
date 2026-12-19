import assert from "node:assert/strict";
import test from "node:test";
import { draftTask, localDraft } from "../src/services/assistant-draft.js";
import { assessTask } from "../src/services/assistant-insights.js";

test("natural language extracts an explicit UTC deadline and distinct subtasks", () => {
  assert.deepEqual(localDraft("Create a task to prepare the launch plan by tomorrow. Subtasks: Review milestones; Draft timeline; Review milestones", new Date("2026-12-17T18:00:00Z")), {
    title: "Prepare the launch plan", dueDate: "2026-12-18", priority: "HIGH", description: "", subtasks: ["Review milestones", "Draft timeline"],
  });
  const draft = localDraft("Prepare the launch plan");
  assert.equal(draft.dueDate, null);
  assert.equal(draft.subtasks.length, 3);
});

test("deadline risk reflects unfinished dependencies and missing dates", () => {
  const today = new Date("2026-12-17");
  const task = { priority: "LOW" as const, status: "IN_PROGRESS", blocked: true };
  assert.equal(assessTask({ ...task, dueDate: new Date("2026-12-18") }, today).risk, "HIGH");
  assert.equal(assessTask({ ...task, dueDate: new Date("2026-12-18") }, today).priority, "HIGH");
  assert.equal(assessTask({ ...task, dueDate: null }, today).risk, "UNKNOWN");
});

test("optional provider validates the draft and uses only the opted-in text", async () => {
  const key = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-credential";
  let calls = 0;
  const fakeFetch: typeof fetch = async (url, init) => {
    calls++;
    assert.equal(url, "https://api.openai.com/v1/responses");
    const data = JSON.parse(String(init?.body));
    assert.equal(data.input, "Draft release notes");
    assert.equal(data.store, false);
    return Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ title: "Prepare the release notes", description: "", dueDate: null, priority: "MEDIUM", subtasks: ["Review changes"] }) }] }] });
  };
  try {
    assert.equal((await draftTask("Draft release notes", true, fakeFetch)).source, "model");
    assert.equal((await draftTask("Draft release notes", false, fakeFetch)).source, "local");
    assert.equal((await draftTask("Draft release notes password: example", true, fakeFetch)).source, "local");
    assert.equal(calls, 1);
    assert.equal((await draftTask("Draft release notes", true, async () => Response.json({ status: "incomplete" }))).fallback, true);
  } finally {
    if (key === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = key;
  }
});
