// Messplan 4, Teil A (MESSLAUF.md): wie kommt der Kandidat auf das richtige Torniveau?
//
//   npm run torniveau
//
// Rechnet genau den festgelegten Plan: fuenf Ligen, Entwicklung 2016/17 bis 2022/23, die Pipeline
// des Kandidaten 2027/28 mit der Matrixform F2a aus Messplan 3, das ρ je Liga zusammen mit dem
// Niveau geschaetzt und bewertet mit Leave-one-season-out. Kein Holdout: leagueWalkForward sperrt
// ihn ohne den Namen eines Messplans, und dieses Skript gibt keinen.
//
// Nur Auswertung. Aendert keine Vorhersage, keinen configHash und nicht den Kandidaten.

import { LEAGUES, type LeagueCode } from "../data/leagues";
import { expectedGoals } from "../model/scoreMatrix";
import { LEAGUE_DEVELOPMENT_SEASONS } from "../eval/leagueBacktest";
import {
  CONSTANT_GRID,
  FIT_HALF_LIFE,
  LEVEL_HALF_LIVES,
  LEVEL_LABELS,
  LEVEL_VARIANTS,
  bestChoice,
  choiceCount,
  chooseLevel,
  levelCase,
  levelCases,
  levelCriteria,
  oneSidedP,
  pairedDistance,
  type LevelCase,
  type LevelEvidence,
  type LevelName,
} from "../eval/goalLevel";
import {
  RHO_GRID,
  formMetrics,
  formPipelineMatrix,
  gridFor,
  seasonLogLikelihoods,
  type FormMetrics,
  type MatrixFormParams,
} from "../eval/matrixForms";
import { TOTALS_LINE } from "../eval/backtestCore";
import { binaryLogLoss } from "../eval/metrics";
import { pairedBootstrap, type BootstrapResult } from "../eval/significance";

const DEV = LEAGUE_DEVELOPMENT_SEASONS;
const ALL = LEAGUES.map((l) => l.code);
const OTHERS = ALL.filter((code) => code !== "D1");
const NAMES: LevelName[] = ["N0", "N1", "N2", "N3", "K"];
const COMPARED: LevelName[] = ["N1", "N2", "N3", "K"];
// F2a traegt die Entscheidung, F0 ist die Matrix, die live rechnet.
type MatrixName = "F2a" | "F0";

type Row = FormMetrics & { total: number };
type MetricKey = keyof FormMetrics;
interface Fit {
  choice: number;
  params: MatrixFormParams;
}
interface LeagueFit {
  all: Fit;
  withoutSeason: Fit[];
}

