import assert from "node:assert/strict";
import test from "node:test";
import { isChartImageStorageWithinLimit, MAX_CHART_IMAGE_STORAGE_BYTES, serializeChartImages } from "../../src/chartImageStorage.ts";

test("serializes one image in legacy format and multiple images as a JSON array", () => {
  assert.equal(serializeChartImages(["image-one"]), "image-one");
  assert.equal(serializeChartImages(["image-one", "image-two"]), '["image-one","image-two"]');
});

test("accepts chart payloads up to the persisted byte limit and rejects larger payloads", () => {
  assert.equal(isChartImageStorageWithinLimit(["x".repeat(MAX_CHART_IMAGE_STORAGE_BYTES)]), true);
  assert.equal(isChartImageStorageWithinLimit(["x".repeat(MAX_CHART_IMAGE_STORAGE_BYTES + 1)]), false);
});
