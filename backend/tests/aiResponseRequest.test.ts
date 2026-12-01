import assert from "node:assert/strict";
import test from "node:test";
import {
  createAnalysisResponseRequest,
  DEFAULT_ANALYSIS_MODEL,
  resolveAnalysisModel,
} from "../src/aiResponseRequest.js";

test("analysis model defaults to gpt-6.2-sol", () => {
  assert.equal(resolveAnalysisModel(undefined), "gpt-6.2-sol");
  assert.equal(DEFAULT_ANALYSIS_MODEL, "gpt-6.2-sol");
});

test("analysis model can be overridden with OPENAI_MODEL and trims whitespace", () => {
  assert.equal(resolveAnalysisModel("  gpt-test-model  "), "gpt-test-model");
  assert.equal(resolveAnalysisModel("   "), "gpt-6.2-sol");
});

test("every Responses API analysis request disables stored response state", () => {
  const request = createAnalysisResponseRequest("gpt-test", [{ role: "user", content: "analysis" }]);

  assert.equal(request.model, "gpt-test");
  assert.deepEqual(request.input, [{ role: "user", content: "analysis" }]);
  assert.equal(request.store, false);
});
