// Matrixformen fuer Messplan 3 (MESSLAUF.md) -- NUR Auswertung.
//
// Die Frage: Dixon-Coles hebt 0:0 und 1:1 mit demselben ρ an und senkt dafuer 1:0 und 0:1. Die
// Bundesliga braucht ρ = −0,15 fuer ihre seltenen 1:0 und 0:1, ueberschaetzt damit aber das 0:0
// (7,1 statt 5,5 %, RECHERCHE.md Abschnitt 2). Hier stehen die Varianten aus Messplan 3, die das
// trennen koennten:
//
//   F0   Poisson, Dixon-Coles ρ = −0,15                  der Kandidat 2027/28
//   F1   Poisson, Dixon-Coles mit ρ                      ρ je Liga
//   F2a  Poisson, Dixon-Coles ohne Eingriff ins 0:0      ρ je Liga
//   F2   Poisson, eigenes ρ₀ fuer das 0:0                ρ und ρ₀ je Liga
//   F3   Conway-Maxwell-Poisson, Dixon-Coles mit r       ρ und ν je Liga
//
// Produktiv benutzt diese Datei niemand. buildDixonColesMatrix in scoreMatrix.ts bleibt, wie es
// ist: es steckt im Vorhersageweg und im Abdruck des Kandidaten (candidateFingerprint).
// buildFormMatrix baut die Matrix deshalb selbst, Operation fuer Operation wie dort, und selfCheck
// verlangt, dass F0 damit bitgleich ist. Nur dann ist ein gemessener Unterschied die Matrixform
// und keine Rundung.

import {
  DEFAULT_MAX_GOALS,
  applyOutcomeTemperatureTowards,
  createScoreMatrix,
  outcomeMasses,
  scoreProb,
  totalGoalsMarginal,
  type ScoreMatrix,
} from "../model/scoreMatrix";
import { CANDIDATE_2027, ratioFormLambdas, type CandidateConfig } from "../model/candidate";
import { TOTALS_LINE, type SeasonContexts } from "./backtestCore";
import type { BenchmarkSource } from "./benchmarkOdds";
import {
  binaryLogLoss,
  logLoss,
  outcomeOf,
  rankedProbabilityScore,
  scoreLogLoss,
  type OutcomeProbs,
} from "./metrics";

export interface MatrixFormParams {
  // Dixon-Coles fuer die Zellen 1:0, 0:1 und 1:1.
  rho: number;
  // Fuer die Zelle 0:0. Gleich rho ist das Original, 0 heisst: kein Eingriff ins 0:0.
  rho00: number;
  // Streuung der Randverteilung. 1 ist Poisson, groesser heisst enger als Poisson.
  nu: number;
}

export type MatrixFormName = "F0" | "F1" | "F2a" | "F2" | "F3";

export const MATRIX_FORMS: readonly MatrixFormName[] = ["F0", "F1", "F2a", "F2", "F3"];

// Parameter je Liga. Die Auswahlregel in Messplan 3 zieht bei fast gleichem Gewinn die Variante
// mit weniger Parametern vor.
export const FORM_PARAMETER_COUNT: Record<MatrixFormName, number> = { F0: 0, F1: 1, F2a: 1, F2: 2, F3: 2 };

export const FORM_LABELS: Record<MatrixFormName, string> = {
  F0: "F0 Kandidat (ρ −0,15)",
  F1: "F1 ρ je Liga",
  F2a: "F2a ohne 0:0-Eingriff",
  F2: "F2 eigenes ρ₀",
  F3: "F3 Streuung ν",
};

// F0 ist der Kandidat. Sein ρ kommt aus candidate.ts und nicht aus einem eigenen Literal: wer
// den Kandidaten liest, liest auch die Referenz dieses Plans.
export const F0_PARAMS: MatrixFormParams = { rho: CANDIDATE_2027.rho, rho00: CANDIDATE_2027.rho, nu: 1 };

// Die Gitter aus Messplan 3, fest. Aus ganzen Zahlen erzeugt, damit −0,15 genau der Wert des
// Kandidaten ist und nicht die Summe von fuenfzehn Schritten zu 0,01.
const hundredths = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => (from + i) / 100);
export const RHO_GRID: readonly number[] = hundredths(-30, 15);
export const RHO00_GRID: readonly number[] = hundredths(-30, 30);
export const NU_GRID: readonly number[] = hundredths(70, 150);

