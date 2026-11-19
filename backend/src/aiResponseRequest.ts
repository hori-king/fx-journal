// store:false prevents retaining Responses API application state; it does not disable separate abuse-monitoring retention.
export function createAnalysisResponseRequest<TInput>(model: string, input: TInput) {
  return { model, input, store: false as const };
}
