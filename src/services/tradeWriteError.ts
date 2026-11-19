type TradeWriteOperation = "insert" | "update";

const chartImageConstraintName = "trades_chart_image_payload_limit_check";

export function handleTradeWriteError(operation: TradeWriteOperation, error: unknown): false {
  const code = getSafeErrorCode(error);
  console.error("取引データの保存に失敗しました:", {
    operation,
    ...(code ? { code } : {}),
  });

  if (isChartImageLimitViolation(error)) {
    throw new Error("チャート画像の合計データ量が上限（22 MiB）を超えています。画像の枚数を減らすか、画質を下げてください。");
  }

  return false;
}

function getSafeErrorCode(error: unknown): string | null {
  if (!isRecord(error) || typeof error.code !== "string") return null;
  return /^[A-Z0-9]{2,12}$/i.test(error.code) ? error.code : null;
}

function isChartImageLimitViolation(error: unknown): boolean {
  if (!isRecord(error) || error.code !== "23514") return false;
  return [error.message, error.details]
    .some((value) => typeof value === "string" && value.includes(chartImageConstraintName));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