const f4 = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(4)}`;
const f2 = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;
const star = (r: BootstrapResult) => (r.pValue < 0.01 ? "**" : r.pValue < 0.05 ? "* " : "  ");
const short = (r: BootstrapResult) => `${f4(r.meanDiff)}${star(r)}`;
const withCi = (r: BootstrapResult) => `${f4(r.meanDiff)} [${f4(r.ciLow)}, ${f4(r.ciHigh)}]${star(r)}`;
const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const range = (xs: readonly number[], digits: number) => `${Math.min(...xs).toFixed(digits)} bis ${Math.max(...xs).toFixed(digits)}`;
const started = Date.now();
const elapsed = () => `${((Date.now() - started) / 1000).toFixed(0)} s`;

// --- 1. Die Faelle ------------------------------------------------------------------------------------

const cases = new Map<LeagueCode, LevelCase[]>(ALL.map((code) => [code, levelCases(code, DEV)]));
const total = ALL.reduce((sum, code) => sum + cases.get(code)!.length, 0);
console.log(`Messplan 4, Teil A: Entwicklung ${DEV[0]}–${DEV[DEV.length - 1]}, Kandidat 2027/28 mit Matrixform F2a.`);
console.log(`${total} Spiele mit Pinnacle-Schlussquote: ${LEAGUES.map((l) => `${l.name} ${cases.get(l.code)!.length}`).join(", ")} (${elapsed()})`);

// --- 2. Schaetzung ------------------------------------------------------------------------------------

function estimate(name: LevelName, matrix: MatrixName): Map<LeagueCode, LeagueFit> {
  const grid = gridFor(matrix);
  const lls = ALL.map((code) =>
    Array.from({ length: choiceCount(name) }, (_, choice) =>
      seasonLogLikelihoods(cases.get(code)!.map((c) => levelCase(c, name, choice)), DEV, grid)
    )
  );
  // H gilt fuer alle fuenf Ligen gemeinsam, alles andere je Liga.
  const groups = name === "N3" ? [lls] : lls.map((league) => [league]);
  const pick = (exclude: number | null): Fit[] =>
    groups.flatMap((group) => {
      const best = bestChoice(group, exclude);
      return best.rhoIndex.map((g) => ({ choice: best.choice, params: grid[g] }));
    });
  const all = pick(null);
  const without = DEV.map((_, s) => pick(s));
  return new Map(ALL.map((code, i) => [code, { all: all[i], withoutSeason: without.map((w) => w[i]) }]));
}

const fits = {} as Record<MatrixName, Record<LevelName, Map<LeagueCode, LeagueFit>>>;
for (const matrix of ["F2a", "F0"] as const) {
  fits[matrix] = Object.fromEntries(NAMES.map((name) => [name, estimate(name, matrix)])) as Record<
    LevelName,
    Map<LeagueCode, LeagueFit>
  >;
}
console.log(`Geschätzt (${elapsed()})`);

console.log("\n=== Geschätzte Werte mit F2a ===");
console.log("  Aus allen sieben Saisons, in Klammern die Spannweite der sieben Fits ohne je eine Saison.");
console.log(`\n  ρ${"".padEnd(23)}${LEAGUES.map((l) => l.name.padEnd(25)).join("")}`);
for (const name of NAMES) {
  const cells = ALL.map((code) => {
    const fit = fits.F2a[name].get(code)!;
    const rho = fit.all.params.rho;
    const edge = rho === RHO_GRID[0] || rho === RHO_GRID[RHO_GRID.length - 1] ? " RAND" : "";
    return `${f2(rho)} (${range(fit.withoutSeason.map((f) => f.params.rho), 2)})${edge}`.padEnd(25);
  });
  console.log(`  ${LEVEL_LABELS[name].padEnd(24)}${cells.join("")}`);
}
const halfLifeFit = fits.F2a.N3.get("D1")!;
const chosenHalfLives = halfLifeFit.withoutSeason.map((f) => LEVEL_HALF_LIVES[f.choice]);
const edgeH = [0, LEVEL_HALF_LIVES.length - 1].includes(halfLifeFit.all.choice) ? "   RAND" : "";
console.log(`\n  N3, Halbwertszeit H: ${LEVEL_HALF_LIVES[halfLifeFit.all.choice]} Tage, ohne je eine Saison ${chosenHalfLives.join(", ")}${edgeH}`);
console.log("  K, fester Faktor:");
for (const league of LEAGUES) {
  const fit = fits.F2a.K.get(league.code)!;
  const edge = [0, CONSTANT_GRID.length - 1].includes(fit.all.choice) ? "   RAND" : "";
  console.log(
    `    ${league.name.padEnd(16)} ${CONSTANT_GRID[fit.all.choice].toFixed(3)} (${range(fit.withoutSeason.map((f) => CONSTANT_GRID[f.choice]), 3)})${edge}`
  );
}

console.log("\n  Faktoren im Walk-forward, Mittel je Saison:");
console.log(`  ${"".padEnd(28)}${DEV.map((s) => s.padStart(7)).join("")}`);
const perSeason = (code: LeagueCode, value: (c: LevelCase) => number) =>
  DEV.map((s) => mean(cases.get(code)!.filter((c) => c.base.season === s).map(value)).toFixed(3).padStart(7)).join("");
console.log(`  ${"Bundesliga N1 (nur xG)".padEnd(28)}${perSeason("D1", (c) => c.xgScale)}`);
LEVEL_HALF_LIVES.forEach((h, i) => {
  const label = `Bundesliga geeicht, H = ${h}${h === FIT_HALF_LIFE ? " (N2)" : ""}`;
  console.log(`  ${label.padEnd(28)}${perSeason("D1", (c) => c.factors[i])}`);
});
const n2Index = LEVEL_HALF_LIVES.indexOf(FIT_HALF_LIFE);
for (const league of LEAGUES.filter((l) => l.code !== "D1")) {
  console.log(`  ${`${league.name} N2`.padEnd(28)}${perSeason(league.code, (c) => c.factors[n2Index])}`);
}

// --- 3. Bewertung: jede Saison mit Werten aus den sechs anderen ---------------------------------------------

function evaluate(name: LevelName, matrix: MatrixName): Map<LeagueCode, Row[]> {
  return new Map(
    ALL.map((code) => {
      const fit = fits[matrix][name].get(code)!;
      const rows = cases.get(code)!.map((c) => {
        const chosen = fit.withoutSeason[DEV.indexOf(c.base.season)];
        const m = formPipelineMatrix(levelCase(c, name, chosen.choice), chosen.params);
        const goals = expectedGoals(m);
        return { ...formMetrics(m, c.base.actualHome, c.base.actualAway), total: goals.home + goals.away };
      });
      return [code, rows];
    })
  );
}

const rows = {} as Record<MatrixName, Record<LevelName, Map<LeagueCode, Row[]>>>;
for (const matrix of ["F2a", "F0"] as const) {
  rows[matrix] = Object.fromEntries(NAMES.map((name) => [name, evaluate(name, matrix)])) as Record<
    LevelName,
    Map<LeagueCode, Row[]>
  >;
}
console.log(`\nBewertet (${elapsed()})`);

// a − b je Spiel. Alle Kennzahlen sind Verluste, positiv heisst also: b ist besser.
const values = (r: Map<LeagueCode, Row[]>, codes: readonly LeagueCode[], key: MetricKey) =>
  codes.flatMap((code) => r.get(code)!.map((row) => row[key]));
const cache = new Map<string, BootstrapResult>();
function compare(
  a: [MatrixName, LevelName],
  b: [MatrixName, LevelName],
  codes: readonly LeagueCode[],
  key: MetricKey
): BootstrapResult {
  const id = [a, b, codes, key].join("|");
  let result = cache.get(id);
  if (!result) {
    const x = values(rows[a[0]][a[1]], codes, key);
    const y = values(rows[b[0]][b[1]], codes, key);
    result = pairedBootstrap(x.map((v, i) => v - y[i]));
    cache.set(id, result);
  }
  return result;
}

function table(title: string, matrix: MatrixName, key: MetricKey): void {
  console.log(`\n  ${title}`);
  console.log(`  ${"".padEnd(24)}${LEAGUES.map((l) => l.name.padEnd(16)).join("")}${"vier andere".padEnd(16)}alle fünf`);
  for (const name of COMPARED) {
    const against = (codes: readonly LeagueCode[]) => compare([matrix, "N0"], [matrix, name], codes, key);
    console.log(
      `  ${LEVEL_LABELS[name].padEnd(24)}${ALL.map((code) => short(against([code])).padEnd(16)).join("")}` +
        `${short(against(OTHERS)).padEnd(16)}${withCi(against(ALL))}`
    );
  }
}

console.log("\n=== Gegen N0, beide mit F2a, Leave-one-season-out (positiv = Variante besser; * p < 0,05, ** p < 0,01) ===");
console.log("  K kennt spätere Saisons und ist keine Variante.");
table("Primär: exaktes Ergebnis (entscheidend ist die Bundesliga)", "F2a", "score");
table("Daneben: Über/Unter 2,5", "F2a", "overUnder");
table("Daneben: 1X2-LogLoss", "F2a", "outcome");
table("Daneben: 1X2-RPS", "F2a", "rps");
table("Daneben: beide treffen", "F2a", "bothScore");

console.log("\n=== Dieselben Varianten mit der Matrix, die live rechnet (F0, ρ = −0,15; ohne Entscheidungskraft) ===");
const liveH = fits.F0.N3.get("D1")!;
console.log(`  N3 wählt hier H = ${LEVEL_HALF_LIVES[liveH.all.choice]} Tage, K für die Bundesliga ${CONSTANT_GRID[fits.F0.K.get("D1")!.all.choice].toFixed(3)}.`);
table("Exaktes Ergebnis", "F0", "score");

// --- 4. Torniveau, ohne Entscheidungskraft --------------------------------------------------------------------

const observedTotal = (code: LeagueCode, season?: string) =>
  mean(cases.get(code)!.filter((c) => !season || c.base.season === season).map((c) => c.base.actualHome + c.base.actualAway));
const predictedTotal = (matrix: MatrixName, name: LevelName, code: LeagueCode, season?: string) =>
  mean(rows[matrix][name].get(code)!.filter((_, i) => !season || cases.get(code)![i].base.season === season).map((r) => r.total));

console.log("\n=== Tore je Spiel: gefallen und vorhergesagt ===");
const header = `${"gefallen".padStart(10)}${NAMES.map((n) => n.padStart(8)).join("")}${"F0 live".padStart(10)}`;
console.log(`  ${"".padEnd(18)}${header}`);
const totalsRow = (label: string, code: LeagueCode, season?: string) =>
  console.log(
    `  ${label.padEnd(18)}${observedTotal(code, season).toFixed(2).padStart(10)}` +
      `${NAMES.map((n) => predictedTotal("F2a", n, code, season).toFixed(2).padStart(8)).join("")}` +
      `${predictedTotal("F0", "N0", code, season).toFixed(2).padStart(10)}`
  );
for (const season of DEV) totalsRow(`Bundesliga ${season}`, "D1", season);
for (const league of LEAGUES) totalsRow(league.name, league.code);

console.log("\n=== Über/Unter 2,5 gegen die Pinnacle-Schlussquote, Bundesliga (positiv = Markt besser) ===");
const priced = cases.get("D1")!.flatMap((c, i) => (c.marketOver === null ? [] : [i]));
const marketLoss = priced.map((i) => {
  const c = cases.get("D1")![i];
  return binaryLogLoss(c.marketOver!, c.base.actualHome + c.base.actualAway > TOTALS_LINE);
});
const marketGap = (matrix: MatrixName, name: LevelName) =>
  pairedBootstrap(priced.map((i, k) => rows[matrix][name].get("D1")![i].overUnder - marketLoss[k]));
console.log(`  ${priced.length} Spiele mit Quote`);
console.log(`  ${"heutiger Kandidat (F0)".padEnd(24)}${withCi(marketGap("F0", "N0"))}`);
for (const name of NAMES) console.log(`  ${LEVEL_LABELS[name].padEnd(24)}${withCi(marketGap("F2a", name))}`);

// --- 5. Entscheidung nach Messplan 4, Teil A --------------------------------------------------------------------

console.log("\n=== Entscheidung nach Messplan 4, Teil A ===");
const against = (name: LevelName, codes: readonly LeagueCode[], key: MetricKey) => compare(["F2a", "N0"], ["F2a", name], codes, key);
const levelError = (name: LevelName) => predictedTotal("F2a", name, "D1") - observedTotal("D1");
const evidence: LevelEvidence[] = LEVEL_VARIANTS.map((name) => ({
  name,
  scoreBundesliga: against(name, ["D1"], "score"),
  scoreOthers: against(name, OTHERS, "score"),
  outcomeBundesliga: against(name, ["D1"], "outcome"),
  outcomePooled: against(name, ALL, "outcome"),
  rpsBundesliga: against(name, ["D1"], "rps"),
  rpsPooled: against(name, ALL, "rps"),
  levelError: levelError(name),
}));
const yes = (ok: boolean) => (ok ? "ja" : "nein");
console.log(`  N0: Torniveau in der Bundesliga ${f2(levelError("N0"))} Tore je Spiel daneben.`);
for (const e of evidence) {
  const [c1, c2, c3, c4] = levelCriteria(e, levelError("N0"));
  console.log(`  ${LEVEL_LABELS[e.name]}`);
  console.log(`    1. Bundesliga besser:              ${yes(c1)}   ${withCi(e.scoreBundesliga)}, einseitig p = ${oneSidedP(e.scoreBundesliga).toFixed(4)}`);
  console.log(`    2. vier andere nicht schlechter:   ${yes(c2)}   ${withCi(e.scoreOthers)}`);
  console.log(`    3. 1X2 und RPS nicht schlechter:   ${yes(c3)}`);
  console.log(`    4. Torniveau näher:                ${yes(c4)}   ${f2(e.levelError)}`);
  console.log(`    -> ${[c1, c2, c3, c4].every(Boolean) ? "kommt in Frage" : "kommt nicht in Frage"}`);
}
const loss = (name: LevelName) => values(rows.F2a[name], ["D1"], "score");
const chosen = chooseLevel(evidence, levelError("N0"), (simple, best) => {
  const d = pairedDistance(loss(simple), loss(best));
  console.log(`  Abstand ${simple} zu ${best}: ${f4(d.mean)} bei Standardfehler ${d.standardError.toFixed(4)}`);
  return d;
});
if (chosen) {
  const fit = fits.F2a[chosen].get("D1")!.all;
  console.log(`\n  Gewählt: ${LEVEL_LABELS[chosen]}, Gewinn in der Bundesliga ${f4(against(chosen, ["D1"], "score").meanDiff)}.`);
  console.log(
    `  Werte aus allen sieben Saisons: ρ der Bundesliga ${f2(fit.params.rho)}` +
      (chosen === "N3" ? `, H = ${LEVEL_HALF_LIVES[fit.choice]} Tage` : "")
  );
} else {
  console.log("\n  Keine Variante kommt in Frage. Das Niveau bleibt, ein späterer Kandidat übernimmt F2a mit dem ρ aus Messplan 3.");
}
console.log("  Das ist eine Auswahl auf der Entwicklung und kein Nachweis. Teil B legt der User fest.");

const final = chosen ?? "N0";
console.log(`\n=== F2a mit ${final} gegen den heutigen Kandidaten (F0 mit N0; ohne Entscheidungskraft) ===`);
for (const [label, key] of [
  ["exaktes Ergebnis", "score"],
  ["Über/Unter 2,5", "overUnder"],
  ["1X2-LogLoss", "outcome"],
  ["1X2-RPS", "rps"],
] as [string, MetricKey][]) {
  const c = (codes: readonly LeagueCode[]) => withCi(compare(["F0", "N0"], ["F2a", final], codes, key));
  console.log(`  ${label.padEnd(18)} Bundesliga ${c(["D1"])}   alle fünf ${c(ALL)}`);
}
console.log(`\nFertig (${elapsed()})`);
