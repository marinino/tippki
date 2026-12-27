// Modell-Rechenweg: marktfrei, Matrix, Preisblatt, Form, Fit und Temperatur.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { livePipelineFor, liveModelFor } from "../model/livePipeline";
import { loadAllMatches, parseMatchDate, deriveSeasonFromDate } from "../data/loadMatches";
import { nextMatchdayOf, parseKickoff } from "../data/kickoff";
import { OUR_NAME_TO_UNDERSTAT } from "../data/understatTeamNames";
import { XG_FORM_WINDOW, computeXgForm, computeXgFormResidual } from "../model/xgForm";
import { exponentialTimeWeights, fitPoissonModel } from "../model/teamStrength";
import { lookupMatchXg } from "../model/xgLookup";
import { predictPipeline } from "../model/predictPipeline";
import { DEFAULT_LLM_MAX_LOG_ADJUSTMENT } from "../llm/llmAdjustment";
import {
  DEFAULT_RHO,
  applyOutcomeTemperature,
  argmaxCell,
  buildDixonColesMatrix,
  goalDifferenceMarginal,
  outcomeMasses,
  scoreProb,
  totalGoalsMarginal,
} from "../model/scoreMatrix";
import { buildPriceSheet, priceOf } from "../model/priceSheet";
import { mulberry32 } from "../eval/significance";
import { readdirSync, statSync } from "node:fs";
import { check, closeTo, countChecks, section } from "./harness";

section("Modell kennt keine Buchmacherquote", () => {
  // Der strukturelle Test dieses Projekts, und der einzige, der eine ganze Klasse von
  // Fehlern faengt statt eines einzelnen. Das Ziel ist ein Modell, das den Markt schlaegt.
  // Sobald irgendeine Datei unter src/model/ eine Quote liest, ist dieses Ziel still
  // aufgehoben: die Zahlen sehen dann besser aus, gehoeren aber dem Buchmacher.
  //
  // Der Test prueft die Importe, nicht die Absicht. Absichten halten keine Refaktorierung
  // aus.
  const forbidden = ["benchmarkOdds", "closeOdds", "openOdds", "avgCloseOdds", "oddsApi"];
  const modelDir = join(process.cwd(), "src", "model");
  const offenders: string[] = [];

  // Kommentare vorher entfernen. Ohne das schlaegt der Test bei der Datei an, die
  // ERKLAERT, warum sie den Markt nicht anfasst -- und ein Test, der sich an der
  // Begruendung stoert statt am Code, wird beim ersten Mal entnervt geloescht.
  function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  }

  for (const file of readdirSync(modelDir)) {
    if (!file.endsWith(".ts")) continue;
    const code = stripComments(readFileSync(join(modelDir, file), "utf-8"));
    for (const needle of forbidden) {
      if (code.includes(needle)) offenders.push(`${file} enthaelt "${needle}"`);
    }
  }

  check(() =>
    assert.deepEqual(offenders, [], `src/model/ darf keine Marktdaten beruehren: ${offenders.join(", ")}`)
  );

  // Und die Gegenprobe: die Pipeline darf keine Eingabe fuer Marktdaten mehr anbieten.
  const pipelineSource = readFileSync(join(modelDir, "predictPipeline.ts"), "utf-8");
  check(() =>
    assert.ok(!/market1x2|marketTotals|marketSpread/.test(pipelineSource), "PipelineInput ist marktfrei")
  );

  // statSync nur, damit der Import benutzt wird und der Pfad wirklich ein Verzeichnis ist.
  check(() => assert.ok(statSync(modelDir).isDirectory()));
});

