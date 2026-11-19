import assert from "node:assert/strict";
import test from "node:test";
import { createAnalysisResponseRequest } from "../src/aiResponseRequest.js";

test("every Responses API analysis request disables stored response state", () => {
  const request = createAnalysisResponseRequest("gpt-test", [{ role: "user", content: "analysis" }]);

  assert.equal(request.model, "gpt-test");
  assert.deepEqual(request.input, [{ role: "user", content: "analysis" }]);
  assert.equal(request.store, false);
});
