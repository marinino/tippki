// Die waehlbaren Zielgroessen von tune-model und walk-forward (--objective=...). Was welche
// sieht und warum das zaehlt, steht im Kopf von src/scripts/tuneModel.ts.

import type { MatchEvaluation } from "./backtestCore";
import type { MetricSummary } from "./metrics";

export type Objective = "rps" | "logloss" | "totals" | "score";

export const OBJECTIVES: Record<
  Objective,
  { label: string; pick: (e: MatchEvaluation) => number | null; of: (s: MetricSummary) => number }
> = {
  rps: { label: "1X2 RPS", pick: (e) => e.metrics.rps, of: (s) => s.rps },
  logloss: { label: "1X2 LogLoss", pick: (e) => e.metrics.logLoss, of: (s) => s.logLoss },
  totals: { label: "O/U 2.5 LogLoss", pick: (e) => e.metrics.totals?.logLoss ?? null, of: (s) => s.totalsLogLoss },
  score: { label: "Correct Score LogLoss", pick: (e) => e.metrics.scoreLogLoss, of: (s) => s.scoreLogLoss },
};

export function parseObjective(raw?: string): Objective {
  return raw === "logloss" || raw === "totals" || raw === "score" ? raw : "rps";
}