section("Score-Matrix", () => {
  const m = buildDixonColesMatrix(1.7, 1.1);

  let total = 0;
  for (const c of m.cells) total += c;
  check(() => closeTo(total, 1, 1e-12, "Matrix muss auf 1 summieren"));
  check(() => assert.ok([...m.cells].every((c) => c >= 0), "keine negativen Zellen"));

  // Gueltigkeitsgrenze von Dixon-Coles (VERBESSERUNGEN.md, Punkt 20). Die Korrektur fuer 0:1
  // ist 1 + λ_heim·ρ, die fuer 1:0 ist 1 + λ_ausw·ρ; ab λ = 1/|ρ| werden sie negativ. Der
  // Check oben bei 1,7 : 1,1 sieht das nicht. Festgenagelt, weil sich die Plausibilitaets-
  // pruefung auf genau diese Grenze verlaesst -- und damit es hier anschlaegt, sobald die
  // Reparatur kommt. Dann die beiden letzten Checks streichen und Punkt 20 schliessen.
  const dcLimit = 1 / Math.abs(DEFAULT_RHO);
  check(() =>
    assert.ok(
      [...buildDixonColesMatrix(dcLimit - 0.01, 0.9).cells].every((c) => c >= 0),
      "knapp unter der Dixon-Coles-Grenze darf keine Zelle negativ sein"
    )
  );
  check(() => assert.ok(scoreProb(buildDixonColesMatrix(dcLimit + 0.3, 0.9), 0, 1) < 0, "bekannt: 0:1 negativ"));
  check(() => assert.ok(scoreProb(buildDixonColesMatrix(0.9, dcLimit + 0.3), 1, 0) < 0, "bekannt: 1:0 negativ"));

  const masses = outcomeMasses(m);
  check(() =>
    closeTo(masses.homeWinProb + masses.drawProb + masses.awayWinProb, 1, 1e-12, "Massen")
  );
  check(() => assert.ok(masses.homeWinProb > masses.awayWinProb, "1.7 vs 1.1 -> Heim vorne"));

  // Randverteilungen: sie muessen dieselbe Masse tragen wie die Matrix selbst, sonst
  // stimmt jede daraus abgeleitete Quote nicht.
  const totalMarginal = totalGoalsMarginal(m);
  const diffMarginal = goalDifferenceMarginal(m);

  let totalSum = 0;
  for (const v of totalMarginal) totalSum += v;
  check(() => closeTo(totalSum, 1, 1e-12, "Torsummen-Randverteilung summiert auf 1"));

  let diffSum = 0;
  for (const v of diffMarginal) diffSum += v;
  check(() => closeTo(diffSum, 1, 1e-12, "Tordifferenz-Randverteilung summiert auf 1"));

  // Die drei Ausgangsmassen muessen sich aus der Tordifferenz rekonstruieren lassen.
  let fromDiffHome = 0;
  let fromDiffAway = 0;
  for (let d = 1; d <= m.maxGoals; d++) fromDiffHome += diffMarginal[d + m.maxGoals];
  for (let d = -m.maxGoals; d <= -1; d++) fromDiffAway += diffMarginal[d + m.maxGoals];
  check(() => closeTo(fromDiffHome, masses.homeWinProb, 1e-12, "Heimsieg aus der Differenz"));
  check(() => closeTo(fromDiffAway, masses.awayWinProb, 1e-12, "Auswaertssieg aus der Differenz"));
  check(() =>
    closeTo(diffMarginal[m.maxGoals], masses.drawProb, 1e-12, "Differenz 0 ist das Remis")
  );

  // Und die Torsumme gegen die direkte Summation ueber die Zellen.
  let over25 = 0;
  for (let h = 0; h <= m.maxGoals; h++) {
    for (let a = 0; a <= m.maxGoals; a++) {
      if (h + a > 2.5) over25 += scoreProb(m, h, a);
    }
  }
  let over25FromMarginal = 0;
  for (let k = 3; k < totalMarginal.length; k++) over25FromMarginal += totalMarginal[k];
  check(() => closeTo(over25FromMarginal, over25, 1e-12, "Over 2.5 aus der Randverteilung"));
});

section("Preisblatt", () => {
  const rng = mulberry32(1234);

  check(() => closeTo(priceOf(0.5).fairOdds, 2, 1e-12, "50% ist Quote 2.00"));
  check(() => closeTo(priceOf(0.25).fairOdds, 4, 1e-12, "25% ist Quote 4.00"));
  check(() => assert.ok(Number.isFinite(priceOf(0).fairOdds), "p=0 wird gedeckelt, nicht Infinity"));

  for (let trial = 0; trial < 100; trial++) {
    const lambdaHome = 0.2 + rng() * 3.5;
    const lambdaAway = 0.2 + rng() * 3.5;
    const matrix = buildDixonColesMatrix(lambdaHome, lambdaAway);
    const sheet = buildPriceSheet(matrix);

    // Jeder Markt muss auf 1 summieren -- das ist die definierende Eigenschaft einer
    // fairen Quote. Waeren es 1.05, haetten wir versehentlich eine Marge eingebaut und
    // wuerden uns gegen den Buchmacher besser rechnen, als wir sind.
    const o = sheet.outcome;
    assert.ok(
      Math.abs(o.home.prob + o.draw.prob + o.away.prob - 1) < 1e-12,
      `1X2 summiert nicht auf 1: ${o.home.prob + o.draw.prob + o.away.prob}`
    );
    assert.ok(
      Math.abs(sheet.bothTeamsToScore.yes.prob + sheet.bothTeamsToScore.no.prob - 1) < 1e-12,
      "BTTS summiert nicht auf 1"
    );
    for (const t of sheet.totals) {
      assert.ok(Math.abs(t.over.prob + t.under.prob - 1) < 1e-12, `Total ${t.line} summiert nicht auf 1`);
    }
    for (const h of sheet.handicaps) {
      assert.ok(Math.abs(h.home.prob + h.away.prob - 1) < 1e-12, `Handicap ${h.line} summiert nicht auf 1`);
    }

    // Doppelte Chance ist die Summe zweier Ausgaenge, nicht eine eigene Schaetzung.
    assert.ok(
      Math.abs(sheet.doubleChance.homeOrDraw.prob - (o.home.prob + o.draw.prob)) < 1e-12,
      "1X ist nicht die Summe von 1 und X"
    );

    // Monotonie der Leitern. Ohne sie waere die Verteilung in sich widerspruechlich:
    // "ueber 2.5 Tore" kann nicht wahrscheinlicher sein als "ueber 1.5".
    for (let i = 1; i < sheet.totals.length; i++) {
      assert.ok(
        sheet.totals[i].over.prob <= sheet.totals[i - 1].over.prob + 1e-12,
        `Torsummen-Leiter nicht monoton bei ${sheet.totals[i].line}`
      );
    }
    for (let i = 1; i < sheet.handicaps.length; i++) {
      assert.ok(
        sheet.handicaps[i].home.prob >= sheet.handicaps[i - 1].home.prob - 1e-12,
        `Handicap-Leiter nicht monoton bei ${sheet.handicaps[i].line}`
      );
    }

    // Handicap -0.5 ist definitionsgemaess der reine Heimsieg, +0.5 die doppelte Chance
    // 1X. Faellt das auseinander, ist die Vorzeichenkonvention der Linie verdreht -- und
    // das waere ein Fehler, den keine Aggregatzahl je zeigen wuerde.
    const minusHalf = sheet.handicaps.find((h) => h.line === -0.5)!;
    const plusHalf = sheet.handicaps.find((h) => h.line === 0.5)!;
    assert.ok(Math.abs(minusHalf.home.prob - o.home.prob) < 1e-12, "AH -0.5 != Heimsieg");
    assert.ok(
      Math.abs(plusHalf.home.prob - (o.home.prob + o.draw.prob)) < 1e-12,
      "AH +0.5 != Doppelte Chance 1X"
    );

    // Correct Score: die gelistete Masse plus der Rest ist die ganze Verteilung, und die
    // Liste ist absteigend sortiert.
    const listed = sheet.correctScore.reduce((sum, c) => sum + c.price.prob, 0);
    assert.ok(
      Math.abs(listed + sheet.correctScoreOther.prob - 1) < 1e-12,
      "Correct Score plus Rest ergibt nicht 1"
    );
    for (let i = 1; i < sheet.correctScore.length; i++) {
      assert.ok(
        sheet.correctScore[i].price.prob <= sheet.correctScore[i - 1].price.prob + 1e-15,
        "Correct-Score-Liste nicht absteigend"
      );
    }
    assert.equal(sheet.correctScore[0].score, argmaxCell(matrix), "Spitzenreiter != Argmax-Zelle");
  }
  countChecks(100 * 10);

  // BTTS ueber die Randzeilen, nicht ueber die Unabhaengigkeitsannahme: bei rho != 0
  // muessen sich die beiden Wege unterscheiden, sonst wird die Dixon-Coles-Korrektur
  // in genau den Zellen ignoriert, fuer die es sie gibt.
  const correlated = buildDixonColesMatrix(1.5, 1.2, { rho: -0.15 });
  const sheet = buildPriceSheet(correlated);
  const naive = (1 - Math.exp(-1.5)) * (1 - Math.exp(-1.2));
  check(() =>
    assert.ok(
      Math.abs(sheet.bothTeamsToScore.yes.prob - naive) > 1e-4,
      "BTTS darf nicht die naive Unabhaengigkeitsformel sein"
    )
  );
});

