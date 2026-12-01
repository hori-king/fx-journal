// store:false prevents retaining Responses API application state; it does not disable separate abuse-monitoring retention.
export const DEFAULT_ANALYSIS_MODEL = "gpt-6.2-sol";

export function resolveAnalysisModel(configuredModel: string | undefined): string {
  return configuredModel?.trim() || DEFAULT_ANALYSIS_MODEL;
}

export function createAnalysisResponseRequest<TInput>(model: string, input: TInput) {
  return { model, input, store: false as const };
}