export function gridFor(form: MatrixFormName): MatrixFormParams[] {
  switch (form) {
    case "F0":
      return [F0_PARAMS];
    case "F1":
      return RHO_GRID.map((rho) => ({ rho, rho00: rho, nu: 1 }));
    case "F2a":
      return RHO_GRID.map((rho) => ({ rho, rho00: 0, nu: 1 }));
    case "F2":
      return RHO_GRID.flatMap((rho) => RHO00_GRID.map((rho00) => ({ rho, rho00, nu: 1 })));
    case "F3":
      return NU_GRID.flatMap((nu) => RHO_GRID.map((rho) => ({ rho, rho00: rho, nu })));
  }
}

// Welche Parameter einer Variante geschaetzt werden, fuer die Ausgabe und die Randpruefung.
export function freeParameters(form: MatrixFormName): (keyof MatrixFormParams)[] {
  switch (form) {
    case "F0":
      return [];
    case "F1":
    case "F2a":
      return ["rho"];
    case "F2":
      return ["rho", "rho00"];
    case "F3":
      return ["rho", "nu"];
  }
}

const GRID_BOUNDS: Record<keyof MatrixFormParams, readonly number[]> = { rho: RHO_GRID, rho00: RHO00_GRID, nu: NU_GRID };

// Die Parameter, die auf dem Rand ihres Gitters liegen. Messplan 3: das wird berichtet, das Gitter
// wird nicht nachtraeglich erweitert.
export function onGridEdge(form: MatrixFormName, p: MatrixFormParams): (keyof MatrixFormParams)[] {
  return freeParameters(form).filter((key) => {
    const grid = GRID_BOUNDS[key];
    return p[key] === grid[0] || p[key] === grid[grid.length - 1];
  });
}

// --- Randverteilungen -------------------------------------------------------------------------

export interface Marginal {
  // P(k) fuer k = 0..maxGoals. Bei Poisson die rohen Werte wie in scoreMatrix.ts, nicht auf den
  // Ausschnitt normiert: die Matrix wird danach als Ganzes normiert, wie dort.
  pmf: Float64Array;
  // r = P(1) / P(0). Bei Poisson genau λ, bei Conway-Maxwell-Poisson genau θ. Dixon-Coles mit r
  // statt λ laesst beide Randverteilungen unveraendert (selfCheck).
  rate: number;
}

function factorial(n: number): number {
  let result = 1;
  for (let i = 2; i <= n; i++) result *= i;
  return result;
}

// Wortgleich mit scoreMatrix.ts. Ein anderer Rechenweg, etwa ueber Logarithmen, waere
// mathematisch dasselbe, aber nicht bitgleich.
function poissonProbability(lambda: number, k: number): number {
  return (Math.exp(-lambda) * lambda ** k) / factorial(k);
}

export function poissonMarginal(lambda: number, maxGoals = DEFAULT_MAX_GOALS): Marginal {
  const pmf = new Float64Array(maxGoals + 1);
  for (let k = 0; k <= maxGoals; k++) pmf[k] = poissonProbability(lambda, k);
  return { pmf, rate: lambda };
}

export function marginalMean(pmf: Float64Array): number {
  let mass = 0;
  let first = 0;
  for (let k = 0; k < pmf.length; k++) {
    mass += pmf[k];
    first += k * pmf[k];
  }
  return first / mass;
}

export function marginalVariance(pmf: Float64Array): number {
  const mean = marginalMean(pmf);
  let mass = 0;
  let second = 0;
  for (let k = 0; k < pmf.length; k++) {
    mass += pmf[k];
    second += (k - mean) ** 2 * pmf[k];
  }
  return second / mass;
}

const logFactorialCache = new Map<number, Float64Array>();
function logFactorials(maxGoals: number): Float64Array {
  let out = logFactorialCache.get(maxGoals);
  if (!out) {
    out = new Float64Array(maxGoals + 1);
    for (let k = 1; k <= maxGoals; k++) out[k] = out[k - 1] + Math.log(k);
    logFactorialCache.set(maxGoals, out);
  }
  return out;
}

