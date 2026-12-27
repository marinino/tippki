// Das Torniveau fuer Messplan 4 (MESSLAUF.md) -- NUR Auswertung.
//
// Die Frage: Der Kandidat 2027/28 sagt in der Bundesliga 2,92 Tore je Spiel voraus, gefallen sind
// 3,05. Hier stehen die drei Wege aus dem Plan, das zu beheben, und die Latte im Rueckblick:
//
//   N0   wie der Kandidat
//   N1   xG vor dem Mischen auf die Skala der Tore gebracht
//   N2   nach dem Fit auf die gewichtete Torsumme geeicht, Halbwertszeit wie der Fit
//   N3   wie N2, mit eigener Halbwertszeit
//   K    fester Faktor je Liga, auch aus spaeteren Saisons geschaetzt; keine Variante
//
// Alle aendern nur die Torsumme, nie das Verhaeltnis der beiden Torerwartungen. Jeder Faktor aus N1
// bis N3 kommt aus denselben Trainingsspielen wie der Fit, also nur aus Spielen vor dem Schnitt.
//
// Produktiv benutzt diese Datei niemand. teamStrength.ts bleibt, wie es ist: es steckt im
// Vorhersageweg. Der Fit mit umgerechnetem xG steht deshalb hier noch einmal, und selfCheck
// verlangt, dass er ohne Umrechnung bitgleich mit dem Fit des Kandidaten ist.

import { parseMatchDate, type Match } from "../data/loadMatches";
import { loadLeagueMatches, matchesPerRound, type LeagueCode } from "../data/leagues";
import { CANDIDATE_2027, candidateModelOptions } from "../model/candidate";
import { baseLambdas } from "../model/predictMatch";
import {
  buildLeagueModel,
  exponentialTimeWeights,
  fitPoissonModel,
  type LeagueModel,
  type LeagueModelOptions,
  type TeamStrength,
} from "../model/teamStrength";
import { lookupMatchXg } from "../model/xgLookup";
import type { SeasonContexts } from "./backtestCore";
import { leagueWalkForward } from "./leagueBacktest";
import { candidateFormCases, type FormCase } from "./matrixForms";
import type { BootstrapResult } from "./significance";

export type LevelName = "N0" | "N1" | "N2" | "N3" | "K";
export const LEVEL_VARIANTS = ["N1", "N2", "N3"] as const;
export type LevelVariant = (typeof LEVEL_VARIANTS)[number];

export const LEVEL_LABELS: Record<LevelName, string> = {
  N0: "N0 wie der Kandidat",
  N1: "N1 xG auf Torskala",
  N2: "N2 geeicht, 500 Tage",
  N3: "N3 geeicht, eigenes H",
  K: "K Latte im Rückblick",
};

// Freie Werte je Variante, ohne das ρ, das ueberall geschaetzt wird. Die Auswahlregel zieht bei
// fast gleichem Gewinn die Variante mit weniger vor.
export const FREE_VALUES: Record<LevelVariant, number> = { N1: 0, N2: 0, N3: 1 };

// Die Gitter aus dem Plan, fest.
export const FIT_HALF_LIFE = CANDIDATE_2027.halfLifeDays;
export const LEVEL_HALF_LIVES: readonly number[] = [90, 180, 365, 500, 730, 1095];
export const CONSTANT_GRID: readonly number[] = Array.from({ length: 51 }, (_, i) => (180 + i) / 200);

// --- Die Faktoren -----------------------------------------------------------------------------

const matchTimes = new WeakMap<Match, number>();
function timeOf(match: Match): number {
  let time = matchTimes.get(match);
  if (time === undefined) {
    time = parseMatchDate(match.date).getTime();
    matchTimes.set(match, time);
  }
  return time;
}

// Dieselben Gewichte wie exponentialTimeWeights (juengstes Spiel = 1), aber ohne das Datum bei
// jedem Aufruf neu zu lesen: hier laufen sechs Halbwertszeiten je Refit. selfCheck vergleicht.
export function levelWeights(matches: readonly Match[], halfLifeDays: number): Float64Array {
  const times = matches.map(timeOf);
  let reference = -Infinity;
  for (const t of times) reference = Math.max(reference, t);
  const decay = Math.LN2 / halfLifeDays;
  const dayMs = 24 * 60 * 60 * 1000;
  return Float64Array.from(times, (t) => Math.exp(-decay * Math.max(0, (reference - t) / dayMs)));
}