section("xG-Form == Referenzimplementierung", () => {
  // computeXgForm wurde von linearen Scans auf vorberechnete, binaer durchsuchte Indizes
  // umgestellt. Gerundete Backtest-Prozente beweisen nicht, dass sich nichts geaendert hat --
  // ein Off-by-one im Formfenster kann einzelne Vorhersagen kippen, ohne die erste
  // Nachkommastelle zu bewegen. Deshalb hier der direkte Vergleich gegen die alte Logik,
  // Zeichen fuer Zeichen nachgebaut.
  interface XgMatch {
    date: string;
    homeTeam: string;
    awayTeam: string;
    homeXG: number;
    awayXG: number;
  }

  const raw = readFileSync(join(process.cwd(), "data", "xg_bundesliga.json"), "utf-8");
  const xgMatches: XgMatch[] = JSON.parse(raw);
  const sortedXg = [...xgMatches].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );
  const ownMatches = loadAllMatches();

  function referenceGamesPlayed(ourTeamName: string, beforeDate: Date): number {
    const season = deriveSeasonFromDate(beforeDate);
    return ownMatches.filter(
      (m) =>
        m.season === season &&
        (m.homeTeam === ourTeamName || m.awayTeam === ourTeamName) &&
        parseMatchDate(m.date) < beforeDate
    ).length;
  }

  function referenceXgForm(ourTeamName: string, beforeDate: Date): number {
    const understatName = OUR_NAME_TO_UNDERSTAT[ourTeamName];
    if (!understatName) return 0;

    const n = Math.min(referenceGamesPlayed(ourTeamName, beforeDate), XG_FORM_WINDOW);
    if (n === 0) return 0;

    const teamMatches = sortedXg.filter(
      (m) =>
        (m.homeTeam === understatName || m.awayTeam === understatName) &&
        new Date(m.date) < beforeDate
    );
    const recent = teamMatches.slice(-n);
    if (recent.length === 0) return 0;

    const totalXgDiff = recent.reduce((sum, m) => {
      const isHome = m.homeTeam === understatName;
      const xgFor = isHome ? m.homeXG : m.awayXG;
      const xgAgainst = isHome ? m.awayXG : m.homeXG;
      return sum + (xgFor - xgAgainst);
    }, 0);

    return totalXgDiff / recent.length;
  }

  // Stichprobe ueber die gesamte Historie -- die Referenz ist O(n) pro Aufruf, ein
  // Vollvergleich wuerde `npm run check` unbenutzbar langsam machen.
  const SAMPLE_STRIDE = 8;
  let compared = 0;
  let nonZero = 0;

  for (let i = 0; i < ownMatches.length; i += SAMPLE_STRIDE) {
    const m = ownMatches[i];
    const date = parseMatchDate(m.date);
    for (const team of [m.homeTeam, m.awayTeam]) {
      const expected = referenceXgForm(team, date);
      const actual = computeXgForm(team, date);
      assert.equal(
        actual,
        expected,
        `xG-Form weicht ab fuer ${team} vor ${m.date}: ${actual} statt ${expected}`
      );
      compared++;
      if (expected !== 0) nonZero++;
    }
  }

  countChecks(compared);

  // Ohne diese Absicherung koennte die Referenz durchweg 0 liefern und der Vergleich
  // waere wertlos.
  check(() => assert.ok(compared > 500, `zu wenige Vergleiche: ${compared}`));
  check(() =>
    assert.ok(nonZero > compared * 0.5, `zu wenige Formwerte ungleich 0: ${nonZero}/${compared}`)
  );

  // Die Abweichungsvariante muss den Teamstaerke-Anteil herausnehmen: gemittelt ueber
  // viele Spiele muss sie je Team deutlich naeher an 0 liegen als die rohe xG-Differenz.
  // Genau das ist ihr Zweck -- ein Team, das spielt wie immer, hat keine "Form".
  const rawByTeam = new Map<string, number[]>();
  const residualByTeam = new Map<string, number[]>();

  for (let i = 0; i < ownMatches.length; i += 3) {
    const m = ownMatches[i];
    const date = parseMatchDate(m.date);
    for (const team of [m.homeTeam, m.awayTeam]) {
      const raw = computeXgForm(team, date);
      const residual = computeXgFormResidual(team, date);
      if (raw === 0 && residual === 0) continue;
      (rawByTeam.get(team) ?? rawByTeam.set(team, []).get(team)!).push(raw);
      (residualByTeam.get(team) ?? residualByTeam.set(team, []).get(team)!).push(residual);
    }
  }

  function meanAbsTeamMean(byTeam: Map<string, number[]>): number {
    const means: number[] = [];
    for (const values of byTeam.values()) {
      if (values.length < 30) continue;
      means.push(Math.abs(values.reduce((s, v) => s + v, 0) / values.length));
    }
    return means.reduce((s, v) => s + v, 0) / means.length;
  }

  const rawBias = meanAbsTeamMean(rawByTeam);
  const residualBias = meanAbsTeamMean(residualByTeam);

  check(() =>
    assert.ok(
      residualBias < rawBias * 0.5,
      `Abweichungsvariante muss den Staerkeanteil entfernen: ${residualBias.toFixed(3)} vs ${rawBias.toFixed(3)}`
    )
  );
  check(() => assert.ok(rawBias > 0.2, `rohe Form traegt erwartungsgemaess Staerke: ${rawBias.toFixed(3)}`));

  // Jede Mannschaft der laufenden Saison braucht eine Understat-Zuordnung.
  //
  // computeXgForm steigt bei fehlender Zuordnung mit `return 0` aus -- kein Fehler, keine
  // Warnung, nur dauerhaft keine Form. Genau das passierte Elversberg als Aufsteiger: alle
  // 17 anderen Mannschaften hatten eine Formkurve, eine hatte still keine, und keine der
  // 4400 Pruefungen sah es. Ein Aufsteiger kommt jede Saison dazu, der Fehler also auch.
  //
  // Bewusst nur die LAUFENDE Saison: historische Namen ohne Zuordnung sind harmlos, weil
  // fuer diese Mannschaften nichts mehr vorhergesagt wird.
  const currentSeason = [...new Set(loadAllMatches().map((m) => m.season))].sort().pop()!;
  const currentTeams = new Set<string>();
  for (const m of loadAllMatches().filter((m) => m.season === currentSeason)) {
    currentTeams.add(m.homeTeam);
    currentTeams.add(m.awayTeam);
  }
  for (const team of [...currentTeams].sort()) {
    check(() =>
      assert.ok(
        OUR_NAME_TO_UNDERSTAT[team],
        `${team} (Saison ${currentSeason}) fehlt in OUR_NAME_TO_UNDERSTAT -- ` +
          `die Formkurve dieser Mannschaft waere dauerhaft 0`
      )
    );
  }

  // Ein Eintrag allein reicht nicht: auch der WERT muss in den xG-Daten vorkommen. Ein
  // Tippfehler rechts ("Elversburg") ist ein Eintrag, computeXgForm findet unter dem Namen
  // aber nichts und steigt genauso still mit 0 aus wie ohne Eintrag.
  //
  // Erst geprueft, wenn der xG-Feed die laufende Saison ueberhaupt fuehrt. Ein Aufsteiger
  // hat bei Understat keine Vorgeschichte, sein Name erscheint erst mit dem ersten Spiel --
  // vorher waere jede Pruefung rot, ohne dass etwas falsch ist.
  const xgRows = JSON.parse(readFileSync(join(process.cwd(), "data", "xg_bundesliga.json"), "utf-8")) as {
    season: string;
    homeTeam: string;
    awayTeam: string;
  }[];
  if (xgRows.some((r) => r.season === currentSeason)) {
    const xgNames = new Set(xgRows.flatMap((r) => [r.homeTeam, r.awayTeam]));
    for (const team of [...currentTeams].sort()) {
      const mapped = OUR_NAME_TO_UNDERSTAT[team];
      if (!mapped) continue;
      check(() =>
        assert.ok(
          xgNames.has(mapped),
          `${team} ist auf "${mapped}" abgebildet, aber unter diesem Namen stehen keine ` +
            `xG-Daten -- die Formkurve waere dauerhaft 0`
        )
      );
    }
  }
});

