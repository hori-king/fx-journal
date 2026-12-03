import { createCanonicalFullAnalysisDataset, type FullAnalysisTrade } from "./fullAnalysis.js";

export type ProAnalysisTrade = FullAnalysisTrade & { methods: string[] };

export type ProAnalysisResult = {
  summary: ReturnType<typeof createCanonicalFullAnalysisDataset>["summary"];
  directionAnalysis: ReturnType<typeof createCanonicalFullAnalysisDataset>["directionAnalysis"];
  symbolAnalysis: ReturnType<typeof createCanonicalFullAnalysisDataset>["symbolAnalysis"];
  methodAnalysis: {
    method: string;
    totalTrades: number;
    winCount: number;
    lossCount: number;
    drawCount: number;
    winRate: number;
    profitByCurrency: Record<string, number>;
  }[];
};

export type ProAnalysisLoadResult =
  | { allowed: false }
  | { allowed: true; analysis: ProAnalysisResult };

export async function loadProAnalysisForPlan(
  plan: unknown,
  loadOwnedTrades: () => Promise<ProAnalysisTrade[]>,
): Promise<ProAnalysisLoadResult> {
  if (plan !== "pro") return { allowed: false };

  const trades = await loadOwnedTrades();
  const dataset = createCanonicalFullAnalysisDataset(trades);
  const tradesByMethod = new Map<string, ProAnalysisTrade[]>();
  for (const trade of trades) {
    const methods = [...new Set(trade.methods.map((method) => method.trim()).filter(Boolean))];
    for (const method of methods.length ? methods : ["手法未設定"]) {
      const group = tradesByMethod.get(method) ?? [];
      group.push(trade);
      tradesByMethod.set(method, group);
    }
  }
  const methodAnalysis = [...tradesByMethod.entries()].map(([method, methodTrades]) => {
    const summary = createCanonicalFullAnalysisDataset(methodTrades).summary;
    return {
      method,
      totalTrades: summary.totalTrades,
      winCount: summary.winCount,
      lossCount: summary.lossCount,
      drawCount: summary.drawCount,
      winRate: summary.winRate,
      profitByCurrency: summary.profitByCurrency,
    };
  }).sort((left, right) => right.totalTrades - left.totalTrades || left.method.localeCompare(right.method, "ja"));
  return {
    allowed: true,
    analysis: {
      summary: dataset.summary,
      directionAnalysis: dataset.directionAnalysis,
      symbolAnalysis: dataset.symbolAnalysis,
      methodAnalysis,
    },
  };
}

export function parseMethodsFromReason(reason: string): string[] {
  return [...new Set(reason.split(/[＋+、,，・;；|｜/／\n\r]+/).map((method) => method.trim()).filter(Boolean))];
}