// N1: um wie viel xG zu knapp ist. Σ w · Tore / Σ w · xG ueber alle Trainingsspiele MIT xG, w wie
// im Fit. Ohne xG (vier der fuenf Ligen) ist der Faktor 1.
export function xgScale(matches: readonly Match[], halfLifeDays = FIT_HALF_LIFE): number {
  const weights = levelWeights(matches, halfLifeDays);
  let goals = 0;
  let xg = 0;
  matches.forEach((m, i) => {
    const found = lookupMatchXg(m.homeTeam, m.awayTeam, parseMatchDate(m.date));
    if (!found) return;
    goals += weights[i] * (m.homeGoals + m.awayGoals);
    xg += weights[i] * (found.homeXG + found.awayXG);
  });
  return xg > 0 ? goals / xg : 1;
}

// Der Fit des Kandidaten mit xG mal `scale`. Mit scale = 1 Operation fuer Operation der
// produktive Weg (fitLeagueModel in teamStrength.ts, Zeitgewichtung, target "blend").
export function fitWithScaledXg(matches: Match[], scale: number): LeagueModel {
  const options = candidateModelOptions();
  const goalShare = options.xgBlendWeight!;
  const n = matches.length;
  const avgHomeGoals = matches.reduce((sum, m) => sum + m.homeGoals, 0) / n;
  const avgAwayGoals = matches.reduce((sum, m) => sum + m.awayGoals, 0) / n;

  const blended = matches.map((m) => {
    const xg = lookupMatchXg(m.homeTeam, m.awayTeam, parseMatchDate(m.date));
    if (!xg) return m;
    return {
      ...m,
      homeGoals: goalShare * m.homeGoals + (1 - goalShare) * (scale * xg.homeXG),
      awayGoals: goalShare * m.awayGoals + (1 - goalShare) * (scale * xg.awayXG),
    };
  });
  const fit = fitPoissonModel(blended, avgHomeGoals, avgAwayGoals, {
    ridgePseudoMatches: options.ridgePseudoMatches,
    weights: exponentialTimeWeights(matches, options.halfLifeDays!),
    target: "goals",
  });
  if (!fit.diagnostics.converged) throw new Error("Fit mit umgerechnetem xG ist nicht konvergiert");
  return { avgHomeGoals, avgAwayGoals, teams: fit.teams, promotedTeamDefault: weakestAverage(fit.teams) };
}

// Wie computePromotedTeamDefault in teamStrength.ts (dort nicht exportiert).
function weakestAverage(teams: Map<string, TeamStrength>): TeamStrength {
  const weakest = [...teams.values()]
    .sort((a, b) => a.attack - a.defense - (b.attack - b.defense))
    .slice(0, 8);
  return {
    attack: weakest.reduce((sum, t) => sum + t.attack, 0) / weakest.length,
    defense: weakest.reduce((sum, t) => sum + t.defense, 0) / weakest.length,
  };
}

// N2 und N3: Σ w · Tore / Σ w · (λHeim + λGast) ueber die Trainingsspiele, je Halbwertszeit.
//
// Ein Fit nur auf Tore und ohne Ridge trifft die gewichtete Torsumme von selbst; bei der
// Halbwertszeit des Fits waere der Faktor dann genau 1 (selfCheck). Was hier von 1 abweicht, haben
// xG und Ridge verschoben -- oder, bei kuerzerer Halbwertszeit, die letzten Spiele.
export function levelFactors(
  model: LeagueModel,
  matches: readonly Match[],
  halfLives: readonly number[] = LEVEL_HALF_LIVES
): number[] {
  const goals = matches.map((m) => m.homeGoals + m.awayGoals);
  const expected = matches.map((m) => {
    const { lambdaHome, lambdaAway } = baseLambdas(model, m.homeTeam, m.awayTeam);
    return lambdaHome + lambdaAway;
  });
  return halfLives.map((halfLife) => {
    const w = levelWeights(matches, halfLife);
    let above = 0;
    let below = 0;
    for (let i = 0; i < w.length; i++) {
      above += w[i] * goals[i];
      below += w[i] * expected[i];
    }
    return above / below;
  });
}

// --- Die Faelle: Walk-forward mit Faktoren ------------------------------------------------------

export type ModelBuilder = (matches: Match[], options: LeagueModelOptions) => LeagueModel;

// Rechnet einen Walk-forward und haelt je Vorhersagelage fest, was `measure` am Fit ihres Blocks
// gemessen hat.
//
// Der Walk-forward fittet genau einmal je Block und reiht die Lagen in derselben Folge auf. Die
// Zuordnung laeuft deshalb ueber die Zaehlung, und wenn die nicht aufgeht, wird abgebrochen.
// selfCheck rechnet eine Saison zusaetzlich mit einem Modell, in dem der Faktor schon steckt.
export function measurePerBlock<T>(
  run: (buildModel: ModelBuilder) => SeasonContexts[],
  blockSize: (season: string) => number,
  build: ModelBuilder,
  measure: (model: LeagueModel, train: Match[]) => T
): { contexts: SeasonContexts[]; measured: T[][] } {
  const perBlock: T[] = [];
  const contexts = run((train, options) => {
    const model = build(train, options);
    perBlock.push(measure(model, train));
    return model;
  });
  let block = 0;
  const measured = contexts.map((season) => {
    const size = blockSize(season.season);
    const rows = season.contexts.map((_, i) => perBlock[block + Math.floor(i / size)]);
    block += Math.ceil(season.contexts.length / size);
    return rows;
  });
  if (block !== perBlock.length) throw new Error(`${perBlock.length} Fits, aber ${block} Bloecke`);
  return { contexts, measured };
}

