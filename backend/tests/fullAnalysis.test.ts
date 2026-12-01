import assert from "node:assert/strict";
import test from "node:test";
import {
  createCanonicalFullAnalysisDataset,
  formatFullAnalysisFacts,
  formatFullAnalysisResponse,
  type FullAnalysisTrade,
} from "../src/fullAnalysis.js";

const trades: FullAnalysisTrade[] = [
  { symbol: "USDJPY", direction: "BUY", methods: ["水平線"], profit: 1000.1, profitCurrency: "JPY", result: "WIN", rr: 2.345 },
  { symbol: "USDJPY", direction: "SELL", methods: ["水平線"], profit: -0.1, profitCurrency: "JPY", result: "LOSS", rr: 1.999 },
  { symbol: "EURUSD", direction: "BUY", methods: [], profit: 0.1 + 0.2, profitCurrency: "USD", result: "DRAW", rr: 0.5 },
];

test("canonical full analysis recomputes rates and rounds RR and currency totals", () => {
  const dataset = createCanonicalFullAnalysisDataset(trades);

  assert.deepEqual(dataset.summary, {
    totalTrades: 3,
    winCount: 1,
    lossCount: 1,
    drawCount: 1,
    winRate: 33.3,
    totalProfit: null,
    avgProfit: null,
    profitByCurrency: { JPY: 1000, USD: 0.3 },
    averageProfitByCurrency: { JPY: 500, USD: 0.3 },
  });
  assert.equal(dataset.trades[0].rr, "2.35");
  assert.equal(dataset.trades[1].rr, "2.00");
  assert.equal(dataset.directionAnalysis[0]?.winRate, 50);
  assert.equal(dataset.symbolAnalysis[0]?.totalTrades, 2);
  assert.equal(dataset.methodAnalysis[0]?.method, "水平線");
  assert.equal(dataset.methodAnalysis.length, 1);
});

test("factual summary uses currency formatting and cautions on small samples", () => {
  const dataset = createCanonicalFullAnalysisDataset(trades);
  const summary = formatFullAnalysisFacts(dataset);

  assert.match(summary, /勝率33\.3%/);
  assert.match(summary, /￥1,000/);
  assert.match(summary, /\$0\.30/);
  assert.match(summary, /30件未満/);
  assert.doesNotMatch(summary, /0\.30000000000000004/);
});

test("zero trades produce a valid zeroed summary without NaN or a sample warning", () => {
  const dataset = createCanonicalFullAnalysisDataset([]);

  assert.deepEqual(dataset.summary, {
    totalTrades: 0,
    winCount: 0,
    lossCount: 0,
    drawCount: 0,
    winRate: 0,
    totalProfit: 0,
    avgProfit: 0,
    profitByCurrency: {},
    averageProfitByCurrency: {},
  });
  assert.equal(dataset.directionAnalysis.length, 2);
  assert.deepEqual(dataset.symbolAnalysis, []);
  assert.deepEqual(dataset.methodAnalysis, []);
  const summary = formatFullAnalysisFacts(dataset);
  assert.match(summary, /全0件/);
  assert.match(summary, /勝率0\.0%/);
  assert.doesNotMatch(summary, /NaN|30件未満/);
});

test("response formatting changes only the summary field", () => {
  const dataset = createCanonicalFullAnalysisDataset(trades);
  const original = { summary: "model summary", strengths: ["観察"], weaknesses: ["考察"], improvements: ["提案"] };
  const formatted = formatFullAnalysisResponse(original, dataset);

  assert.equal(formatted.summary, formatFullAnalysisFacts(dataset));
  assert.deepEqual(formatted.strengths, original.strengths);
  assert.deepEqual(formatted.weaknesses, original.weaknesses);
  assert.deepEqual(formatted.improvements, original.improvements);
  assert.deepEqual(Object.keys(formatted), Object.keys(original));
});
