// Messplan 3, Teil B (MESSLAUF.md): haelt F2a auf dem Holdout der vier anderen Ligen?
//
//   npm run matrixform-teil-b
//
// Genau einmal. Oeffnet 2023/24 bis 2025/26 in Premier League, La Liga, Serie A und Ligue 1 mit
// holdoutPlan "Messplan 3". Die Bundesliga bleibt zu, ihre Testsaisons gehoeren Messplan 2.
//
// Geschaetzt oder gewaehlt wird hier nichts: F2a laeuft mit den ρ, die Teil A auf der Entwicklung
// geschaetzt hat (MESSPLAN_3_FROZEN_RHO). Bevor der Holdout aufgeht, rechnet das Skript Teil A fuer
// diese vier Ligen nach und bricht ab, wenn dabei andere Werte herauskommen.
//
// Die Kalibrierung zeigt nur die vier Ecken, die Remis und das Torniveau. Ergebnisse wie 2:1 oder
// 2:2 gehoeren zu einer anderen Frage (MESSLAUF.md, Naechste Fragen, Punkt 6) und bleiben hier
// ungesehen.
//
// Nur Auswertung. Aendert keine Vorhersage, keinen configHash und nicht den Kandidaten.

import { LEAGUES, type LeagueCode } from "../data/leagues";
import { candidateModelOptions } from "../model/candidate";
import { expectedGoals, scoreProb, type ScoreMatrix } from "../model/scoreMatrix";
import { LEAGUE_DEVELOPMENT_SEASONS, LEAGUE_HOLDOUT_SEASONS, leagueWalkForward } from "../eval/leagueBacktest";
import { pairedBootstrap, type BootstrapResult } from "../eval/significance";
import {
  F0_PARAMS,
  MESSPLAN_3,
  MESSPLAN_3_FROZEN_RHO,
  MESSPLAN_3_HOLDOUT_BENCHMARK,
  MESSPLAN_3_HOLDOUT_LEAGUES,
  bestGridIndex,
  candidateFormCases,
  f2aParams,
  formMetrics,
  formPipelineMatrix,
  gridFor,
  seasonLogLikelihoods,
  type FormCase,
  type FormMetrics,
  type Messplan3HoldoutLeague,
} from "../eval/matrixForms";

const DEV = LEAGUE_DEVELOPMENT_SEASONS;
const HOLDOUT = LEAGUE_HOLDOUT_SEASONS;
const CODES = MESSPLAN_3_HOLDOUT_LEAGUES;
const nameOf = (code: LeagueCode) => LEAGUES.find((l) => l.code === code)!.name;