export interface LevelCase {
  // Die Lage des Kandidaten (N0).
  base: FormCase;
  // Dieselbe Lage aus dem Fit mit umgerechnetem xG (N1). Ohne xG in der Liga ist das `base`.
  scaledXg: FormCase;
  xgScale: number;
  // Je Halbwertszeit aus LEVEL_HALF_LIVES.
  factors: readonly number[];
  // P(ueber 2,5) aus der Schlussquote. Nur Messlatte, geht in keine Vorhersage ein.
  marketOver: number | null;
}

export function levelCases(code: LeagueCode, seasons: string[]): LevelCase[] {
  const matches = loadLeagueMatches(code);
  const blockSize = (season: string) => matchesPerRound(matches, season);
  const run = (buildModel: ModelBuilder) => leagueWalkForward(code, seasons, candidateModelOptions(), { buildModel });

  const base = measurePerBlock(run, blockSize, buildLeagueModel, (model, train) => levelFactors(model, train));
  const baseCases = candidateFormCases(base.contexts);
  // Dieselbe Auswahl wie candidateFormCases: nur Spiele mit Referenzquote, gleiche Reihenfolge.
  const priced = base.contexts.flatMap((season, s) =>
    season.contexts.flatMap((ctx, i) => (ctx.benchmark ? [{ ctx, factors: base.measured[s][i] }] : []))
  );
  if (priced.length !== baseCases.length) throw new Error(`${code}: Faelle und Quoten passen nicht zusammen`);

  let scaledCases = baseCases;
  let scales: number[] = baseCases.map(() => 1);
  if (code === "D1") {
    const scaleOf = new Map<LeagueModel, number>();
    const scaled = measurePerBlock(
      run,
      blockSize,
      (train) => {
        const scale = xgScale(train);
        const model = fitWithScaledXg(train, scale);
        scaleOf.set(model, scale);
        return model;
      },
      (model) => scaleOf.get(model)!
    );
    scaledCases = candidateFormCases(scaled.contexts);
    scales = scaled.contexts.flatMap((season, s) =>
      season.contexts.flatMap((ctx, i) => (ctx.benchmark ? [scaled.measured[s][i]] : []))
    );
  }

  return baseCases.map((c, i) => {
    const other = scaledCases[i];
    if (other.date !== c.date || other.homeTeam !== c.homeTeam) throw new Error(`${code}: Reihenfolge, Spiel ${i}`);
    return {
      base: c,
      scaledXg: other,
      xgScale: scales[i],
      factors: priced[i].factors,
      marketOver: priced[i].ctx.benchmark!.totalsOverProb,
    };
  });
}

// Beide Torerwartungen mal `factor`. Nach der Form statt davor: ratioFormLambdas laesst Summe und
// Verhaeltnis getrennt, die Reihenfolge ist deshalb egal.
export function scaleCase(c: FormCase, factor: number): FormCase {
  return factor === 1 ? c : { ...c, lambdaHome: c.lambdaHome * factor, lambdaAway: c.lambdaAway * factor };
}

// Die Lage unter einer Variante. `choice` ist der Index in LEVEL_HALF_LIVES (N3) oder in
// CONSTANT_GRID (K), sonst ohne Bedeutung.
export function levelCase(c: LevelCase, name: LevelName, choice = 0): FormCase {
  switch (name) {
    case "N0":
      return c.base;
    case "N1":
      return c.scaledXg;
    case "N2":
      return scaleCase(c.base, c.factors[LEVEL_HALF_LIVES.indexOf(FIT_HALF_LIFE)]);
    case "N3":
      return scaleCase(c.base, c.factors[choice]);
    case "K":
      return scaleCase(c.base, CONSTANT_GRID[choice]);
  }
}

// Wie viele Werte zur Wahl stehen.
export function choiceCount(name: LevelName): number {
  return name === "N3" ? LEVEL_HALF_LIVES.length : name === "K" ? CONSTANT_GRID.length : 1;
}

// --- Schaetzung ---------------------------------------------------------------------------------