section("Gewichteter Fit und xG-Ziel", () => {
  const matches = loadAllMatches().filter((m) => m.season === "2022");
  const avgHome = matches.reduce((s, m) => s + m.homeGoals, 0) / matches.length;
  const avgAway = matches.reduce((s, m) => s + m.awayGoals, 0) / matches.length;

  const plain = fitPoissonModel(matches, avgHome, avgAway);
  const uniform = fitPoissonModel(matches, avgHome, avgAway, {
    weights: new Float64Array(matches.length).fill(1),
  });

  // Gleichgewichtung muss exakt dasselbe liefern wie gar keine Gewichtung, sonst ist der
  // gewichtete Pfad nicht dieselbe Rechnung.
  for (const [team, strength] of plain.teams) {
    const other = uniform.teams.get(team)!;
    assert.ok(Math.abs(strength.attack - other.attack) < 1e-12, `attack ${team}`);
    assert.ok(Math.abs(strength.defense - other.defense) < 1e-12, `defense ${team}`);
  }
  countChecks(plain.teams.size * 2);

  // Ein konstanter Gewichtsfaktor darf ebenfalls nichts aendern -- die geschlossene Form
  // ist ein Quotient, gemeinsame Faktoren kuerzen sich heraus.
  const scaled = fitPoissonModel(matches, avgHome, avgAway, {
    weights: new Float64Array(matches.length).fill(3.7),
  });
  for (const [team, strength] of plain.teams) {
    const other = scaled.teams.get(team)!;
    assert.ok(Math.abs(strength.attack - other.attack) < 1e-10, `skaliert attack ${team}`);
  }
  countChecks(plain.teams.size);

  // MLE-Identitaet: bei k = 0 muss die Summe der erwarteten Tore je Team exakt der
  // Summe der tatsaechlichen entsprechen. Das ist eine exakte Eigenschaft des Optimums
  // und faengt jeden Indexfehler sofort.
  const expectedFor = new Map<string, number>();
  const actualFor = new Map<string, number>();
  for (const m of matches) {
    const h = plain.teams.get(m.homeTeam)!;
    const a = plain.teams.get(m.awayTeam)!;
    const lambdaHome = avgHome * Math.exp(h.attack) * Math.exp(a.defense);
    const lambdaAway = avgAway * Math.exp(a.attack) * Math.exp(h.defense);
    expectedFor.set(m.homeTeam, (expectedFor.get(m.homeTeam) ?? 0) + lambdaHome);
    expectedFor.set(m.awayTeam, (expectedFor.get(m.awayTeam) ?? 0) + lambdaAway);
    actualFor.set(m.homeTeam, (actualFor.get(m.homeTeam) ?? 0) + m.homeGoals);
    actualFor.set(m.awayTeam, (actualFor.get(m.awayTeam) ?? 0) + m.awayGoals);
  }
  for (const [team, expected] of expectedFor) {
    assert.ok(
      Math.abs(expected - actualFor.get(team)!) < 1e-6,
      `MLE-Identitaet verletzt fuer ${team}: ${expected} statt ${actualFor.get(team)}`
    );
  }
  countChecks(expectedFor.size);

  check(() => assert.ok(plain.diagnostics.converged, "Fit konvergiert"));
  check(() => assert.ok(plain.diagnostics.sweeps < 200, `Sweeps: ${plain.diagnostics.sweeps}`));

  // Zeitgewichte: monoton fallend mit dem Alter, und nach genau einer Halbwertszeit halb
  // so gross.
  const weights = exponentialTimeWeights(matches, 180);
  check(() => assert.ok(Math.max(...weights) <= 1 + 1e-12, "Gewichte hoechstens 1"));
  check(() => assert.ok(Math.min(...weights) > 0, "Gewichte positiv"));

  const sorted = [...matches].map((m, i) => ({ t: parseMatchDate(m.date).getTime(), w: weights[i] }));
  sorted.sort((a, b) => a.t - b.t);
  for (let i = 1; i < sorted.length; i++) {
    assert.ok(sorted[i].w >= sorted[i - 1].w - 1e-12, "juengere Spiele duerfen nicht leichter wiegen");
  }
  countChecks(sorted.length - 1);

  // Nach genau einer Halbwertszeit muss das Gewicht auf die Haelfte fallen.
  // Toleranz 2e-3 statt 1e-6, weil parseMatchDate auf lokale Mitternacht abbildet und
  // eine Zeitumstellung im Zeitraum das Alter um eine Stunde verschiebt -- bei 180 Tagen
  // sind das rund 1.6e-4 relativ. Die geprüfte Eigenschaft ist davon unberuehrt.
  const newest = Math.max(...matches.map((m) => parseMatchDate(m.date).getTime()));
  const halfLifeAgo = new Date(newest);
  halfLifeAgo.setDate(halfLifeAgo.getDate() - 180);
  const asCsvDate = `${String(halfLifeAgo.getDate()).padStart(2, "0")}/${String(halfLifeAgo.getMonth() + 1).padStart(2, "0")}/${halfLifeAgo.getFullYear()}`;
  const single = exponentialTimeWeights([{ ...matches[0], date: asCsvDate }], 180, new Date(newest));
  check(() => closeTo(single[0], 0.5, 2e-3, "nach einer Halbwertszeit rund 0.5"));

  // xG-Abdeckung: ist sie luecken haft, verwaessert der xG-Fit still zum Tor-Fit.
  let covered = 0;
  for (const m of matches) {
    if (lookupMatchXg(m.homeTeam, m.awayTeam, parseMatchDate(m.date))) covered++;
  }
  check(() =>
    assert.ok(
      covered / matches.length > 0.95,
      `xG-Abdeckung zu gering: ${covered}/${matches.length}`
    )
  );

  // xG-Fit muss andere Staerken liefern als der Tor-Fit -- sonst greift das Ziel nicht.
  const xgFit = fitPoissonModel(matches, avgHome, avgAway, { target: "xg" });
  let maxDiff = 0;
  for (const [team, strength] of plain.teams) {
    maxDiff = Math.max(maxDiff, Math.abs(strength.attack - xgFit.teams.get(team)!.attack));
  }
  check(() => assert.ok(maxDiff > 0.02, `xG-Ziel aendert die Staerken kaum: ${maxDiff}`));

  // Blend mit Anteil 1.0 fuer echte Tore muss dem Tor-Fit entsprechen.
  const blendAllGoals = fitPoissonModel(matches, avgHome, avgAway, {
    target: "blend",
    xgBlendWeight: 1,
  });
  for (const [team, strength] of plain.teams) {
    assert.ok(
      Math.abs(strength.attack - blendAllGoals.teams.get(team)!.attack) < 1e-12,
      `Blend mit 100% Toren muss dem Tor-Fit entsprechen (${team})`
    );
  }
  countChecks(plain.teams.size);
});

