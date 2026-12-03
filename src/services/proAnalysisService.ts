import { supabase } from "../lib/supabaseClient";

export type ProGroupedAnalysis = {
  totalTrades: number;
  winCount: number;
  lossCount: number;
  drawCount: number;
  winRate: number;
  [key: string]: unknown;
};

export type ProMethodAnalysis = ProGroupedAnalysis & { method: string; profitByCurrency: Record<string, number> };

export type ProAnalysisReport = {
  summary: {
    averageProfitByCurrency: Record<string, number>;
  };
  directionAnalysis: (ProGroupedAnalysis & { direction: "BUY" | "SELL" })[];
  symbolAnalysis: (ProGroupedAnalysis & { symbol: string })[];
  methodAnalysis: ProMethodAnalysis[];
};

export async function loadProAnalysis(): Promise<ProAnalysisReport> {
  const { data, error } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;
  if (error || !accessToken) throw new Error("ログインが必要です。再度ログインしてください。");

  const apiBaseUrl = import.meta.env.VITE_AI_API_URL?.replace(/\/+$/, "")
    || (import.meta.env.DEV ? "http://localhost:3001" : "");
  if (!apiBaseUrl) throw new Error("分析APIのURLが設定されていません。");

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}/api/pro-analysis`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    throw new Error("分析サーバーに接続できませんでした。");
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) throw new Error("ログイン情報を確認できません。再度ログインしてください。");
    if (response.status === 403) throw new Error("この分析機能はProプランで利用できます。");
    throw new Error("分析データを取得できませんでした。時間をおいて再度お試しください。");
  }
  if (!isProAnalysisReport(body)) throw new Error("分析結果を読み込めませんでした。");
  return body;
}

function isProAnalysisReport(value: unknown): value is ProAnalysisReport {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const report = value as Record<string, unknown>;
  if (typeof report.summary !== "object" || report.summary === null || Array.isArray(report.summary)) return false;
  const summary = report.summary as Record<string, unknown>;
  if (!isCurrencyValues(summary.averageProfitByCurrency)) return false;
  return Array.isArray(report.directionAnalysis) && report.directionAnalysis.every(isDirectionAnalysis)
    && Array.isArray(report.symbolAnalysis) && report.symbolAnalysis.every(isSymbolAnalysis)
    && Array.isArray(report.methodAnalysis) && report.methodAnalysis.every(isMethodAnalysis);
}

function isCurrencyValues(value: unknown): value is Record<string, number> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && Object.entries(value).length <= 20
    && Object.entries(value).every(([currency, amount]) => /^[A-Z]{3,8}$/.test(currency) && typeof amount === "number" && Number.isFinite(amount));
}

function isGroupedAnalysis(value: unknown): value is ProGroupedAnalysis {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return Number.isInteger(row.totalTrades) && Number.isInteger(row.winCount)
    && Number.isInteger(row.lossCount) && Number.isInteger(row.drawCount)
    && typeof row.winRate === "number" && Number.isFinite(row.winRate);
}

function isDirectionAnalysis(value: unknown): value is ProGroupedAnalysis & { direction: "BUY" | "SELL" } {
  return isGroupedAnalysis(value) && (value.direction === "BUY" || value.direction === "SELL");
}

function isSymbolAnalysis(value: unknown): value is ProGroupedAnalysis & { symbol: string } {
  return isGroupedAnalysis(value) && typeof value.symbol === "string" && value.symbol.length <= 32;
}

function isMethodAnalysis(value: unknown): value is ProMethodAnalysis {
  return isGroupedAnalysis(value) && typeof value.method === "string" && value.method.length <= 64
    && isCurrencyValues(value.profitByCurrency);
}