const f4 = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(4)}`;
const star = (r: BootstrapResult) => (r.pValue < 0.01 ? "**" : r.pValue < 0.05 ? "* " : "  ");
const withCi = (r: BootstrapResult) => `${f4(r.meanDiff)} [${f4(r.ciLow)}, ${f4(r.ciHigh)}]${star(r)}`;
const short = (r: BootstrapResult) => `${f4(r.meanDiff)}${star(r)}`;
// Einseitig fuer "F2a ist besser" aus dem zweiseitigen Bootstrap-p, wie in Teil A und candidate.ts.
const oneSided = (r: BootstrapResult) => (r.meanDiff > 0 ? r.pValue / 2 : 1 - r.pValue / 2);
const pct = (x: number) => `${(100 * x).toFixed(1).padStart(5)}`;

console.log(`${MESSPLAN_3}, Teil B: Holdout ${HOLDOUT.join(", ")} in ${CODES.map(nameOf).join(", ")}.`);
console.log("F2a mit den eingefrorenen ρ aus Teil A gegen F0, den Kandidaten 2027/28.\n");

// --- 1. Vor dem Oeffnen: schaetzt Teil A genau die eingefrorenen ρ? --------------------------------

const t0 = Date.now();
const grid = gridFor("F2a");
console.log("Eingefrorene ρ gegen Teil A, auf der Entwicklung nachgerechnet:");
for (const code of CODES) {
  const dev = candidateFormCases(leagueWalkForward(code, DEV, candidateModelOptions()));
  const fitted = grid[bestGridIndex(seasonLogLikelihoods(dev, DEV, grid), null)].rho;
  const frozen = MESSPLAN_3_FROZEN_RHO[code];
  if (fitted !== frozen) {
    throw new Error(`${MESSPLAN_3}, ${nameOf(code)}: Teil A schaetzt ρ ${fitted}, eingefroren ist ${frozen}. Der Holdout bleibt zu.`);
  }
  console.log(`  ${nameOf(code).padEnd(16)} ρ ${frozen.toFixed(2)} wie in Teil A (${dev.length} Spiele)`);
}
console.log(`Geprueft in ${((Date.now() - t0) / 1000).toFixed(0)} s.\n`);

// --- 2. Der Holdout ------------------------------------------------------------------------------

const cases = new Map<Messplan3HoldoutLeague, FormCase[]>();
for (const code of CODES) {
  const contexts = leagueWalkForward(code, HOLDOUT, candidateModelOptions(), {
    holdoutPlan: MESSPLAN_3,
    benchmark: MESSPLAN_3_HOLDOUT_BENCHMARK,
  });
  const played = contexts.reduce((s, sc) => s + sc.contexts.length, 0);
  const withBenchmark = candidateFormCases(contexts);
  cases.set(code, withBenchmark);
  console.log(
    `  ${nameOf(code).padEnd(16)} ${withBenchmark.length} von ${played} Spielen mit Marktmittel (` +
      HOLDOUT.map((s) => `${s}: ${withBenchmark.filter((c) => c.season === s).length}`).join(", ") +
      ")"
  );
}
const total = [...cases.values()].reduce((s, c) => s + c.length, 0);
console.log(`  zusammen ${total} Spiele\n`);

// --- 3. F0 und F2a je Spiel ---------------------------------------------------------------------------

interface Row {
  f0: FormMetrics;
  f2a: FormMetrics;
}

// Kalibrierung, beschreibend: die vier Ecken, Remis, 0:0 unter den Remis, Tore je Spiel.
const CORNERS: [number, number][] = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
];
interface Calibration {
  n: number;
  corners: number[];
  draws: number;
  goals: number;
}
const emptyCalibration = (): Calibration => ({ n: 0, corners: CORNERS.map(() => 0), draws: 0, goals: 0 });
const observed = emptyCalibration();
const predF0 = emptyCalibration();
const predF2a = emptyCalibration();

function addPrediction(cal: Calibration, m: ScoreMatrix): void {
  cal.n++;
  CORNERS.forEach(([h, a], i) => (cal.corners[i] += scoreProb(m, h, a)));
  for (let g = 0; g <= m.maxGoals; g++) cal.draws += scoreProb(m, g, g);
  const goals = expectedGoals(m);
  cal.goals += goals.home + goals.away;
}

const rows = new Map<Messplan3HoldoutLeague, Row[]>();
for (const code of CODES) {
  const params = f2aParams(MESSPLAN_3_FROZEN_RHO[code]);
  const list: Row[] = [];
  for (const c of cases.get(code)!) {
    const m0 = formPipelineMatrix(c, F0_PARAMS);
    const m2 = formPipelineMatrix(c, params);
    list.push({ f0: formMetrics(m0, c.actualHome, c.actualAway), f2a: formMetrics(m2, c.actualHome, c.actualAway) });
    addPrediction(predF0, m0);
    addPrediction(predF2a, m2);
    observed.n++;
    CORNERS.forEach(([h, a], i) => {
      if (c.actualHome === h && c.actualAway === a) observed.corners[i]++;
    });
    if (c.actualHome === c.actualAway) observed.draws++;
    observed.goals += c.actualHome + c.actualAway;
  }
  rows.set(code, list);
}

// --- 4. Vergleiche: F0 − F2a je Spiel, positiv = F2a besser -------------------------------------------

type MetricKey = keyof FormMetrics;
const METRIC_LABELS: Record<MetricKey, string> = {
  score: "exaktes Ergebnis",
  outcome: "1X2-LogLoss",
  within: "innerhalb des Ausgangs",
  rps: "1X2-RPS",
  overUnder: "Über/Unter 2,5",
  bothScore: "beide treffen",
};

function compare(key: MetricKey): { perLeague: Map<Messplan3HoldoutLeague, BootstrapResult>; pooled: BootstrapResult } {
  const perLeague = new Map<Messplan3HoldoutLeague, BootstrapResult>();
  const all: number[] = [];
  for (const code of CODES) {
    const diffs = rows.get(code)!.map((r) => r.f0[key] - r.f2a[key]);
    perLeague.set(code, pairedBootstrap(diffs));
    all.push(...diffs);
  }
  return { perLeague, pooled: pairedBootstrap(all) };
}

const results = new Map<MetricKey, ReturnType<typeof compare>>();
for (const key of Object.keys(METRIC_LABELS) as MetricKey[]) results.set(key, compare(key));

console.log("=== F2a gegen F0 auf dem Holdout (positiv = F2a besser; * p < 0,05, ** p < 0,01) ===");
console.log(`  ${"".padEnd(40)}${CODES.map((c) => nameOf(c).padEnd(16)).join("")}alle vier`);
const ROLE: Record<MetricKey, string> = {
  score: "Primär",
  outcome: "Ausschluss",
  rps: "Ausschluss",
  within: "beschreibend",
  overUnder: "beschreibend",
  bothScore: "beschreibend",
};
for (const key of ["score", "outcome", "rps", "within", "overUnder", "bothScore"] as MetricKey[]) {
  const r = results.get(key)!;
  console.log(
    `  ${`${ROLE[key]}: ${METRIC_LABELS[key]}`.padEnd(40).slice(0, 40)}` +
      CODES.map((c) => short(r.perLeague.get(c)!).padEnd(16)).join("") +
      withCi(r.pooled)
  );
}

console.log(`\n=== Kalibrierung, alle vier Ligen (n = ${observed.n}), beschreibend ===`);
console.log("  Anteil der Spiele in %   beob.    F0   F2a");
CORNERS.forEach(([h, a], i) => {
  console.log(
    `  ${`${h}:${a}`.padEnd(22)} ${pct(observed.corners[i] / observed.n)} ${pct(predF0.corners[i] / predF0.n)} ${pct(predF2a.corners[i] / predF2a.n)}`
  );
});
console.log(`  ${"Remis".padEnd(22)} ${pct(observed.draws / observed.n)} ${pct(predF0.draws / predF0.n)} ${pct(predF2a.draws / predF2a.n)}`);
console.log(
  `  ${"0:0 unter den Remis".padEnd(22)} ${pct(observed.corners[0] / observed.draws)} ${pct(predF0.corners[0] / predF0.draws)} ${pct(predF2a.corners[0] / predF2a.draws)}`
);
console.log(
  `  Tore je Spiel: beobachtet ${(observed.goals / observed.n).toFixed(3)}, F0 ${(predF0.goals / predF0.n).toFixed(3)}, F2a ${(predF2a.goals / predF2a.n).toFixed(3)}`
);

// --- 5. Entscheidung nach dem festgelegten Plan ----------------------------------------------------------

const score = results.get("score")!.pooled;
const outcome = results.get("outcome")!.pooled;
const rps = results.get("rps")!.pooled;
const p1 = oneSided(score);
const primary = score.meanDiff > 0 && p1 < 0.05;
const worse = (r: BootstrapResult) => r.meanDiff < 0 && r.pValue < 0.05;
const excluded = worse(outcome) || worse(rps);

console.log(`\n=== Entscheidung nach ${MESSPLAN_3}, Teil B ===`);
console.log(`  1. Primär, exaktes Ergebnis gepoolt: ${withCi(score)}, einseitig p = ${p1.toFixed(4)} -> ${primary ? "erfüllt" : "nicht erfüllt"}`);
console.log(
  `  2. Ausschluss, 1X2-LogLoss ${withCi(outcome)} (p = ${outcome.pValue.toFixed(4)}), RPS ${withCi(rps)} (p = ${rps.pValue.toFixed(4)}) -> ` +
    (excluded ? "greift" : "greift nicht")
);
console.log(
  primary && !excluded
    ? "\n  F2a ist auf dem Holdout bestätigt."
    : "\n  F2a ist auf dem Holdout nicht bestätigt. Nach dem Plan ruht die Frage, bis es frische Daten gibt."
);
console.log("  Der Holdout dieser vier Ligen ist damit für diese Frage verbraucht.");
