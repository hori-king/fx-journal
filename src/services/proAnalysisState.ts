export type ProAnalysisPage = "overview" | "analysis" | "trades" | "community" | "notifications" | "plan";

export type ProAnalysisStateIdentity<Trade> = {
  userId: string;
  page: ProAnalysisPage;
  trades: Trade[];
};

export type ProAnalysisState<Trade, Report> = ProAnalysisStateIdentity<Trade> & {
  report?: Report;
  error?: string;
};

export function isProAnalysisStateCurrent<Trade, Report>(
  state: ProAnalysisState<Trade, Report> | null,
  current: Omit<ProAnalysisStateIdentity<Trade>, "userId"> & { isPro: boolean; userId: string | null },
): state is ProAnalysisState<Trade, Report> {
  return current.isPro
    && current.userId !== null
    && state !== null
    && state.userId === current.userId
    && state.page === current.page
    && state.trades === current.trades;
}

export class ProAnalysisRequestTracker {
  private generation = 0;

  begin(): number {
    this.generation += 1;
    return this.generation;
  }

  invalidate(): void {
    this.generation += 1;
  }

  isCurrent(generation: number): boolean {
    return generation === this.generation;
  }
}