// Gewichte θ^k / (k!)^ν auf 0..maxGoals bei log θ = logTheta, auf das groesste skaliert, damit
// nichts ueberlaeuft. Gibt Mittelwert und Varianz zurueck und laesst die Gewichte in `weights`.
function comPoissonMoments(
  logTheta: number,
  nu: number,
  weights: Float64Array
): { mean: number; variance: number } {
  const lf = logFactorials(weights.length - 1);
  let top = -Infinity;
  for (let k = 0; k < weights.length; k++) top = Math.max(top, k * logTheta - nu * lf[k]);
  let mass = 0;
  let first = 0;
  let second = 0;
  for (let k = 0; k < weights.length; k++) {
    const w = Math.exp(k * logTheta - nu * lf[k] - top);
    weights[k] = w;
    mass += w;
    first += k * w;
    second += k * k * w;
  }
  const mean = first / mass;
  return { mean, variance: Math.max(second / mass - mean * mean, 0) };
}

// Conway-Maxwell-Poisson auf 0..maxGoals: P(k) waechst mit θ^k / (k!)^ν.
//
// θ wird so bestimmt, dass der Mittelwert dem der ebenso abgeschnittenen Poisson-Verteilung mit
// derselben Torerwartung entspricht. ν verschiebt also nur die Streuung und nicht das Torniveau,
// das der Fit geschaetzt hat, und ν = 1 ist genau Poisson. Bei ν = 1 kommt deshalb ohne Rechnung
// die Poisson-Randverteilung selbst zurueck, bitgleich.
//
// Der Mittelwert steigt streng mit log θ (die Ableitung ist die Varianz). Newton mit Bisektion
// als Sicherung findet ihn deshalb immer.
export function comPoissonMarginal(lambda: number, nu: number, maxGoals = DEFAULT_MAX_GOALS): Marginal {
  const poisson = poissonMarginal(lambda, maxGoals);
  if (nu === 1) return poisson;

  const target = marginalMean(poisson.pmf);
  const weights = new Float64Array(maxGoals + 1);
  let lo = -40;
  let hi = 40;
  let logTheta = nu * Math.log(Math.max(target + (nu - 1) / (2 * nu), 1e-3));
  if (!(logTheta > lo && logTheta < hi)) logTheta = 0;

  for (let iteration = 0; iteration < 200; iteration++) {
    const { mean, variance } = comPoissonMoments(logTheta, nu, weights);
    const gap = target - mean;
    if (Math.abs(gap) < 1e-13) break;
    if (gap > 0) lo = logTheta;
    else hi = logTheta;
    let next = logTheta + gap / variance;
    if (!(next > lo && next < hi)) next = (lo + hi) / 2;
    if (next === logTheta) break;
    logTheta = next;
  }

  comPoissonMoments(logTheta, nu, weights);
  let mass = 0;
  for (let k = 0; k <= maxGoals; k++) mass += weights[k];
  for (let k = 0; k <= maxGoals; k++) weights[k] /= mass;
  return { pmf: weights, rate: Math.exp(logTheta) };
}

export function marginalFor(lambda: number, nu: number, maxGoals = DEFAULT_MAX_GOALS): Marginal {
  return nu === 1 ? poissonMarginal(lambda, maxGoals) : comPoissonMarginal(lambda, nu, maxGoals);
}

// --- Matrix -----------------------------------------------------------------------------------

// Dixon-Coles mit r statt λ und eigenem Parameter fuer das 0:0. Nie unter 0: Dixon und Coles
// verlangen das, und scoreMatrix.ts prueft es nicht (VERBESSERUNGEN.md, Punkt 20). Bei
// ρ = −0,15 greift das erst ab einer Torerwartung von 6,67, in der Entwicklung nie.
function correction(h: number, a: number, rateHome: number, rateAway: number, p: MatrixFormParams): number {
  if (h === 0 && a === 0) return Math.max(0, 1 - rateHome * rateAway * p.rho00);
  if (h === 0 && a === 1) return Math.max(0, 1 + rateHome * p.rho);
  if (h === 1 && a === 0) return Math.max(0, 1 + rateAway * p.rho);
  if (h === 1 && a === 1) return Math.max(0, 1 - p.rho);
  return 1;
}

