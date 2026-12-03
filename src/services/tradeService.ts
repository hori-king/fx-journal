import { calculatePips, getInstrumentProfitCurrency, getTradeChartImages, parseMethodsFromText, type Trade } from "../tradeData";
import { supabase } from "../lib/supabaseClient";
import { isChartImageStorageWithinLimit, serializeChartImages } from "../chartImageStorage";
import { handleTradeWriteError } from "./tradeWriteError";
import { logSafeError } from "./safeErrorLog";

const pendingChartImageLoads = new Map<string, Promise<string[]>>();

export async function loadTrades(): Promise<Trade[]> {
  const [tradesResult, imageIdsResult] = await Promise.all([
    supabase
      .from("trades")
      .select("id, user_id, symbol, direction, entry, exit, lot, leverage, profit_currency, conversion_rate, timeframe, reason, take_profit, stop_loss, entry_time, exit_time, profit, pips, rr, date, holding_time, result")
      .order("entry_time", { ascending: false }),
    supabase
      .from("trades")
      .select("id")
      .not("chart_image", "is", null)
      .neq("chart_image", ""),
  ]);
  const { data, error } = tradesResult;
  const { data: imageRows, error: imageIdsError } = imageIdsResult;

  if (error || imageIdsError) {
    const loadError = error ?? imageIdsError;
    logSafeError("取引データの取得に失敗しました", loadError);
    throw loadError;
  }
  const tradesWithImages = new Set(imageRows.map((row) => row.id));

  return data.map(
    (trade): Trade => {
      return ({
      id: trade.id,
      userId: trade.user_id,
      symbol: trade.symbol,
      direction: trade.direction as Trade["direction"],
      entry: trade.entry,
      exit: trade.exit,
      lot: trade.lot,
      leverage: trade.leverage ?? null,
      profitCurrency: trade.profit_currency ?? getInstrumentProfitCurrency(trade.symbol),
      conversionRate: trade.conversion_rate ?? null,
      timeframe: trade.timeframe as Trade["timeframe"],
      reason: trade.reason,
      methods: parseMethodsFromText(trade.reason ?? ""),
      takeProfit: trade.take_profit,
      stopLoss: trade.stop_loss,
      chartImage: "",
      chartImages: [],
      hasChartImages: tradesWithImages.has(trade.id),
      entryTime: trade.entry_time,
      exitTime: trade.exit_time,
      profit: trade.profit,
      pips: calculatePips(trade.symbol, trade.entry, trade.exit),
      rr: trade.rr,
      date: trade.date,
      holdingTime: trade.holding_time,
      result: trade.result as Trade["result"],
      });
    },
  );
}

export async function loadTradeChartImages(tradeId: string): Promise<string[]> {
  const pendingLoad = pendingChartImageLoads.get(tradeId);
  if (pendingLoad) return pendingLoad;
  const imagesByTrade = await loadTradeChartImagesForTrades([tradeId]);
  return imagesByTrade[tradeId] ?? [];
}

export async function loadTradeChartImagesForTrades(tradeIds: string[]): Promise<Record<string, string[]>> {
  const uniqueTradeIds = [...new Set(tradeIds)];
  if (uniqueTradeIds.length === 0) return {};

  const batchRequest = Promise.resolve().then(async () => {
    const { data, error } = await supabase
      .from("trades")
      .select("id, chart_image")
      .in("id", uniqueTradeIds);
    if (error) throw error;
    return Object.fromEntries(data.map((row) => [row.id, deserializeChartImages(row.chart_image)]));
  });
  const pendingById = new Map(uniqueTradeIds.map((tradeId) => [tradeId, batchRequest.then((images) => images[tradeId] ?? [])]));
  for (const [tradeId, request] of pendingById) {
    pendingChartImageLoads.set(tradeId, request);
    void request.catch(() => undefined);
  }

  try {
    return await batchRequest;
  } catch (error) {
    logSafeError("取引チャート画像の取得に失敗しました", error);
    throw error;
  } finally {
    for (const [tradeId, request] of pendingById) {
      if (pendingChartImageLoads.get(tradeId) === request) pendingChartImageLoads.delete(tradeId);
    }
  }
}

export async function insertTrade(trade: Trade): Promise<boolean> {
  const chartImage = serializeChartImages(getTradeChartImages(trade));
  if (!isChartImageStorageWithinLimit(getTradeChartImages(trade))) {
    throw new Error("チャート画像の合計データ量が上限（22 MiB）を超えています。画像の枚数を減らすか、画質を下げてください。");
  }

  const { error } = await supabase.from("trades").insert({
    id: trade.id,
    user_id: trade.userId,
    symbol: trade.symbol,
    direction: trade.direction,
    entry: trade.entry,
    exit: trade.exit,
    lot: trade.lot,
    leverage: trade.leverage,
    profit_currency: trade.profitCurrency,
    conversion_rate: trade.conversionRate,
    timeframe: trade.timeframe,
    reason: trade.reason,
    take_profit: trade.takeProfit,
    stop_loss: trade.stopLoss,
    chart_image: chartImage,
    entry_time: trade.entryTime,
    exit_time: trade.exitTime,
    profit: trade.profit,
    pips: trade.pips,
    rr: trade.rr,
    date: trade.date,
    holding_time: trade.holdingTime,
    result: trade.result,
  });

  if (error) {
    return handleTradeWriteError("insert", error);
  }

  return true;
}

export async function updateTrade(trade: Trade): Promise<boolean> {
  const images = getTradeChartImages(trade);
  const chartImage = serializeChartImages(images);
  if (!isChartImageStorageWithinLimit(images)) {
    throw new Error("チャート画像の合計データ量が上限（22 MiB）を超えています。画像の枚数を減らすか、画質を下げてください。");
  }

  const { data, error } = await supabase
    .from("trades")
    .update({
      symbol: trade.symbol,
      direction: trade.direction,
      entry: trade.entry,
      exit: trade.exit,
      lot: trade.lot,
      leverage: trade.leverage,
      profit_currency: trade.profitCurrency,
      conversion_rate: trade.conversionRate,
      timeframe: trade.timeframe,
      reason: trade.reason,
      take_profit: trade.takeProfit,
      stop_loss: trade.stopLoss,
      chart_image: chartImage,
      entry_time: trade.entryTime,
      exit_time: trade.exitTime,
      profit: trade.profit,
      pips: trade.pips,
      rr: trade.rr,
      date: trade.date,
      holding_time: trade.holdingTime,
      result: trade.result,
    })
    .eq("id", trade.id)
    .select("id")
    .maybeSingle();

  if (error) {
    return handleTradeWriteError("update", error);
  }

  return data !== null;
}

function deserializeChartImages(value: unknown): string[] {
  if (typeof value !== "string" || value.length === 0) return [];
  if (value.trimStart().startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed) && parsed.every((image) => typeof image === "string")) return parsed;
    } catch {
      // 古い単一画像データはそのまま扱う。
    }
  }
  return [value];
}

export async function deleteTrade(id: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("trades")
    .delete()
    .eq("id", id)
    .select("id")
    .maybeSingle();

  if (error) {
    logSafeError("取引データの削除に失敗しました", error);
    return false;
  }

  return data !== null;
}
