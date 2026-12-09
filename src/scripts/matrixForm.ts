// Messplan 3, Teil A (MESSLAUF.md): welche Matrixform trifft das 0:0 und die seltenen 1:0 der
// Bundesliga zugleich?
//
//   npm run matrixform
//
// Rechnet genau den festgelegten Plan: fuenf Ligen, Entwicklung 2016/17 bis 2022/23, die Pipeline
// des Kandidaten 2027/28 mit getauschter Matrix, Parameter je Liga per Maximum-Likelihood und
// bewertet mit Leave-one-season-out. Kein Holdout: leagueWalkForward sperrt ihn ohne den Namen
// eines Messplans, und dieses Skript gibt keinen.
//
// Nur Auswertung. Aendert keine Vorhersage, keinen configHash und nicht den Kandidaten.

import { LEAGUES, type LeagueCode } from "../data/leagues";
import { candidateModelOptions } from "../model/candidate";
import { argmaxCell, scoreProb, type ScoreMatrix } from "../model/scoreMatrix";
import { LEAGUE_DEVELOPMENT_SEASONS, leagueWalkForward } from "../eval/leagueBacktest";
import { pairedBootstrap, type BootstrapResult } from "../eval/significance";
import {
  FORM_LABELS,
  FORM_PARAMETER_COUNT,
  MATRIX_FORMS,
  bestGridIndex,
  candidateFormCases,
  formMetrics,
  formPipelineMatrix,
  freeParameters,
  gridFor,
  onGridEdge,
  seasonLogLikelihoods,
  type FormCase,
  type FormMetrics,
  type MatrixFormName,
  type MatrixFormParams,
} from "../eval/matrixForms";

const DEV = LEAGUE_DEVELOPMENT_SEASONS;
const VARIANTS = MATRIX_FORMS.filter((f) => f !== "F0");
type MetricKey = keyof FormMetrics;

const METRIC_LABELS: Record<MetricKey, string> = {
  score: "exaktes Ergebnis",
  outcome: "1X2-LogLoss",
  within: "innerhalb des Ausgangs",
  rps: "1X2-RPS",
  overUnder: "Über/Unter 2,5",
  bothScore: "beide treffen",
};

const PARAM_LABELS: Record<keyof MatrixFormParams, string> = { rho: "ρ", rho00: "ρ₀", nu: "ν" };

