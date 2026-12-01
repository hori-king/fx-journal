type Direction = "BUY" | "SELL";
type TradeResult = "WIN" | "LOSS" | "DRAW";

export type FullAnalysisTrade = {
  symbol: string;
  direction: Direction;
  methods?: string[];
  profit: number;
  profitCurrency: string;
  result: TradeResult;
  rr: number;
  [key: string]: unknown;
};

type AnalysisCounts = {
  totalTrades: number;
  winCount: number;
  lossCount: number;
  drawCount: number;
  winRate: number;
};

function fractionDigits(currency: string): number {
  try {
    return new Intl.NumberFormat("ja-JP", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

function roundForCurrency(amount: number, currency: string): number {
  return Number(amount.toFixed(fractionDigits(currency)));
}

function countResults(trades: readonly FullAnalysisTrade[]): AnalysisCounts {
  const totalTrades = trades.length;
  const winCount = trades.filter((trade) => trade.result === "WIN").length;
  const lossCount = trades.filter((trade) => trade.result === "LOSS").length;
  const drawCount = trades.filter((trade) => trade.result === "DRAW").length;
  return {
    totalTrades,
    winCount,
    lossCount,
    drawCount,
    winRate: totalTrades === 0 ? 0 : Number(((winCount / totalTrades) * 100).toFixed(1)),
  };
}

function groupWinRates<T extends string>(
  trades: readonly FullAnalysisTrade[],
  keys: (trade: FullAnalysisTrade) => readonly T[],
  label: (key: T) => string,
) {
  const groups = new Map<T, FullAnalysisTrade[]>();
  for (const trade of trades) {
    for (const key of new Set(keys(trade))) {
      const group = groups.get(key) ?? [];
      group.push(trade);
      groups.set(key, group);
    }
  }

  return [...groups.entries()].map(([key, group]) => ({
    [label(key)]: key,
    ...countResults(group),
  }));
}

function formatCurrency(amount: number, currency: string): string {
  const rounded = roundForCurrency(amount, currency);
  try {
    return new Intl.NumberFormat("ja-JP", { style: "currency", currency }).format(rounded);
  } catch {
    return `${currency} ${new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 2 }).format(rounded)}`;
  }
}

export function createCanonicalFullAnalysisDataset(trades: readonly FullAnalysisTrade[]) {
  const counts = countResults(trades);
  const totals = new Map<string, { amount: number; count: number }>();
  for (const trade of trades) {
    const current = totals.get(trade.profitCurrency) ?? { amount: 0, count: 0 };
    current.amount += trade.profit;
    current.count += 1;
    totals.set(trade.profitCurrency, current);
  }

  const profitByCurrency = Object.fromEntries(
    [...totals.entries()].map(([currency, value]) => [currency, roundForCurrency(value.amount, currency)]),
  );
  const averageProfitByCurrency = Object.fromEntries(
    [...totals.entries()].map(([currency, value]) => [currency, roundForCurrency(value.amount / value.count, currency)]),
  );
  const currencyTotals = Object.values(profitByCurrency);
  const currencyAverages = Object.values(averageProfitByCurrency);

  return {
    summary: {
      ...counts,
      totalProfit: currencyTotals.length === 0 ? 0 : currencyTotals.length === 1 ? currencyTotals[0] : null,
      avgProfit: currencyAverages.length === 0 ? 0 : currencyAverages.length === 1 ? currencyAverages[0] : null,
      profitByCurrency,
      averageProfitByCurrency,
    },
    directionAnalysis: (["BUY", "SELL"] as const).map((direction) => ({
      direction,
      ...countResults(trades.filter((trade) => trade.direction === direction)),
    })),
    symbolAnalysis: groupWinRates(trades, (trade) => [trade.symbol], () => "symbol"),
    methodAnalysis: groupWinRates(trades, (trade) => trade.methods ?? [], () => "method"),
    trades: trades.map((trade) => ({
      ...trade,
      profit: roundForCurrency(trade.profit, trade.profitCurrency),
      rr: trade.rr.toFixed(2),
    })),
  };
}

export function formatFullAnalysisFacts(dataset: ReturnType<typeof createCanonicalFullAnalysisDataset>): string {
  const { summary } = dataset;
  const profitText = Object.entries(summary.profitByCurrency)
    .map(([currency, amount]) => formatCurrency(amount, currency))
    .join(" / ");
  const facts = `全${summary.totalTrades}件：勝ち${summary.winCount}件・負け${summary.lossCount}件・引き分け${summary.drawCount}件、勝率${summary.winRate.toFixed(1)}%。損益：${profitText || "—"}。`;
  return summary.totalTrades > 0 && summary.totalTrades < 30
    ? `${facts} 取引数が30件未満のため、傾向は参考値です。`
    : facts;
}

export function formatFullAnalysisResponse<T extends { summary: string }>(
  result: T,
  dataset: ReturnType<typeof createCanonicalFullAnalysisDataset>,
): T {
  return { ...result, summary: formatFullAnalysisFacts(dataset) };
}