// Reihenfolge wie buildDixonColesMatrix: h aussen, a innen, erst das Produkt der Randverteilungen,
// dann die Korrektur, dann die Normierung durch die Summe. Der Draw-Boost dort ist 1 und eine
// Multiplikation mit 1 ist exakt; er fehlt hier deshalb ohne Folgen.
export function buildMatrixFromMarginals(home: Marginal, away: Marginal, p: MatrixFormParams): ScoreMatrix {
  const maxGoals = home.pmf.length - 1;
  if (away.pmf.length - 1 !== maxGoals) throw new Error("Randverteilungen verschieden lang");
  const matrix = createScoreMatrix(maxGoals);
  const size = maxGoals + 1;
  let total = 0;

  for (let h = 0; h <= maxGoals; h++) {
    for (let a = 0; a <= maxGoals; a++) {
      const prob = home.pmf[h] * away.pmf[a] * correction(h, a, home.rate, away.rate, p);
      matrix.cells[h * size + a] = prob;
      total += prob;
    }
  }

  for (let i = 0; i < matrix.cells.length; i++) matrix.cells[i] /= total;
  return matrix;
}

export function buildFormMatrix(
  lambdaHome: number,
  lambdaAway: number,
  p: MatrixFormParams,
  maxGoals = DEFAULT_MAX_GOALS
): ScoreMatrix {
  return buildMatrixFromMarginals(marginalFor(lambdaHome, p.nu, maxGoals), marginalFor(lambdaAway, p.nu, maxGoals), p);
}

// --- Die Pipeline des Kandidaten mit getauschter Matrix ------------------------------------------

// Eine Vorhersagelage, wie der Kandidat sie sieht: Torerwartungen nach seiner Form, der Bezug
// seiner Temperatur und das Ergebnis.
export interface FormCase {
  season: string;
  date: string;
  homeTeam: string;
  awayTeam: string;
  lambdaHome: number;
  lambdaAway: number;
  baseRate: OutcomeProbs;
  temperature: number;
  actualHome: number;
  actualAway: number;
}

// Dieselben Schritte wie predictVariant in backtestCore.ts mit candidateRunSpec(): Form nur aufs
// Kraefteverhaeltnis, Temperatur zur Grundrate der Spiele vor der Saison. Und dieselbe Spielmenge
// wie evaluateRun: nur Spiele mit Referenzquote. selfCheck vergleicht Kennzahl fuer Kennzahl.
export function candidateFormCases(
  seasonContexts: SeasonContexts[],
  config: CandidateConfig = CANDIDATE_2027
): FormCase[] {
  const cases: FormCase[] = [];
  for (const season of seasonContexts) {
    for (const ctx of season.contexts) {
      if (!ctx.benchmark) continue;
      const [lambdaHome, lambdaAway] = ratioFormLambdas(
        ctx.baseLambdaHome,
        ctx.baseLambdaAway,
        ctx.homeForm,
        ctx.awayForm,
        config.formWeight
      );
      cases.push({
        season: ctx.season,
        date: ctx.date,
        homeTeam: ctx.homeTeam,
        awayTeam: ctx.awayTeam,
        lambdaHome,
        lambdaAway,
        baseRate: season.baseRates.outcome,
        temperature: config.outcomeTemperature,
        actualHome: ctx.actualHome,
        actualAway: ctx.actualAway,
      });
    }
  }
  return cases;
}

export function formPipelineMatrix(c: FormCase, p: MatrixFormParams): ScoreMatrix {
  const matrix = buildFormMatrix(c.lambdaHome, c.lambdaAway, p);
  applyOutcomeTemperatureTowards(matrix, c.temperature, c.baseRate);
  return matrix;
}

export interface FormMetrics {
  // LogLoss auf dem exakten Ergebnis, die primaere Kennzahl.
  score: number;
  // 1X2-LogLoss.
  outcome: number;
  // score − outcome: der LogLoss des Ergebnisses innerhalb seines Ausgangs. Hier sitzt die Frage,
  // ob ein Remis eher 0:0 oder 1:1 ausgeht.
  within: number;
  rps: number;
  overUnder: number;
  bothScore: number;
}

// Wie evaluateRun: scoreLogLoss, logLoss und RPS aus metrics.ts, Ueber 2,5 aus der Randverteilung
// der Torsumme. "Beide treffen" kommt dazu, weil genau dort das Muster der Recherche sitzt.
export function formMetrics(m: ScoreMatrix, actualHome: number, actualAway: number): FormMetrics {
  const probs = outcomeMasses(m);
  const actual = outcomeOf(actualHome, actualAway);
  const score = scoreLogLoss(scoreProb(m, actualHome, actualAway));
  const outcome = logLoss(probs, actual);

  const totals = totalGoalsMarginal(m);
  let over = 0;
  for (let k = Math.ceil(TOTALS_LINE); k < totals.length; k++) over += totals[k];

  const size = m.maxGoals + 1;
  let both = 0;
  for (let h = 1; h <= m.maxGoals; h++) {
    for (let a = 1; a <= m.maxGoals; a++) both += m.cells[h * size + a];
  }

  return {
    score,
    outcome,
    within: score - outcome,
    rps: rankedProbabilityScore(probs, actual),
    overUnder: binaryLogLoss(over, actualHome + actualAway > TOTALS_LINE),
    bothScore: binaryLogLoss(both, actualHome >= 1 && actualAway >= 1),
  };
}