const f4 = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(4)}`;
const f2 = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;
const star = (r: BootstrapResult) => (r.pValue < 0.01 ? "**" : r.pValue < 0.05 ? "* " : "  ");
const withCi = (r: BootstrapResult) => `${f4(r.meanDiff)} [${f4(r.ciLow)}, ${f4(r.ciHigh)}]${star(r)}`;
const short = (r: BootstrapResult) => `${f4(r.meanDiff)}${star(r)}`;
// Einseitig fuer "die Variante ist besser" aus dem zweiseitigen Bootstrap-p, wie in candidate.ts.
const oneSided = (r: BootstrapResult) => (r.meanDiff > 0 ? r.pValue / 2 : 1 - r.pValue / 2);
const pct = (x: number) => `${(100 * x).toFixed(1).padStart(5)}`;

// --- 1. Die Faelle: Walk-forward des Kandidaten je Liga --------------------------------------------

const t0 = Date.now();
const cases = new Map<LeagueCode, FormCase[]>();
for (const league of LEAGUES) {
  cases.set(league.code, candidateFormCases(leagueWalkForward(league.code, DEV, candidateModelOptions())));
}
const totalCases = [...cases.values()].reduce((s, c) => s + c.length, 0);
console.log(`Messplan 3, Teil A: Entwicklung ${DEV[0]}–${DEV[DEV.length - 1]}, Pipeline des Kandidaten 2027/28.`);
console.log(
  `Walk-forward in ${((Date.now() - t0) / 1000).toFixed(0)} s, ${totalCases} Spiele mit Pinnacle-Schlussquote: ` +
    LEAGUES.map((l) => `${l.name} ${cases.get(l.code)!.length}`).join(", ") +
    "\n"
);

// --- 2. Schaetzung: je Liga und Variante, alle sieben Saisons und je Saison ohne sie ----------------

interface LeagueFit {
  all: MatrixFormParams;
  withoutSeason: Map<string, MatrixFormParams>;
}

const t1 = Date.now();
const fits = new Map<MatrixFormName, Map<LeagueCode, LeagueFit>>();
for (const form of MATRIX_FORMS) {
  const grid = gridFor(form);
  const perLeague = new Map<LeagueCode, LeagueFit>();
  for (const league of LEAGUES) {
    if (form === "F0") {
      perLeague.set(league.code, { all: grid[0], withoutSeason: new Map(DEV.map((s) => [s, grid[0]])) });
      continue;
    }
    const lls = seasonLogLikelihoods(cases.get(league.code)!, DEV, grid);
    perLeague.set(league.code, {
      all: grid[bestGridIndex(lls, null)],
      withoutSeason: new Map(DEV.map((s, i) => [s, grid[bestGridIndex(lls, i)]])),
    });
  }
  fits.set(form, perLeague);
}
console.log(`Schaetzung auf den Gittern in ${((Date.now() - t1) / 1000).toFixed(0)} s.\n`);

console.log("=== Geschaetzte Parameter je Liga ===");
console.log("  Aus allen sieben Saisons, in Klammern die Spannweite der sieben Fits ohne je eine Saison.");
console.log("  RAND = Optimum auf dem Rand des Gitters (wird berichtet, nicht erweitert).");
for (const form of VARIANTS) {
  console.log(`  ${FORM_LABELS[form]}`);
  for (const league of LEAGUES) {
    const fit = fits.get(form)!.get(league.code)!;
    const parts = freeParameters(form).map((key) => {
      const values = [...fit.withoutSeason.values()].map((p) => p[key]);
      const lo = Math.min(...values);
      const hi = Math.max(...values);
      return `${PARAM_LABELS[key]} ${f2(fit.all[key])} (${f2(lo)} bis ${f2(hi)})`;
    });
    const edge = onGridEdge(form, fit.all);
    console.log(
      `    ${league.name.padEnd(16)} ${parts.join("   ")}${edge.length > 0 ? `   RAND: ${edge.map((k) => PARAM_LABELS[k]).join(", ")}` : ""}`
    );
  }
}

// --- 3. Bewertung: jede Saison mit Parametern aus den sechs anderen ---------------------------------

const CELLS: [number, number][] = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
  [2, 0],
  [0, 2],
  [2, 1],
  [1, 2],
  [2, 2],
];

interface Calibration {
  n: number;
  cells: Float64Array;
  // Remis aufgeteilt: 0:0, 1:1, 2:2, 3:3 und mehr.
  draws: Float64Array;
  drawTotal: number;
  argmaxOneOne: number;
}

const emptyCalibration = (): Calibration => ({
  n: 0,
  cells: new Float64Array(CELLS.length),
  draws: new Float64Array(4),
  drawTotal: 0,
  argmaxOneOne: 0,
});

function addPrediction(cal: Calibration, m: ScoreMatrix): void {
  cal.n++;
  CELLS.forEach(([h, a], i) => (cal.cells[i] += scoreProb(m, h, a)));
  for (let g = 0; g <= m.maxGoals; g++) {
    const p = scoreProb(m, g, g);
    cal.draws[Math.min(g, 3)] += p;
    cal.drawTotal += p;
  }
  if (argmaxCell(m) === "1:1") cal.argmaxOneOne++;
}

function addObservation(cal: Calibration, h: number, a: number): void {
  cal.n++;
  CELLS.forEach(([ch, ca], i) => {
    if (h === ch && a === ca) cal.cells[i]++;
  });
  if (h === a) {
    cal.draws[Math.min(h, 3)]++;
    cal.drawTotal++;
  }
}

function merge(cals: Calibration[]): Calibration {
  const out = emptyCalibration();
  for (const c of cals) {
    out.n += c.n;
    c.cells.forEach((x, i) => (out.cells[i] += x));
    c.draws.forEach((x, i) => (out.draws[i] += x));
    out.drawTotal += c.drawTotal;
    out.argmaxOneOne += c.argmaxOneOne;
  }
  return out;
}

const t2 = Date.now();
const metrics = new Map<MatrixFormName, Map<LeagueCode, FormMetrics[]>>();
const predicted = new Map<MatrixFormName, Map<LeagueCode, Calibration>>();
const observed = new Map<LeagueCode, Calibration>();
for (const league of LEAGUES) {
  const cal = emptyCalibration();
  for (const c of cases.get(league.code)!) addObservation(cal, c.actualHome, c.actualAway);
  observed.set(league.code, cal);
}
for (const form of MATRIX_FORMS) {
  const perLeague = new Map<LeagueCode, FormMetrics[]>();
  const perLeagueCal = new Map<LeagueCode, Calibration>();
  for (const league of LEAGUES) {
    const fit = fits.get(form)!.get(league.code)!;
    const rows: FormMetrics[] = [];
    const cal = emptyCalibration();
    for (const c of cases.get(league.code)!) {
      const m = formPipelineMatrix(c, fit.withoutSeason.get(c.season)!);
      rows.push(formMetrics(m, c.actualHome, c.actualAway));
      addPrediction(cal, m);
    }
    perLeague.set(league.code, rows);
    perLeagueCal.set(league.code, cal);
  }
  metrics.set(form, perLeague);
  predicted.set(form, perLeagueCal);
}
console.log(`\nBewertung in ${((Date.now() - t2) / 1000).toFixed(0)} s.`);

// --- 4. Vergleiche ------------------------------------------------------------------------------------

interface Comparison {
  perLeague: Map<LeagueCode, BootstrapResult>;
  pooled: BootstrapResult;
}

const comparisonCache = new Map<string, Comparison>();

// a − b je Spiel. Alle Kennzahlen sind Verluste, positiv heisst also: b ist besser.
function compare(a: MatrixFormName, b: MatrixFormName, key: MetricKey): Comparison {
  const cacheKey = `${a}|${b}|${key}`;
  const cached = comparisonCache.get(cacheKey);
  if (cached) return cached;
  const perLeague = new Map<LeagueCode, BootstrapResult>();
  const all: number[] = [];
  for (const league of LEAGUES) {
    const rowsA = metrics.get(a)!.get(league.code)!;
    const rowsB = metrics.get(b)!.get(league.code)!;
    const diffs = rowsA.map((r, i) => r[key] - rowsB[i][key]);
    perLeague.set(league.code, pairedBootstrap(diffs));
    all.push(...diffs);
  }
  const result = { perLeague, pooled: pairedBootstrap(all) };
  comparisonCache.set(cacheKey, result);
  return result;
}

const leagueHeader = LEAGUES.map((l) => l.name.padEnd(16)).join("");
function table(title: string, base: MatrixFormName, forms: readonly MatrixFormName[], key: MetricKey): void {
  console.log(`\n  ${title}`);
  console.log(`  ${"".padEnd(24)}${leagueHeader}alle fünf`);
  for (const form of forms) {
    const c = compare(base, form, key);
    const cells = LEAGUES.map((l) => short(c.perLeague.get(l.code)!).padEnd(16)).join("");
    console.log(`  ${FORM_LABELS[form].padEnd(24)}${cells}${withCi(c.pooled)}`);
  }
}

console.log("\n=== Gegen F0, Leave-one-season-out (positiv = Variante besser; * p < 0,05, ** p < 0,01) ===");
table(`Primär: ${METRIC_LABELS.score}`, "F0", VARIANTS, "score");
table(`Zerlegt: ${METRIC_LABELS.outcome}`, "F0", VARIANTS, "outcome");
table(`Zerlegt: ${METRIC_LABELS.within}`, "F0", VARIANTS, "within");
table(`Daneben: ${METRIC_LABELS.rps}`, "F0", VARIANTS, "rps");
table(`Daneben: ${METRIC_LABELS.overUnder}`, "F0", VARIANTS, "overUnder");
table(`Daneben: ${METRIC_LABELS.bothScore}`, "F0", VARIANTS, "bothScore");

console.log("\n=== Über ρ je Liga hinaus: gegen F1 (ohne Entscheidungskraft) ===");
table(`${METRIC_LABELS.score}`, "F1", ["F2a", "F2", "F3"], "score");
table(`${METRIC_LABELS.within}`, "F1", ["F2a", "F2", "F3"], "within");

// --- 5. Kalibrierung, ohne Entscheidungskraft -------------------------------------------------------------

function calibrationTable(label: string, codes: LeagueCode[]): void {
  const obs = merge(codes.map((c) => observed.get(c)!));
  const preds = MATRIX_FORMS.map((form) => merge(codes.map((c) => predicted.get(form)!.get(c)!)));
  console.log(`\n  ${label} (n = ${obs.n}), Anteil der Spiele in %`);
  console.log(`  Ergebnis   beob. ${MATRIX_FORMS.map((f) => f.padStart(6)).join("")}`);
  CELLS.forEach(([h, a], i) => {
    console.log(
      `  ${`${h}:${a}`.padEnd(9)} ${pct(obs.cells[i] / obs.n)} ${preds.map((p) => ` ${pct(p.cells[i] / p.n)}`).join("")}`
    );
  });
  console.log(`  ${"Remis".padEnd(9)} ${pct(obs.drawTotal / obs.n)} ${preds.map((p) => ` ${pct(p.drawTotal / p.n)}`).join("")}`);
  console.log("  Innerhalb der Remis, Anteil in %:");
  ["0:0", "1:1", "2:2", "3:3+"].forEach((name, j) => {
    console.log(
      `  ${name.padEnd(9)} ${pct(obs.draws[j] / obs.drawTotal)} ${preds.map((p) => ` ${pct(p.draws[j] / p.drawTotal)}`).join("")}`
    );
  });
  console.log(
    `  1:1 ist das häufigste Ergebnis in % der Spiele: ${MATRIX_FORMS.map((f, i) => `${f} ${pct(preds[i].argmaxOneOne / preds[i].n).trim()}`).join(", ")}`
  );
}

console.log("\n=== Kalibrierung: beobachtet gegen vorhergesagt (ohne Entscheidungskraft) ===");
calibrationTable("Bundesliga", ["D1"]);
calibrationTable("Alle fünf Ligen", LEAGUES.map((l) => l.code));

// --- 6. Entscheidung nach Messplan 3, Teil A ------------------------------------------------------------

console.log("\n=== Entscheidung nach Messplan 3, Teil A ===");
const notWorse = (r: BootstrapResult) => !(r.meanDiff < 0 && r.pValue < 0.05);
const qualifying: { form: MatrixFormName; gain: number }[] = [];
for (const form of VARIANTS) {
  const score = compare("F0", form, "score");
  const outcome = compare("F0", form, "outcome");
  const rps = compare("F0", form, "rps");
  const pooledP = oneSided(score.pooled);
  const c1 = pooledP < 0.05;
  const c2 = score.perLeague.get("D1")!.meanDiff > 0;
  const c3 =
    notWorse(outcome.pooled) && notWorse(outcome.perLeague.get("D1")!) && notWorse(rps.pooled) && notWorse(rps.perLeague.get("D1")!);
  const ok = c1 && c2 && c3;
  if (ok) qualifying.push({ form, gain: score.pooled.meanDiff });
  console.log(
    `  ${FORM_LABELS[form].padEnd(24)} 1. gepoolt ${f4(score.pooled.meanDiff)} einseitig p = ${pooledP.toFixed(4)} ${c1 ? "ja " : "nein"}` +
      `   2. Bundesliga ${f4(score.perLeague.get("D1")!.meanDiff)} ${c2 ? "ja " : "nein"}` +
      `   3. 1X2 und RPS nicht schlechter ${c3 ? "ja " : "nein"}   -> ${ok ? "kommt in Frage" : "kommt nicht in Frage"}`
  );
}

if (qualifying.length === 0) {
  console.log("\n  Keine Variante kommt in Frage. Nach Messplan 3 ruht die Frage, bis es neue Daten gibt.");
} else {
  qualifying.sort((x, y) => y.gain - x.gain);
  const best = qualifying[0];
  let chosen = best;
  // Eine einfachere Variante gewinnt, wenn ihr gepaarter Abstand zur besten kleiner ist als der
  // Standardfehler dieses Abstands. Bei gleicher Parameterzahl der groessere Gewinn.
  const simpler = qualifying
    .filter((q) => FORM_PARAMETER_COUNT[q.form] < FORM_PARAMETER_COUNT[best.form])
    .map((q) => {
      const diffs: number[] = [];
      for (const league of LEAGUES) {
        const rowsQ = metrics.get(q.form)!.get(league.code)!;
        const rowsBest = metrics.get(best.form)!.get(league.code)!;
        rowsQ.forEach((r, i) => diffs.push(r.score - rowsBest[i].score));
      }
      const mean = diffs.reduce((s, d) => s + d, 0) / diffs.length;
      const variance = diffs.reduce((s, d) => s + (d - mean) ** 2, 0) / (diffs.length - 1);
      const se = Math.sqrt(variance / diffs.length);
      console.log(
        `  Abstand ${q.form} zu ${best.form}: ${f4(mean)} bei Standardfehler ${se.toFixed(4)} -> ${mean < se ? "innerhalb" : "ausserhalb"}`
      );
      return { ...q, within: mean < se };
    })
    .filter((q) => q.within)
    .sort((x, y) => FORM_PARAMETER_COUNT[x.form] - FORM_PARAMETER_COUNT[y.form] || y.gain - x.gain);
  if (simpler.length > 0) chosen = simpler[0];
  console.log(`\n  Gewählt: ${FORM_LABELS[chosen.form]}, gepoolter Gewinn ${f4(chosen.gain)} (beste: ${best.form}, ${f4(best.gain)}).`);
  console.log("  Eingefrorene Parameter für Teil B (alle sieben Saisons):");
  for (const league of LEAGUES) {
    const p = fits.get(chosen.form)!.get(league.code)!.all;
    console.log(`    ${league.name.padEnd(16)} ${freeParameters(chosen.form).map((k) => `${PARAM_LABELS[k]} ${f2(p[k])}`).join("   ")}`);
  }
  console.log("  Das ist eine Auswahl auf der Entwicklung und noch kein Nachweis. Teil B legt der User fest.");
}
