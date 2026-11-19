import assert from "node:assert/strict";
import test from "node:test";
import { handleTradeWriteError } from "../../src/services/tradeWriteError.ts";

function captureSafeWriteLog(operation: "insert" | "update", error: unknown): unknown[][] {
  const entries: unknown[][] = [];
  const originalConsoleError = console.error;
  console.error = (...args: unknown[]) => entries.push(args);
  try {
    handleTradeWriteError(operation, error);
  } finally {
    console.error = originalConsoleError;
  }
  return entries;
}

test("insert and update failures log only operation and safe code, never error text or chart data", () => {
  const imageData = "data:image/png;base64,PRIVATE_CHART_IMAGE_CONTENT";
  const error = {
    code: "23503",
    message: `database message includes ${imageData}`,
    details: `failing row contains ${imageData}`,
    hint: `hint includes ${imageData}`,
  };

  for (const operation of ["insert", "update"] as const) {
    const entries = captureSafeWriteLog(operation, error);
    const serializedLog = JSON.stringify(entries);

    assert.equal(serializedLog.includes(imageData), false);
    assert.equal(serializedLog.includes("database message"), false);
    assert.equal(serializedLog.includes("failing row"), false);
    assert.equal(serializedLog.includes("hint includes"), false);
    assert.deepEqual(entries[0]?.[1], { operation, code: "23503" });
  }
});

test("insert and update constraint failures retain the user message without logging database details", () => {
  const imageData = "data:image/png;base64,PRIVATE_CHART_IMAGE_CONTENT";
  const error = {
    code: "23514",
    message: `constraint trades_chart_image_payload_limit_check rejected ${imageData}`,
    details: `failing row contains ${imageData}`,
    hint: `hint includes ${imageData}`,
  };
  for (const operation of ["insert", "update"] as const) {
    const entries: unknown[][] = [];
    const originalConsoleError = console.error;
    console.error = (...args: unknown[]) => entries.push(args);
    try {
      assert.throws(
        () => handleTradeWriteError(operation, error),
        /チャート画像の合計データ量が上限（22 MiB）を超えています。画像の枚数を減らすか、画質を下げてください。/,
      );
    } finally {
      console.error = originalConsoleError;
    }

    assert.equal(JSON.stringify(entries).includes(imageData), false);
    assert.deepEqual(entries[0]?.[1], { operation, code: "23514" });
  }
});
