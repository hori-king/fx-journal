import assert from "node:assert/strict";
import test from "node:test";
import { loadProAnalysisForPlan } from "../src/proAnalysis.js";
import { getSafeErrorDiagnostics, logSafeError } from "../../src/services/safeErrorLog.ts";
import { isProAnalysisStateCurrent, ProAnalysisRequestTracker } from "../../src/services/proAnalysisState.ts";

test("free plan is denied before trade data is loaded", async () => {
  let tradeLoadCalled = false;
  const result = await loadProAnalysisForPlan("free", async () => {
    tradeLoadCalled = true;
    return [];
  });

  assert.deepEqual(result, { allowed: false });
  assert.equal(tradeLoadCalled, false);
});

test("pro plan receives analysis computed from server-loaded trades", async () => {
  const result = await loadProAnalysisForPlan("pro", async () => [
    { symbol: "USDJPY", direction: "BUY", profit: 100, profitCurrency: "JPY", result: "WIN", rr: 2, methods: ["水平線"] },
    { symbol: "EURUSD", direction: "SELL", profit: -2, profitCurrency: "USD", result: "LOSS", rr: 1, methods: ["逆張り"] },
  ]);

  assert.equal(result.allowed, true);
  if (!result.allowed) assert.fail("Pro report should be returned");
  assert.equal(result.analysis.directionAnalysis[0]?.totalTrades, 1);
  assert.equal(result.analysis.symbolAnalysis.length, 2);
  assert.deepEqual(result.analysis.methodAnalysis.map((entry) => entry.method).sort(), ["水平線", "逆張り"].sort());
});

test("pro analysis supports an account with no trades", async () => {
  const result = await loadProAnalysisForPlan("pro", async () => []);

  assert.equal(result.allowed, true);
  if (!result.allowed) assert.fail("Pro report should be returned");
  assert.equal(result.analysis.summary.totalTrades, 0);
  assert.deepEqual(result.analysis.summary.averageProfitByCurrency, {});
  assert.deepEqual(result.analysis.directionAnalysis.map((row) => row.totalTrades), [0, 0]);
  assert.deepEqual(result.analysis.symbolAnalysis, []);
  assert.deepEqual(result.analysis.methodAnalysis, []);
});

test("safe diagnostics retain only bounded code and numeric HTTP status", () => {
  const sensitive = "data:image/png;base64,PRIVATE chart; user 0a2c1807-1234-4234-9234-123456789012";
  const diagnostics = getSafeErrorDiagnostics({
    code: "23514",
    status: 403,
    message: sensitive,
    details: sensitive,
    hint: sensitive,
  });

  assert.deepEqual(diagnostics, { code: "23514", status: 403 });
  assert.equal(JSON.stringify(diagnostics).includes(sensitive), false);
});

test("unsafe error codes and malformed status are omitted", () => {
  assert.deepEqual(getSafeErrorDiagnostics({ code: "secret value", status: "403", message: "private" }), {});
});

test("safe error logger never writes Supabase message, details, hint, or UUID", () => {
  const logEntries: unknown[][] = [];
  const originalConsoleError = console.error;
  const privateText = "private row data 0a2c1807-1234-4234-9234-123456789012";
  console.error = (...args: unknown[]) => logEntries.push(args);
  try {
    logSafeError("取引読み込み失敗", {
      code: "42501",
      statusCode: 403,
      message: privateText,
      details: privateText,
      hint: privateText,
    });
  } finally {
    console.error = originalConsoleError;
  }

  assert.deepEqual(logEntries, [["取引読み込み失敗", { code: "42501", status: 403 }]]);
  assert.equal(JSON.stringify(logEntries).includes(privateText), false);
});

test("Pro analysis state is hidden after plan, user, page, or trade snapshot changes", () => {
  const trades = [{ id: "trade-1" }];
  const state = { userId: "user-a", page: "analysis" as const, trades, report: { secret: "Pro data" } };

  assert.equal(isProAnalysisStateCurrent(state, { isPro: true, userId: "user-a", page: "analysis", trades }), true);
  assert.equal(isProAnalysisStateCurrent(state, { isPro: false, userId: "user-a", page: "analysis", trades }), false);
  assert.equal(isProAnalysisStateCurrent(state, { isPro: true, userId: "user-b", page: "analysis", trades }), false);
  assert.equal(isProAnalysisStateCurrent(state, { isPro: true, userId: "user-a", page: "overview", trades }), false);
  assert.equal(isProAnalysisStateCurrent(state, { isPro: true, userId: "user-a", page: "analysis", trades: [] }), false);
  assert.equal(isProAnalysisStateCurrent(null, { isPro: true, userId: "user-a", page: "analysis", trades }), false);
});

test("a stale Pro analysis request cannot restore results after a newer request or invalidation", () => {
  const tracker = new ProAnalysisRequestTracker();
  const oldRequest = tracker.begin();
  const newRequest = tracker.begin();

  assert.equal(tracker.isCurrent(oldRequest), false);
  assert.equal(tracker.isCurrent(newRequest), true);

  tracker.invalidate();
  assert.equal(tracker.isCurrent(newRequest), false);
});
