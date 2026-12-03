export type SafeErrorDiagnostics = {
  code?: string;
  status?: number;
};

export function getSafeErrorDiagnostics(error: unknown): SafeErrorDiagnostics {
  if (typeof error !== "object" || error === null) return {};
  const record = error as Record<string, unknown>;
  const diagnostics: SafeErrorDiagnostics = {};

  if (typeof record.code === "string" && /^[A-Za-z0-9_.-]{1,32}$/.test(record.code)) {
    diagnostics.code = record.code;
  }
  if (typeof record.status === "number" && Number.isInteger(record.status) && record.status >= 100 && record.status <= 599) {
    diagnostics.status = record.status;
  } else if (typeof record.statusCode === "number" && Number.isInteger(record.statusCode) && record.statusCode >= 100 && record.statusCode <= 599) {
    diagnostics.status = record.statusCode;
  }
  return diagnostics;
}

export function logSafeError(context: string, error: unknown): void {
  console.error(context, getSafeErrorDiagnostics(error));
}