// Die beste Wahl ueber alle Saisons ausser `exclude` (null = alle).
//
// logLikelihoods[liga][wahl][saison][ρ]. Die Wahl (H oder der feste Faktor) gilt fuer alle
// uebergebenen Ligen gemeinsam, das ρ sucht sich jede selbst. Fuer K ruft man die Funktion mit einer
// Liga auf, fuer N3 mit allen fuenf. Bei Gleichstand gewinnt der erste Wert im Gitter.
export function bestChoice(
  logLikelihoods: readonly (readonly (readonly Float64Array[])[])[],
  exclude: number | null
): { choice: number; rhoIndex: number[] } {
  const choices = logLikelihoods[0].length;
  let best = { choice: -1, rhoIndex: [] as number[] };
  let bestTotal = -Infinity;
  for (let choice = 0; choice < choices; choice++) {
    let total = 0;
    const rhoIndex: number[] = [];
    for (const league of logLikelihoods) {
      const seasons = league[choice];
      let bestRho = -1;
      let bestValue = -Infinity;
      for (let g = 0; g < seasons[0].length; g++) {
        let sum = 0;
        for (let s = 0; s < seasons.length; s++) if (s !== exclude) sum += seasons[s][g];
        if (sum > bestValue) {
          bestValue = sum;
          bestRho = g;
        }
      }
      total += bestValue;
      rhoIndex.push(bestRho);
    }
    if (total > bestTotal) {
      bestTotal = total;
      best = { choice, rhoIndex };
    }
  }
  return best;
}

// --- Entscheidungsregel, Messplan 4, Teil A ---------------------------------------------------------

export interface LevelEvidence {
  name: LevelVariant;
  // Alle Differenzen N0 minus Variante, positiv = Variante besser.
  scoreBundesliga: BootstrapResult;
  scoreOthers: BootstrapResult;
  outcomeBundesliga: BootstrapResult;
  outcomePooled: BootstrapResult;
  rpsBundesliga: BootstrapResult;
  rpsPooled: BootstrapResult;
  // Vorhergesagte minus gefallene Tore je Spiel in der Bundesliga.
  levelError: number;
}

// Einseitig fuer "die Variante ist besser" aus dem zweiseitigen Bootstrap-p, wie in candidate.ts.
export const oneSidedP = (r: BootstrapResult): number => (r.meanDiff > 0 ? r.pValue / 2 : 1 - r.pValue / 2);
const notWorse = (r: BootstrapResult) => !(r.meanDiff < 0 && r.pValue < 0.05);

// Die vier Punkte der Regel, in der Reihenfolge des Plans.
export function levelCriteria(e: LevelEvidence, baseLevelError: number): [boolean, boolean, boolean, boolean] {
  return [
    e.scoreBundesliga.meanDiff > 0 && oneSidedP(e.scoreBundesliga) < 0.05,
    notWorse(e.scoreOthers),
    notWorse(e.outcomeBundesliga) && notWorse(e.outcomePooled) && notWorse(e.rpsBundesliga) && notWorse(e.rpsPooled),
    Math.abs(e.levelError) < Math.abs(baseLevelError),
  ];
}

export interface PairedDistance {
  mean: number;
  standardError: number;
}

// Mittelwert und Standardfehler von a − b je Spiel.
export function pairedDistance(a: readonly number[], b: readonly number[]): PairedDistance {
  const diffs = a.map((x, i) => x - b[i]);
  const mean = diffs.reduce((s, d) => s + d, 0) / diffs.length;
  const variance = diffs.reduce((s, d) => s + (d - mean) ** 2, 0) / (diffs.length - 1);
  return { mean, standardError: Math.sqrt(variance / diffs.length) };
}

// Waehlt unter den Varianten, die alle vier Punkte erfuellen: groesster Gewinn in der Bundesliga,
// es sei denn, eine mit weniger freien Werten liegt weniger als einen Standardfehler dahinter.
// `distance(simple, best)` ist der Verlust der einfacheren minus der der besten.
export function chooseLevel(
  evidence: readonly LevelEvidence[],
  baseLevelError: number,
  distance: (simple: LevelVariant, best: LevelVariant) => PairedDistance
): LevelVariant | null {
  const qualifying = evidence
    .filter((e) => levelCriteria(e, baseLevelError).every(Boolean))
    .sort((a, b) => b.scoreBundesliga.meanDiff - a.scoreBundesliga.meanDiff);
  if (qualifying.length === 0) return null;
  const best = qualifying[0];
  const simpler = qualifying
    .filter((e) => FREE_VALUES[e.name] < FREE_VALUES[best.name])
    .filter((e) => {
      const d = distance(e.name, best.name);
      return d.mean < d.standardError;
    })
    .sort((a, b) => FREE_VALUES[a.name] - FREE_VALUES[b.name] || b.scoreBundesliga.meanDiff - a.scoreBundesliga.meanDiff);
  return (simpler[0] ?? best).name;
}