// --- Schaetzung ---------------------------------------------------------------------------------

// Fuer die Schaetzung: P(beobachtetes Ergebnis) fuer beliebige (ρ, ρ₀) in wenigen Operationen.
//
// Die Korrektur aendert nur die vier Zellen 0:0, 0:1, 1:0 und 1:1. Alles andere -- die Summe der
// Matrix, die drei Tendenzmassen, die Zelle des Ergebnisses -- haengt nur an den Randverteilungen
// und laesst sich einmal je Spiel vorrechnen. Ein Gitterpunkt kostet danach ein paar
// Multiplikationen statt 121 Zellen. selfCheck verlangt, dass das Ergebnis mit dem vollen Weg
// (Matrix bauen, temperieren, Zelle lesen) auf 1e-12 uebereinstimmt.
export interface FastCase {
  total: number;
  home: number;
  draw: number;
  away: number;
  c00: number;
  c01: number;
  c10: number;
  c11: number;
  rateHome: number;
  rateAway: number;
  observed: number;
  // Welche der vier Zellen das Ergebnis ist: 0 = 0:0, 1 = 0:1, 2 = 1:0, 3 = 1:1, sonst −1.
  corner: number;
  // Tendenzblock des Ergebnisses: 0 Heimsieg, 1 Remis, 2 Auswaertssieg.
  block: number;
  baseRate: [number, number, number];
  temperature: number;
}

export function fastCase(home: Marginal, away: Marginal, c: FormCase): FastCase {
  const maxGoals = home.pmf.length - 1;
  let total = 0;
  let homeMass = 0;
  let drawMass = 0;
  let awayMass = 0;
  for (let h = 0; h <= maxGoals; h++) {
    for (let a = 0; a <= maxGoals; a++) {
      const p = home.pmf[h] * away.pmf[a];
      total += p;
      if (h > a) homeMass += p;
      else if (h === a) drawMass += p;
      else awayMass += p;
    }
  }
  const ah = c.actualHome;
  const aa = c.actualAway;
  const inside = ah <= maxGoals && aa <= maxGoals;
  return {
    total,
    home: homeMass,
    draw: drawMass,
    away: awayMass,
    c00: home.pmf[0] * away.pmf[0],
    c01: home.pmf[0] * away.pmf[1],
    c10: home.pmf[1] * away.pmf[0],
    c11: home.pmf[1] * away.pmf[1],
    rateHome: home.rate,
    rateAway: away.rate,
    observed: inside ? home.pmf[ah] * away.pmf[aa] : 0,
    corner: ah === 0 && aa === 0 ? 0 : ah === 0 && aa === 1 ? 1 : ah === 1 && aa === 0 ? 2 : ah === 1 && aa === 1 ? 3 : -1,
    block: ah > aa ? 0 : ah === aa ? 1 : 2,
    baseRate: [c.baseRate.homeWinProb, c.baseRate.drawProb, c.baseRate.awayWinProb],
    temperature: c.temperature,
  };
}

export function fastScoreProb(f: FastCase, rho: number, rho00: number): number {
  const t00 = Math.max(0, 1 - f.rateHome * f.rateAway * rho00);
  const t01 = Math.max(0, 1 + f.rateHome * rho);
  const t10 = Math.max(0, 1 + f.rateAway * rho);
  const t11 = Math.max(0, 1 - rho);
  const d00 = f.c00 * (t00 - 1);
  const d01 = f.c01 * (t01 - 1);
  const d10 = f.c10 * (t10 - 1);
  const d11 = f.c11 * (t11 - 1);
  const z = f.total + d00 + d01 + d10 + d11;
  const t = f.corner === 0 ? t00 : f.corner === 1 ? t01 : f.corner === 2 ? t10 : f.corner === 3 ? t11 : 1;
  const cell = (f.observed * t) / z;

  // Die Temperatur wie applyOutcomeTemperatureTowards, mit denselben Ausnahmen.
  if (!Number.isFinite(f.temperature) || Math.abs(f.temperature - 1) < 1e-12) return cell;
  if (f.baseRate.some((x) => !(x > 0))) return cell;
  const masses = [(f.home + d10) / z, (f.draw + d00 + d11) / z, (f.away + d01) / z];
  if (masses.some((x) => x <= 0)) return cell;
  const inverse = 1 / f.temperature;
  const k = 1 - inverse;
  const raw = masses.map((p, i) => p ** inverse * f.baseRate[i] ** k);
  const sum = raw[0] + raw[1] + raw[2];
  return cell * (raw[f.block] / sum / masses[f.block]);
}