// Der Abschnitt, der am 2026-09-10 gefehlt hat.
//
// Die Tipps zu Spieltag 3 waren offen kaputt -- 0:0 mit 86 Prozent, ein haeufigstes
// Ergebnis von 10:0, Torerwartungen ueber 20000 -- und KEINE der 4400 Pruefungen sprang
// an. Der Grund ist lehrreich: alles hier prueft Bausteine gegen Referenzrechnungen, und
// jeder Baustein war fuer sich in Ordnung. Kaputt war erst ihr Zusammenspiel auf den
// ECHTEN Daten von heute, und darauf schaute nichts.
//
// Auch der Backtest konnte es nicht sehen. buildContexts trainiert ausschliesslich auf
// Saisons VOR der Testsaison; die juengste Trainingssaison ist dort also immer fertig.
// Der Fehler brauchte aber genau das Gegenteil -- eine ANGEFANGENE Saison in den
// Trainingsdaten -- und diese Lage kommt in keinem Backtest der Welt vor, sie kommt nur
// jeden Samstag vor.
//
// Deshalb prueft dieser Abschnitt keine Formel, sondern das fertige Produkt: die
// Torerwartungen, die fuer den naechsten Spieltag wirklich herauskommen. Die Schranken
// sind bewusst weit -- sie sollen kein Modell bewerten, sondern nur das Unsinnige
// abfangen. Zum Vergleich: das hoechste je in der Bundesliga plausible Lambda liegt bei
// gut 4 (Bayern gegen einen Aufsteiger), das niedrigste bei etwa 0.4.
section("Torerwartungen des naechsten Spieltags sind plausibel", () => {
  const fixtures: { homeTeam: string; awayTeam: string; date: string; matchday: number }[] =
    JSON.parse(readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8"));

  // Dieselbe Auswahl wie in der Produktion: der Abschnitt laeuft in der Nachbereitung auf
  // einem Runner in UTC, und new Date() laese die zonenlosen Anstosszeiten dort zwei
  // Stunden daneben.
  const nextMatchday = nextMatchdayOf(fixtures);

  if (nextMatchday == null) return;

  // Gerechnet mit der Pipeline, die diesen Spieltag live rechnet (ab Spieltag 11 der
  // Kandidat, src/model/livePipeline.ts) -- geprueft wird das Produkt, das dasteht.
  const pipeline = livePipelineFor(nextMatchday);
  const model = liveModelFor(pipeline);

  // Nichtkonvergenz wirft inzwischen in fitLeagueModel; hier steht es trotzdem noch
  // einmal ausdruecklich, weil ein halbfertiger Fit die eine Ursache ist, die alle
  // folgenden Zahlen gleichzeitig verdirbt.
  check(() => assert.ok(model.diagnostics?.converged, "Produktiver Fit konvergiert"));

  // Die Schranken gelten fuer die BASIS-Torerwartung, also attack/defense aus dem Fit ohne
  // Formkurve. Dort sitzen die Fehler, fuer die dieser Abschnitt gebaut ist (kaputter Fit,
  // angefangene Saison, Lambdas ueber 20000).
  //
  // Bis zum 18.11.2026 galt [0.25, 6] fuer die Torerwartung MIT Form. Dann lag Bayern vor
  // Spieltag 10 bei einer Form von +3,20 (xG-Differenz +4,20 / +2,27 / +3,15), und aus
  // 3,61 Basis wurden 6,84. Das ist kein Defekt, sondern die bekannte, ungeklammerte
  // Formkurve (VERBESSERUNGEN.md, Punkte 1 und 6), und die ist bis Saisonende eingefroren.
  // Ein dauerhaft roter Check haette jeden echten Fehler dahinter verdeckt. Deshalb:
  //   - Basis hart gegen [0.25, 6],
  //   - die Form hart gegen ihren eigenen Rahmen (historisches Maximum einer Dreierform
  //     seit 2015: 4,43; darueber ist eher der xG-Feed kaputt als das Team in Form),
  //   - die Torerwartung mit Form hart nur noch gegen das numerisch Unbrauchbare, und
  //     zwischen 6 und 8 laut im Protokoll, mit dem Massenverlust am Matrixrand.
  const MIN_LAMBDA = 0.25;
  const MAX_LAMBDA = 6;
  const MAX_ABS_FORM = 5;
  const MIN_FORM_LAMBDA = 0.1;
  const MAX_FORM_LAMBDA = 8;

  // Wahrscheinlichkeit, die eine Poisson-Verteilung oberhalb von maxGoals hat -- also
  // ausserhalb der Ergebnismatrix liegt.
  const massBeyond = (lambda: number, maxGoals: number): number => {
    let term = Math.exp(-lambda);
    let cdf = term;
    for (let k = 1; k <= maxGoals; k++) {
      term *= lambda / k;
      cdf += term;
    }
    return 1 - cdf;
  };

  for (const fixture of fixtures.filter((f) => f.matchday === nextMatchday)) {
    const matchDate = parseKickoff(fixture.date);
    const homeForm = computeXgForm(fixture.homeTeam, matchDate);
    const awayForm = computeXgForm(fixture.awayTeam, matchDate);
    const base = predictPipeline({ ...pipeline.options, model, homeTeam: fixture.homeTeam, awayTeam: fixture.awayTeam });
    const out = predictPipeline({ ...pipeline.options, model, homeTeam: fixture.homeTeam, awayTeam: fixture.awayTeam, homeForm, awayForm });

    const pairing = `${fixture.homeTeam} vs ${fixture.awayTeam}`;
    for (const [side, baseLambda, form, lambda] of [
      ["Heim", base.lambdaHome, homeForm, out.lambdaHome],
      ["Auswaerts", base.lambdaAway, awayForm, out.lambdaAway],
    ] as [string, number, number, number][]) {
      check(() =>
        assert.ok(
          Number.isFinite(baseLambda) && baseLambda >= MIN_LAMBDA && baseLambda <= MAX_LAMBDA,
          `${pairing}: ${side}-Torerwartung ohne Form ${baseLambda.toFixed(3)} liegt ausserhalb ` +
            `[${MIN_LAMBDA}, ${MAX_LAMBDA}]`
        )
      );
      check(() =>
        assert.ok(
          Number.isFinite(form) && Math.abs(form) <= MAX_ABS_FORM,
          `${pairing}: ${side}-Form ${form.toFixed(3)} liegt ausserhalb [-${MAX_ABS_FORM}, ${MAX_ABS_FORM}] -- ` +
            `xG-Feed pruefen (doppelte oder verrutschte Eintraege?)`
        )
      );
      check(() =>
        assert.ok(
          Number.isFinite(lambda) && lambda >= MIN_FORM_LAMBDA && lambda <= MAX_FORM_LAMBDA,
          `${pairing}: ${side}-Torerwartung mit Form ${lambda.toFixed(3)} liegt ausserhalb ` +
            `[${MIN_FORM_LAMBDA}, ${MAX_FORM_LAMBDA}]`
        )
      );
      if (lambda > MAX_LAMBDA) {
        const lost = massBeyond(lambda, out.matrix.maxGoals);
        console.log(
          `  ! ${pairing}: ${side}-Torerwartung ${baseLambda.toFixed(2)} -> ${lambda.toFixed(2)} ` +
            `durch Form ${form >= 0 ? "+" : ""}${form.toFixed(2)} (ungeklammert, eingefroren -- ` +
            `VERBESSERUNGEN.md Punkt 6). ${(lost * 100).toFixed(1)}% der Masse liegen jenseits ` +
            `von ${out.matrix.maxGoals} Toren.`
        );
      }
    }

    // Gueltigkeitsgrenze von Dixon-Coles (VERBESSERUNGEN.md, Punkt 20): ab λ = 1/|ρ| = 6,67
    // wird 0:1 bzw. 1:0 negativ. Gerechnet wird hier ohne Spielkontext, der die
    // Torerwartung noch um bis zu e^0,15 (+16 %) heben darf -- deshalb die erste Zeile schon
    // ab 5,74. Laut statt hart aus demselben Grund wie oben: die Ursache ist die
    // eingefrorene Form.
    const dcLimit = 1 / Math.abs(DEFAULT_RHO);
    const llmHeadroom = Math.exp(DEFAULT_LLM_MAX_LOG_ADJUSTMENT);
    for (const [side, lambda] of [
      ["Heim", out.lambdaHome],
      ["Auswaerts", out.lambdaAway],
    ] as [string, number][]) {
      if (lambda * llmHeadroom >= dcLimit) {
        console.log(
          `  ! ${pairing}: ${side}-Torerwartung ${lambda.toFixed(2)}, mit Spielkontext bis ` +
            `${(lambda * llmHeadroom).toFixed(2)}. Ab ${dcLimit.toFixed(2)} wird Dixon-Coles ungueltig ` +
            `(VERBESSERUNGEN.md Punkt 20).`
        );
      }
    }
    const negativeCells = [...out.matrix.cells].filter((c) => c < 0).length;
    if (negativeCells > 0) {
      console.log(
        `  ! ${pairing}: ${negativeCells} Ergebniszelle(n) mit negativer Wahrscheinlichkeit -- ` +
          `Dixon-Coles ungueltig, echter Fehler im Sinne von SAISONBETRIEB.md (VERBESSERUNGEN.md Punkt 20).`
      );
    }

    // Zweite, unabhaengige Schranke: keine einzelne Ergebniszelle darf den Spieltag
    // dominieren. Das faengt Faelle, in denen beide Lambdas fuer sich im Rahmen liegen,
    // die Verteilung aber trotzdem auf einen Punkt zusammengefallen ist -- 0:0 mit 86
    // Prozent war genau das.
    const topCell = Math.max(...out.matrix.cells);
    check(() =>
      assert.ok(
        topCell < 0.35,
        `${pairing}: wahrscheinlichstes Ergebnis hat ${(topCell * 100).toFixed(1)}% -- ` +
          `die Verteilung ist kollabiert`
      )
    );
  }
});

section("Ridge-Ziele sind ohne Angabe inert", () => {
  // ridgeTargets kam am 18.11.2026 fuer den Messlauf zu Punkt 15 in den eingefrorenen Fit
  // (MESSLAUF.md). Produktiv setzt sie niemand. Diese Pruefung haelt fest, dass sie ohne
  // Angabe UND mit Ziel 0 exakt denselben Fit liefert -- sonst haette der Messlauf den
  // Freeze still gebrochen.
  const season = loadAllMatches().filter((m) => m.season === "2022");
  const avgH = season.reduce((s, m) => s + m.homeGoals, 0) / season.length;
  const avgA = season.reduce((s, m) => s + m.awayGoals, 0) / season.length;
  const team = season[0].homeTeam;
  const fit = (ridgeTargets?: Map<string, { attack: number; defense: number }>) =>
    fitPoissonModel(season, avgH, avgA, { ridgePseudoMatches: 8, ridgeTargets }).teams;
  const plain = fit();
  const zero = fit(new Map([[team, { attack: 0, defense: 0 }]]));
  check(() => assert.deepEqual([...zero.entries()], [...plain.entries()], "Ziel 0 ist bitgleich mit ohne Ziel"));
  check(() => assert.deepEqual([...fit(new Map()).entries()], [...plain.entries()], "leere Map ist bitgleich"));
  // Gegenprobe: ein schwaches Ziel zieht das Team tatsaechlich dorthin.
  const weak = fit(new Map([[team, { attack: -0.5, defense: 0.5 }]]));
  check(() => assert.ok(weak.get(team)!.attack < plain.get(team)!.attack, "Angriff sinkt Richtung Ziel"));
  check(() => assert.ok(weak.get(team)!.defense > plain.get(team)!.defense, "Abwehr steigt Richtung Ziel"));
});

section("Kalibrierungstemperatur", () => {
  // Sie greift auf der Matrix, nicht auf drei Zahlen daneben. Was dabei erhalten bleiben
  // MUSS: die Normierung, die Reihenfolge der drei Ausgaenge und die Form innerhalb einer
  // Tendenz. Bricht eines davon, ist nicht die Kalibrierung schlecht, sondern das Preisblatt
  // widerspruechlich -- und das faellt in der UI zuerst am exakten Ergebnis auf.
  function matrixOf(lh: number, la: number) {
    return buildDixonColesMatrix(lh, la);
  }
  function sumOf(m: ReturnType<typeof matrixOf>) {
    let total = 0;
    for (let i = 0; i < m.cells.length; i++) total += m.cells[i];
    return total;
  }

  // T = 1 ist ein exakter Nulldurchgang, kein "fast gleich".
  const untouched = matrixOf(1.7, 1.1);
  const copy = Float64Array.from(untouched.cells);
  applyOutcomeTemperature(untouched, 1.0);
  check(() => assert.deepEqual(Array.from(untouched.cells), Array.from(copy), "T = 1 aendert nichts"));

  for (const [lh, la] of [
    [2.1, 0.9],
    [1.7, 1.1],
    [1.35, 1.35],
    [0.8, 2.2],
  ]) {
    const m = matrixOf(lh, la);
    const before = outcomeMasses(m);
    const shapeBefore = scoreProb(m, 3, 1) / scoreProb(m, 2, 0); // beide im Heimsieg-Block
    applyOutcomeTemperature(m, 1.2);
    const after = outcomeMasses(m);
    const shapeAfter = scoreProb(m, 3, 1) / scoreProb(m, 2, 0);

    check(() => closeTo(sumOf(m), 1, 1e-9, "Matrix bleibt normiert"));
    check(() => closeTo(shapeAfter, shapeBefore, 1e-9, "Form innerhalb der Tendenz unveraendert"));
    // T > 1 zieht zur Gleichverteilung: jede Masse rueckt naeher an ein Drittel.
    const closer = (a: number, b: number) => Math.abs(a - 1 / 3) <= Math.abs(b - 1 / 3) + 1e-12;
    check(() => assert.ok(closer(after.homeWinProb, before.homeWinProb), "Heim rueckt zur Mitte"));
    check(() => assert.ok(closer(after.awayWinProb, before.awayWinProb), "Auswaerts rueckt zur Mitte"));
    // Sie darf Abstaende verkleinern, aber nie die Rangfolge drehen: p^(1/T) ist streng
    // monoton in p. Paare, die vorher praktisch gleichauf lagen, bleiben aussen vor -- bei
    // lambda_heim == lambda_ausw sind Heim- und Auswaertsmasse bis auf die letzte
    // Gleitkommastelle identisch, und welche davon "vorn" liegt, entscheidet dann die
    // Rundung. Das ist keine Eigenschaft der Temperatur, sondern derselbe Muenzwurf, der
    // im Gleichstand ohnehin hinter jedem Tendenz-Etikett steckt.
    const massesOf = (p: typeof before) => [p.homeWinProb, p.drawProb, p.awayWinProb];
    const pairs: [number, number][] = [
      [0, 1],
      [0, 2],
      [1, 2],
    ];
    for (const [i, j] of pairs) {
      const gapBefore = massesOf(before)[i] - massesOf(before)[j];
      const gapAfter = massesOf(after)[i] - massesOf(after)[j];
      if (Math.abs(gapBefore) <= 1e-9) continue;
      check(() =>
        assert.equal(Math.sign(gapAfter), Math.sign(gapBefore), `Rangfolge ${i} zu ${j} haelt`)
      );
    }
  }

  // Gegenrichtung: T < 1 schaerft.
  const sharp = matrixOf(2.1, 0.9);
  const beforeSharp = outcomeMasses(sharp).homeWinProb;
  applyOutcomeTemperature(sharp, 0.8);
  check(() =>
    assert.ok(outcomeMasses(sharp).homeWinProb > beforeSharp, "T < 1 macht ueberzeugter")
  );

  // Unsinnige Eingaben duerfen die Matrix nicht zerstoeren -- lieber nichts tun.
  const robust = matrixOf(1.5, 1.5);
  const robustCopy = Float64Array.from(robust.cells);
  applyOutcomeTemperature(robust, Number.NaN);
  check(() =>
    assert.deepEqual(Array.from(robust.cells), Array.from(robustCopy), "NaN laesst die Matrix in Ruhe")
  );
});