// Log-Likelihood des exakten Ergebnisses je Saison und Gitterpunkt: out[s][g]. Die Randverteilungen
// haengen nur an ν, deshalb wird je ν einmal vorgerechnet.
export function seasonLogLikelihoods(
  cases: readonly FormCase[],
  seasons: readonly string[],
  grid: readonly MatrixFormParams[]
): Float64Array[] {
  const out = seasons.map(() => new Float64Array(grid.length));
  const seasonIndex = new Map(seasons.map((s, i) => [s, i]));
  const byNu = new Map<number, number[]>();
  grid.forEach((p, g) => {
    const list = byNu.get(p.nu);
    if (list) list.push(g);
    else byNu.set(p.nu, [g]);
  });

  for (const [nu, indices] of byNu) {
    for (const c of cases) {
      const s = seasonIndex.get(c.season);
      if (s === undefined) throw new Error(`Saison ${c.season} gehoert nicht zu ${seasons.join(", ")}`);
      const f = fastCase(marginalFor(c.lambdaHome, nu), marginalFor(c.lambdaAway, nu), c);
      const row = out[s];
      for (const g of indices) row[g] -= scoreLogLoss(fastScoreProb(f, grid[g].rho, grid[g].rho00));
    }
  }
  return out;
}

// Der beste Gitterpunkt ueber alle Saisons ausser `exclude` (null = alle). Bei Gleichstand der
// erste im Gitter, damit das Ergebnis nicht vom Zufall abhaengt.
export function bestGridIndex(logLikelihoods: readonly Float64Array[], exclude: number | null): number {
  const size = logLikelihoods[0].length;
  let best = -1;
  let bestValue = -Infinity;
  for (let g = 0; g < size; g++) {
    let total = 0;
    for (let s = 0; s < logLikelihoods.length; s++) if (s !== exclude) total += logLikelihoods[s][g];
    if (total > bestValue) {
      bestValue = total;
      best = g;
    }
  }
  return best;
}

// --- Messplan 3, Teil B -------------------------------------------------------------------------
//
// Festgelegt am 09.12.2026 nach Teil A und vor dem ersten Blick auf den Holdout (MESSLAUF.md,
// "Teil B: der festgelegte Plan"). Hier wird nichts mehr geschaetzt oder gewaehlt.

export const MESSPLAN_3 = "Messplan 3";

// Nur die vier anderen Ligen. Die Bundesliga-Testsaisons gehoeren Messplan 2.
export type Messplan3HoldoutLeague = "E0" | "SP1" | "I1" | "F1";
export const MESSPLAN_3_HOLDOUT_LEAGUES: readonly Messplan3HoldoutLeague[] = ["E0", "SP1", "I1", "F1"];

// ρ von F2a aus allen sieben Entwicklungssaisons, wie `npm run matrixform` sie am 09.12.2026
// ausgegeben hat. Der Lauf von Teil B prueft vor dem Oeffnen, dass Teil A genau diese Werte schaetzt.
export const MESSPLAN_3_FROZEN_RHO: Readonly<Record<Messplan3HoldoutLeague, number>> = {
  E0: -0.07,
  SP1: -0.04,
  I1: -0.08,
  F1: -0.08,
};

// Die Messlatte des Holdouts (MESSLAUF.md, Mehrliga-Messbasis): Pinnacle deckt dort nur 83 bis
// 85 % ab, das Marktmittel alles. Fuer F2a gegen F0 legt sie nur die Spielmenge fest.
export const MESSPLAN_3_HOLDOUT_BENCHMARK: BenchmarkSource = "marketAverageClose";

export function f2aParams(rho: number): MatrixFormParams {
  return { rho, rho00: 0, nu: 1 };
}
