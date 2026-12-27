// Die Messgeraete: Metriken, Tests, Splits, Walk-forward, Referenzquoten, Mehrliga-Messbasis.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadAllMatches, parseMatchDate, type Match } from "../data/loadMatches";
import { MATCHES_PER_REFIT, buildContexts, buildWalkForwardContexts } from "../eval/backtestCore";
import { LEAGUES, loadLeagueMatches, teamsInSeason, type LeagueCode } from "../data/leagues";
import {
  LEAGUE_DEVELOPMENT_SEASONS,
  assertLeagueSeasons,
  leagueWalkForward,
  shotsOnTargetFormProvider,
} from "../eval/leagueBacktest";
import {
  PRODUCTION_MODEL_OPTIONS,
  buildLeagueModel,
  type LeagueModelOptions,
} from "../model/teamStrength";
import {
  argmaxOutcome,
  binaryBrier,
  binaryLogLoss,
  brierScore,
  logLoss,
  outcomeOf,
  rankedProbabilityScore,
  scoreLogLoss,
  summarize,
  type OutcomeProbs,
  type PerMatchMetrics,
} from "../eval/metrics";
import { mcnemarExact, mulberry32, pairedBootstrap } from "../eval/significance";
import {
  DEFAULT_BENCHMARK,
  benchmarkQuote,
  devigThreeWay,
  devigTwoWay,
  overroundOf,
  type BenchmarkSource,
} from "../eval/benchmarkOdds";
import { accuracyStandardError, seasonsFor } from "../eval/splits";
import { check, closeTo, countChecks, section } from "./harness";

section("Metriken", () => {
  check(() => assert.equal(outcomeOf(2, 1), "H"));
  check(() => assert.equal(outcomeOf(1, 1), "D"));
  check(() => assert.equal(outcomeOf(0, 3), "A"));

  // Tie-Breaking muss der alten Backtest-Logik entsprechen, sonst verschieben sich die
  // historischen Vergleichszahlen.
  check(() => assert.equal(argmaxOutcome({ homeWinProb: 0.5, drawProb: 0.3, awayWinProb: 0.2 }), "H"));
  check(() => assert.equal(argmaxOutcome({ homeWinProb: 0.2, drawProb: 0.5, awayWinProb: 0.3 }), "D"));
  check(() => assert.equal(argmaxOutcome({ homeWinProb: 0.2, drawProb: 0.3, awayWinProb: 0.5 }), "A"));
  check(() =>
    assert.equal(
      argmaxOutcome({ homeWinProb: 0.4, drawProb: 0.4, awayWinProb: 0.2 }),
      "D",
      "Bei Gleichstand H/D gewinnt D (wie bisher)"
    )
  );
  check(() =>
    assert.equal(
      argmaxOutcome({ homeWinProb: 0.2, drawProb: 0.4, awayWinProb: 0.4 }),
      "A",
      "Bei Gleichstand D/A gewinnt A (wie bisher)"
    )
  );

  const perfect: OutcomeProbs = { homeWinProb: 1, drawProb: 0, awayWinProb: 0 };
  const worst: OutcomeProbs = { homeWinProb: 0, drawProb: 0, awayWinProb: 1 };
  const nearMiss: OutcomeProbs = { homeWinProb: 0, drawProb: 1, awayWinProb: 0 };
  const uniform: OutcomeProbs = { homeWinProb: 1 / 3, drawProb: 1 / 3, awayWinProb: 1 / 3 };

  check(() => closeTo(rankedProbabilityScore(perfect, "H"), 0, 1e-12, "RPS perfekt"));
  check(() => closeTo(rankedProbabilityScore(worst, "H"), 1, 1e-12, "RPS maximal falsch"));
  check(() => closeTo(rankedProbabilityScore(uniform, "H"), 5 / 18, 1e-12, "RPS uniform"));

  // Das ist der Grund, warum RPS und nicht Brier optimiert wird: bei einem Heimsieg ist
  // "Unentschieden getippt" naeher dran als "Auswaertssieg getippt". Der RPS sieht das,
  // der Brier-Score nicht -- der bestraft beide Faelle exakt gleich.
  check(() =>
    assert.ok(
      rankedProbabilityScore(nearMiss, "H") < rankedProbabilityScore(worst, "H"),
      "RPS muss die Ordnung H < D < A beruecksichtigen"
    )
  );
  check(() =>
    closeTo(
      brierScore(nearMiss, "H"),
      brierScore(worst, "H"),
      1e-12,
      "Brier kann die beiden Faelle bauartbedingt nicht unterscheiden"
    )
  );

  check(() => closeTo(logLoss(perfect, "H"), 0, 1e-12, "LogLoss perfekt"));
  check(() => closeTo(logLoss(uniform, "H"), Math.log(3), 1e-12, "LogLoss uniform"));
  check(() => assert.ok(logLoss(worst, "H") > 30, "LogLoss bei p=0 wird gedeckelt, nicht Infinity"));
  check(() => assert.ok(Number.isFinite(logLoss(worst, "H"))));

  check(() => closeTo(brierScore(perfect, "H"), 0, 1e-12, "Brier perfekt"));
  check(() => closeTo(brierScore(uniform, "H"), 2 / 3, 1e-12, "Brier uniform"));

  // Zweiwertige Maerkte: dieselben Regeln, eine Dimension.
  check(() => closeTo(binaryLogLoss(1, true), 0, 1e-12, "sicher und richtig"));
  check(() => closeTo(binaryLogLoss(0.5, true), Math.log(2), 1e-12, "Muenzwurf"));
  check(() => closeTo(binaryLogLoss(0.25, false), Math.log(4 / 3), 1e-12, "Gegenseite"));
  check(() => closeTo(binaryBrier(0.7, true), 0.09, 1e-12, "Brier zweiwertig"));
  check(() => closeTo(binaryBrier(0.7, false), 0.49, 1e-12, "Brier Gegenseite"));
  check(() => assert.ok(Number.isFinite(binaryLogLoss(0, true)), "p=0 wird gedeckelt"));

  check(() => closeTo(scoreLogLoss(0.1), Math.log(10), 1e-12, "Correct-Score-LogLoss"));

  // summarize -- jeder Zusatzmarkt bringt seine eigene Fallzahl mit, weil er auf einer
  // Teilmenge der Spiele definiert sein kann.
  const rows: PerMatchMetrics[] = [
    {
      predicted: "H",
      actual: "H",
      rps: 0.1,
      logLoss: 0.5,
      brier: 0.2,
      totals: { logLoss: 0.6, brier: 0.2 },
      handicap: null,
      scoreLogLoss: 2.0,
    },
    {
      predicted: "H",
      actual: "A",
      rps: 0.5,
      logLoss: 1.5,
      brier: 1.0,
      totals: null,
      handicap: { logLoss: 0.8, brier: 0.3 },
      scoreLogLoss: null,
    },
  ];
  const s = summarize(rows);
  check(() => assert.equal(s.n, 2));
  check(() => closeTo(s.tendencyAccuracy, 0.5, 1e-12, "Trefferquote"));
  check(() => closeTo(s.rps, 0.3, 1e-12, "RPS-Mittel"));
  check(() => assert.equal(s.totalsN, 1, "nur eine Zeile hat den Torsummen-Markt"));
  check(() => closeTo(s.totalsLogLoss, 0.6, 1e-12, "und darf nur ueber die gemittelt werden"));
  check(() => assert.equal(s.handicapN, 1));
  check(() => closeTo(s.handicapLogLoss, 0.8, 1e-12, "Handicap-Mittel"));
  check(() => assert.equal(s.scoreN, 1));
  check(() => closeTo(s.scoreLogLoss, 2.0, 1e-12, "Correct-Score-Mittel"));

  check(() => assert.equal(summarize([]).n, 0, "Leere Eingabe darf nicht werfen"));
  check(() => assert.equal(summarize([]).totalsN, 0));
});

section("Signifikanztests", () => {
  // Determinismus und Wertebereich des PRNG.
  const a = mulberry32(42);
  const b = mulberry32(42);
  const drawsA = [a(), a(), a()];
  const drawsB = [b(), b(), b()];
  check(() => assert.deepEqual(drawsA, drawsB, "Gleicher Seed muss gleiche Folge liefern"));
  check(() => assert.ok(drawsA.every((x) => x >= 0 && x < 1), "PRNG-Werte in [0,1)"));
  check(() =>
    assert.notDeepEqual([mulberry32(43)(), mulberry32(44)()], [drawsA[0], drawsA[0]]),
  );

  // Hartkodierte Referenzwerte: faengt eine versehentliche Aenderung am PRNG, die sonst
  // still alle bisherigen Bootstrap-Ergebnisse unvergleichbar machen wuerde.
  check(() => closeTo(drawsA[0], 0.6011037519201636, 1e-15, "mulberry32(42) Ziehung 1"));
  check(() => closeTo(drawsA[1], 0.44829055899754167, 1e-15, "mulberry32(42) Ziehung 2"));
  check(() => closeTo(drawsA[2], 0.8524657934904099, 1e-15, "mulberry32(42) Ziehung 3"));

  // McNemar
  check(() => assert.equal(mcnemarExact(0, 0).pValue, 1, "Keine Abweichungen -> p = 1"));
  check(() => closeTo(mcnemarExact(10, 0).pValue, 0.001953125, 1e-12, "10:0 = 2 * 0.5^10"));
  check(() => closeTo(mcnemarExact(0, 10).pValue, 0.001953125, 1e-12, "Symmetrie"));
  check(() =>
    closeTo(mcnemarExact(7, 3).pValue, mcnemarExact(3, 7).pValue, 1e-15, "p(b,c) === p(c,b)")
  );
  check(() => assert.equal(mcnemarExact(5, 5).pValue, 1, "Perfekt symmetrisch -> p = 1"));
  check(() => assert.ok(mcnemarExact(1, 1).pValue <= 1, "p darf nie ueber 1 laufen"));
  // Log-Raum-Akkumulation: mit naiven Binomialkoeffizienten wuerde C(600,300) ueberlaufen.
  check(() => assert.ok(Number.isFinite(mcnemarExact(300, 300).pValue)));
  check(() => assert.equal(mcnemarExact(300, 300).pValue, 1));
  check(() => assert.ok(mcnemarExact(340, 260).pValue < 0.01, "Klarer Unterschied bei n=600"));

  // Bootstrap
  const zero = pairedBootstrap(new Array(200).fill(0), { iterations: 500 });
  check(() => assert.equal(zero.meanDiff, 0));
  check(() => assert.equal(zero.ciLow, 0));
  check(() => assert.equal(zero.ciHigh, 0));
  check(() =>
    assert.equal(zero.pValue, 1, "Identische Varianten muessen p = 1 liefern, nicht p = 0")
  );

  const strong = pairedBootstrap(new Array(200).fill(1), { iterations: 500 });
  check(() => closeTo(strong.meanDiff, 1, 1e-12, "Konstante Differenz"));
  check(() => assert.equal(strong.pValue, 0, "Konstant positiver Effekt -> p = 0"));

  const mixedRandom = mulberry32(7);
  const noise = Array.from({ length: 500 }, () => mixedRandom() - 0.5);
  const noiseResult = pairedBootstrap(noise, { iterations: 2000 });
  check(() => assert.ok(noiseResult.pValue > 0.05, "Reines Rauschen darf nicht signifikant sein"));
  check(() => assert.ok(noiseResult.ciLow < 0 && noiseResult.ciHigh > 0, "CI muss 0 enthalten"));

  const repeat1 = pairedBootstrap(noise, { iterations: 2000 });
  check(() =>
    assert.deepEqual(
      [repeat1.ciLow, repeat1.ciHigh, repeat1.pValue],
      [noiseResult.ciLow, noiseResult.ciHigh, noiseResult.pValue],
      "Gleicher Seed -> reproduzierbares Ergebnis"
    )
  );

  const empty = pairedBootstrap([], { iterations: 100 });
  check(() => assert.equal(empty.pValue, 1, "Leere Eingabe darf nicht werfen"));
  check(() => assert.equal(empty.n, 0));
});

section("Splits", () => {
  check(() => assert.equal(seasonsFor("validation").length, 5));
  check(() => assert.equal(seasonsFor("test").length, 3));
  check(() => assert.equal(seasonsFor("all").length, 8));
  check(() =>
    assert.equal(
      seasonsFor("validation").filter((s) => seasonsFor("test").includes(s)).length,
      0,
      "Validation und Test duerfen sich nicht ueberlappen"
    )
  );
  check(() =>
    assert.deepEqual(
      seasonsFor("all"),
      [...seasonsFor("validation"), ...seasonsFor("test")],
      "all = validation + test"
    )
  );

  // Die Zahl, die diesem ganzen Umbau zugrunde liegt.
  check(() =>
    closeTo(accuracyStandardError(2448), 0.0101, 5e-5, "SE der Trefferquote bei n=2448 ~ 1.01pp")
  );
  check(() =>
    closeTo(accuracyStandardError(918), 0.0165, 5e-5, "SE der Trefferquote bei n=918 ~ 1.65pp")
  );
});

// Der Walk-forward-Aufbau. Geprueft wird die eine Eigenschaft, an der alles haengt: dass
// kein Spiel in den Fit einfliesst, das zum Zeitpunkt der Vorhersage noch nicht gespielt
// war. Ohne sie waere jede Zahl daraus zu gut und niemand saehe es -- ein Leck sieht
// naemlich exakt aus wie ein besseres Modell.
section("Walk-forward leckt keine Zukunft", () => {
  const seasons = ["2022"];
  const all = loadAllMatches();

  // Statt in die Funktion hineinzuschauen wird der Modellbau abgefangen: jeder Fit meldet,
  // welches das SPAETESTE Spiel in seinen Trainingsdaten war. Danach muss fuer jede
  // Vorhersage gelten, dass dieses Spiel vor ihrem Anpfiff lag.
  const fits: { latestTrainTime: number; teams: number }[] = [];
  const spy = (matches: Match[], options: LeagueModelOptions) => {
    const times = matches.map((m) => parseMatchDate(m.date).getTime());
    fits.push({ latestTrainTime: Math.max(...times), teams: new Set(matches.map((m) => m.homeTeam)).size });
    return buildLeagueModel(matches, options);
  };

  const contexts = buildWalkForwardContexts(
    seasons,
    PRODUCTION_MODEL_OPTIONS,
    all,
    spy,
    DEFAULT_BENCHMARK
  );

  const season = contexts[0];
  check(() => assert.equal(season.contexts.length, 306, "alle 306 Spiele der Saison bewertet"));
  check(() => assert.equal(fits.length, 34, "34 Refits, also einer je Spieltag"));

  // Kein Spiel darf doppelt oder gar nicht vorkommen -- beim Blocken passiert genau das
  // leicht, und beides faellt in den Metriken nicht auf.
  const keys = season.contexts.map((c) => `${c.date}|${c.homeTeam}|${c.awayTeam}`);
  check(() => assert.equal(new Set(keys).size, keys.length, "kein Spiel doppelt bewertet"));

  // Die Kernpruefung. Die Blockgrenzen sind bekannt: je 9 Spiele, chronologisch.
  const seasonMatches = all
    .filter((m) => m.season === seasons[0])
    .sort((a, b) => parseMatchDate(a.date).getTime() - parseMatchDate(b.date).getTime());

  for (let block = 0; block < fits.length; block++) {
    const first = seasonMatches[block * MATCHES_PER_REFIT];
    const cutoff = parseMatchDate(first.date).getTime();
    check(() =>
      assert.ok(
        fits[block].latestTrainTime < cutoff,
        `Refit ${block + 1}: juengstes Trainingsspiel liegt nicht vor dem Anpfiff ` +
          `(${new Date(fits[block].latestTrainTime).toISOString()} gegen ${first.date})`
      )
    );
  }

  // Die Trainingsmenge muss ueber die Saison wachsen -- sonst waere gar nicht nachgezogen
  // worden und der ganze Aufbau waere eine teure Kopie von buildContexts.
  for (let i = 1; i < fits.length; i++) {
    check(() =>
      assert.ok(
        fits[i].latestTrainTime > fits[i - 1].latestTrainTime,
        `Refit ${i + 1} sieht keine neueren Spiele als Refit ${i}`
      )
    );
  }

  // Gegenprobe zum bisherigen Aufbau: dort ist die Trainingsmenge ueber die ganze Saison
  // konstant. Waeren beide gleich, brauchte es den neuen Weg nicht.
  const boundaryFits: number[] = [];
  buildContexts(
    seasons,
    PRODUCTION_MODEL_OPTIONS,
    all,
    (matches, options) => {
      boundaryFits.push(Math.max(...matches.map((m) => parseMatchDate(m.date).getTime())));
      return buildLeagueModel(matches, options);
    },
    DEFAULT_BENCHMARK
  );
  check(() => assert.equal(boundaryFits.length, 1, "Saisongrenzen-Aufbau fittet genau einmal"));
  check(() =>
    assert.ok(
      fits[fits.length - 1].latestTrainTime > boundaryFits[0],
      "der letzte Walk-forward-Fit muss neuere Spiele kennen als der Saisongrenzen-Fit"
    )
  );

  // Und der Nachweis, dass das neue Messgeraet die Fehlerklasse ueberhaupt SIEHT.
  //
  // Die Saisonblock-Einstellung ist genau die, die bis zum 10.09.2026 produktiv lief und
  // die Tipps zu Spieltag 3 zerlegt hat. An der Saisongrenze faellt sie nicht auf -- der
  // Aufbau darueber laeuft anstandslos durch, und das ist der ganze Grund, warum der
  // Fehler wochenlang unsichtbar blieb. Walk-forward trifft dieselbe Einstellung auf eine
  // ANGEFANGENE Saison und bricht mit derselben Meldung wie der Echtbetrieb.
  //
  // Der Test behauptet also nicht "Saisonbloecke sind schlecht", sondern: dieses Werkzeug
  // haette es gefunden. Faellt er eines Tages aus, ist entweder der Riegel in
  // fitLeagueModel weg oder der Walk-forward-Aufbau stellt die Lage nicht mehr her -- in
  // beiden Faellen ist die Aussage dieses Skripts nicht mehr dieselbe.
  const boundaryRunsFine = (() => {
    try {
      buildContexts(["2018"], {}, all, buildLeagueModel, DEFAULT_BENCHMARK);
      return true;
    } catch {
      return false;
    }
  })();
  check(() =>
    assert.ok(boundaryRunsFine, "an der Saisongrenze bleibt die alte Einstellung unauffaellig")
  );

  let walkForwardCaughtIt = "";
  try {
    buildWalkForwardContexts(["2018"], {}, all, buildLeagueModel, DEFAULT_BENCHMARK);
  } catch (error) {
    walkForwardCaughtIt = error instanceof Error ? error.message : String(error);
  }
  check(() =>
    assert.match(
      walkForwardCaughtIt,
      /nicht konvergiert/,
      "Walk-forward muss die Teilsaison-Pathologie sichtbar machen, die an der " +
        `Saisongrenze verborgen bleibt (bekam: ${walkForwardCaughtIt || "keinen Fehler"})`
    )
  );
});

section("Referenzquoten (Entvigen)", () => {
  // Die Messlatte selbst muss stimmen, sonst misst das ganze Projekt gegen die falsche
  // Zahl -- und zwar ohne dass irgendetwas auffaellt.
  check(() => closeTo(devigTwoWay(2, 2), 0.5, 1e-12, "faire Zweiwegquote"));
  check(() => closeTo(devigTwoWay(1.25, 5), 0.8, 1e-12, "1.25/5.00 ohne Marge"));
  check(() =>
    closeTo(devigTwoWay(1.9, 1.9), 0.5, 1e-12, "gleiche Quoten -> 50% trotz Overround")
  );

  const fair = devigThreeWay(3, 3, 3);
  check(() => closeTo(fair.homeWinProb, 1 / 3, 1e-12, "drei gleiche Quoten -> Drittel"));
  check(() => closeTo(fair.drawProb, 1 / 3, 1e-12, "Remis ebenso"));

  const real = devigThreeWay(1.8, 3.9, 4.4);
  const sum = real.homeWinProb + real.drawProb + real.awayWinProb;
  check(() => closeTo(sum, 1, 1e-12, "entvigte Wahrscheinlichkeiten summieren auf 1"));
  check(() =>
    assert.ok(real.homeWinProb < 1 / 1.8, "Entvigen muss jede Rohwahrscheinlichkeit senken")
  );

  check(() => closeTo(overroundOf(2, 2), 1, 1e-12, "faire Zweiwegwette hat Overround 1"));
  check(() => assert.ok(overroundOf(1.8, 3.9, 4.4) > 1, "echte Quoten tragen eine Marge"));

  // Und der Weg von der CSV-Zeile zur Messlatte. Faellt eine Namenskette in loadMatches.ts
  // still aus, laeuft der gepaarte Vergleich auf weniger Spielen, als die Ausgabe
  // behauptet -- und niemand merkt es.
  const matches = loadAllMatches();

  interface SourceCoverage {
    n: number;
    withQuote: number;
    overround: number;
  }

  function coverageOf(source: BenchmarkSource): Map<string, SourceCoverage> {
    const bySeason = new Map<string, SourceCoverage>();
    for (const match of matches) {
      const e = bySeason.get(match.season) ?? { n: 0, withQuote: 0, overround: 0 };
      e.n++;
      const q = benchmarkQuote(match, source);
      if (q) {
        e.withQuote++;
        e.overround += q.overround;
      }
      bySeason.set(match.season, e);
    }
    return bySeason;
  }

  const coverage: Record<BenchmarkSource, Map<string, SourceCoverage>> = {
    pinnacleClose: coverageOf("pinnacleClose"),
    marketAverageClose: coverageOf("marketAverageClose"),
    marketAverageOpen: coverageOf("marketAverageOpen"),
  };

  // Jede Auswertungssaison muss von MINDESTENS einer Quelle praktisch vollstaendig
  // abgedeckt sein. Keine einzelne Quelle schafft das ueber die ganze Historie: das
  // Marktmittel-Schluss beginnt erst 2019, und Pinnacle bricht in 2025/26 zur
  // Winterpause ab.
  for (const season of seasonsFor("all")) {
    const best = Math.max(
      ...(Object.keys(coverage) as BenchmarkSource[]).map((src) => {
        const e = coverage[src].get(season);
        return e ? e.withQuote / e.n : 0;
      })
    );
    assert.ok(best > 0.98, `Saison ${season}: keine Quelle deckt sie ab (beste ${best.toFixed(2)})`);
  }
  countChecks(seasonsFor("all").length);

  // Die VOREINGESTELLTE Quelle muss die laufende Saison abdecken.
  //
  // Der Fall, der am 10.09.2026 fast durchgerutscht waere: football-data hat Pinnacle fuer
  // 2026/27 gar nicht mehr gefuehrt, 0 von 18 Partien. Da evaluateRun Spiele ohne Messlatte
  // ueberspringt (requireBenchmark), haette der Vorwaertsvergleich nicht "Fehler" gemeldet,
  // sondern Fallzahl 0 -- und eine leere Auswertung sieht aus wie eine, die nur noch keine
  // Daten hat. Die obige Pruefung faengt das nicht: ihr genuegt, dass IRGENDEINE Quelle die
  // Saison abdeckt, auch wenn die voreingestellte es nicht tut.
  const runningSeason = [...new Set(matches.map((m) => m.season))].sort().pop()!;
  const defaultCoverage = coverage[DEFAULT_BENCHMARK].get(runningSeason);
  check(() =>
    assert.ok(
      defaultCoverage !== undefined && defaultCoverage.withQuote > defaultCoverage.n * 0.9,
      `DEFAULT_BENCHMARK ("${DEFAULT_BENCHMARK}") deckt die laufende Saison ${runningSeason} nur zu ` +
        `${defaultCoverage ? defaultCoverage.withQuote : 0}/${defaultCoverage ? defaultCoverage.n : 0} ab -- ` +
        `der Vorwaertsvergleich liefe auf fast keinen Spielen`
    )
  );

  // Die bekannte Luecke festnageln. Waechst sie, oder schliesst sich eine andere, soll das
  // auffallen statt still die Fallzahlen zu verschieben.
  const pinnacle2025 = coverage.pinnacleClose.get("2025");
  check(() =>
    assert.ok(
      pinnacle2025 !== undefined && pinnacle2025.withQuote < pinnacle2025.n * 0.6,
      "Die dokumentierte Pinnacle-Luecke in 2025/26 ist verschwunden -- Kommentar in " +
        "benchmarkOdds.ts pruefen"
    )
  );

  // Overround im erwartbaren Bereich. Ein Wert unter 1 waere ein Vorzeichenfehler, einer
  // ueber 1.12 hiesse, dass wir versehentlich einen Freizeit-Buchmacher als "scharfe"
  // Referenz benutzen.
  for (const source of Object.keys(coverage) as BenchmarkSource[]) {
    for (const [season, e] of coverage[source]) {
      if (e.withQuote === 0) continue;
      const mean = e.overround / e.withQuote;
      assert.ok(
        mean > 1 && mean < 1.12,
        `${source} ${season}: Overround ${mean.toFixed(4)} ausserhalb des Erwartbaren`
      );
      countChecks(1);
    }
  }

  // Handicap nur auf Halblinien -- alles andere waere keine Zweiwegwette.
  let withHandicap = 0;
  for (const match of matches) {
    const q = benchmarkQuote(match);
    if (q?.handicap) {
      withHandicap++;
      assert.equal(
        Math.abs(q.handicap.line % 1),
        0.5,
        `Handicap-Linie ${q.handicap.line} ist keine Halblinie`
      );
    }
  }
  check(() => assert.ok(withHandicap > 100, `zu wenige Handicap-Referenzen: ${withHandicap}`));
});

section("Mehrliga-Messbasis", () => {
  // Die vier fremden Ligen sind ein Messgeraet, keine Modelleingabe (src/data/leagues.ts). Drei
  // Dinge muessen halten: die Daten sind vollstaendig und doppelt nichts, der Walk-forward je
  // Liga sieht keine Zukunft, und die Bundesliga laeuft durch die Mehrliga-Wege bitgleich
  // mit dem produktiven Weg. Dazu die Sperre fuer die Holdout-Saisons.

  // 1. Die Bundesliga ist dieselbe Instanz wie produktiv.
  check(() => assert.equal(loadLeagueMatches("D1"), loadAllMatches(), "D1 ist nicht loadAllMatches()"));

  // 2. Vollstaendig: je Saison T·(T−1) Spiele, jedes Team 2·(T−1) davon, nichts doppelt.
  //    Einzige Ausnahme ist der Corona-Abbruch der Ligue 1 2019/20 nach 279 Spielen.
  for (const { code } of LEAGUES.filter((l) => l.code !== "D1")) {
    const matches = loadLeagueMatches(code);
    for (const season of ["2014", "2015", ...LEAGUE_DEVELOPMENT_SEASONS, "2023", "2024", "2025"]) {
      const ms = matches.filter((m) => m.season === season);
      const teams = teamsInSeason(matches, season);
      const keys = new Set(ms.map((m) => `${m.date}|${m.homeTeam}|${m.awayTeam}`));
      check(() => assert.equal(keys.size, ms.length, `${code} ${season}: Spiel doppelt`));
      if (code === "F1" && season === "2019") {
        check(() => assert.equal(ms.length, 279, "Ligue 1 2019/20 wurde nach 279 Spielen abgebrochen"));
        continue;
      }
      check(() => assert.equal(ms.length, teams * (teams - 1), `${code} ${season}: ${ms.length} Spiele bei ${teams} Teams`));
      const games = new Map<string, number>();
      for (const m of ms) for (const t of [m.homeTeam, m.awayTeam]) games.set(t, (games.get(t) ?? 0) + 1);
      check(() =>
        assert.ok([...games.values()].every((g) => g === 2 * (teams - 1)), `${code} ${season}: nicht jedes Team hat ${2 * (teams - 1)} Spiele`)
      );
    }
  }

  // 3. Auf der Entwicklung traegt jede Liga Pinnacle-Schlussquote und Torschuesse -- sonst
  //    fielen Spiele still aus dem gepaarten Vergleich oder die Form waere halb leer.
  for (const { code } of LEAGUES) {
    const dev = loadLeagueMatches(code).filter((m) => LEAGUE_DEVELOPMENT_SEASONS.includes(m.season));
    const pinnacle = dev.filter((m) => m.closeOddsHome && m.closeOddsDraw && m.closeOddsAway).length / dev.length;
    const shots = dev.filter((m) => m.shotsOnTargetHome !== undefined && m.shotsOnTargetAway !== undefined).length / dev.length;
    check(() => assert.ok(pinnacle >= 0.99, `${code}: Pinnacle nur bei ${(100 * pinnacle).toFixed(1)} % der Entwicklung`));
    check(() => assert.ok(shots >= 0.99, `${code}: Torschuesse nur bei ${(100 * shots).toFixed(1)} % der Entwicklung`));
  }

  // 4. Die Sperre. Holdout nur mit Messplan, Anlauf und Vorwaertssaison nie.
  const throws = (code: LeagueCode, seasons: string[], plan?: string) => {
    try {
      assertLeagueSeasons(code, seasons, plan);
      return false;
    } catch {
      return true;
    }
  };
  check(() => assert.ok(throws("E0", ["2023"]), "Holdout ohne Messplan geoeffnet"));
  check(() => assert.ok(throws("D1", ["2022", "2025"]), "Bundesliga-Holdout ohne Messplan geoeffnet"));
  check(() => assert.ok(!throws("E0", ["2023"], "Messplan X"), "Holdout mit Messplan bleibt zu"));
  check(() => assert.ok(throws("D1", ["2026"], "Messplan X"), "die Vorwaertssaison gehoert nicht zur Messbasis"));
  check(() => assert.ok(throws("SP1", ["2015"]), "Anlaufsaison bewertet"));
  check(() => assert.ok(!throws("I1", LEAGUE_DEVELOPMENT_SEASONS), "die Entwicklung ist gesperrt"));

  // 5. Die Torschuss-Form: 0 vor dem ersten Spiel, danach das Mittel der letzten bis zu drei
  //    Spiele DIESER Saison mal Tore je Torschuss aufs Tor der Vorsaisons. 2019/20 ist der
  //    Haertefall: in England lief die Saison bis Ende Juli 2020, die Saison kommt aus dem Spiel.
  const epl = loadLeagueMatches("E0");
  const sotForm = shotsOnTargetFormProvider(epl);
  const arsenal = epl
    .filter((m) => m.season === "2019" && (m.homeTeam === "Arsenal" || m.awayTeam === "Arsenal"))
    .sort((a, b) => parseMatchDate(a.date).getTime() - parseMatchDate(b.date).getTime());
  const prior = epl.filter((m) => m.season < "2019");
  const factor =
    prior.reduce((s, m) => s + m.homeGoals + m.awayGoals, 0) /
    prior.reduce((s, m) => s + m.shotsOnTargetHome! + m.shotsOnTargetAway!, 0);
  const diffOf = (m: Match) => (m.homeTeam === "Arsenal" ? 1 : -1) * (m.shotsOnTargetHome! - m.shotsOnTargetAway!);
  check(() => assert.equal(sotForm("Arsenal", parseMatchDate(arsenal[0].date), "2019").form, 0, "Form vor dem ersten Spiel"));
  for (const k of [1, 2, 3, 10, arsenal.length - 1]) {
    const window = arsenal.slice(Math.max(0, k - 3), k);
    const expected = (window.reduce((s, m) => s + diffOf(m), 0) / window.length) * factor;
    check(() => closeTo(sotForm("Arsenal", parseMatchDate(arsenal[k].date), "2019").form, expected, 1e-12, `Torschuss-Form Arsenal, Spiel ${k + 1}`));
  }
  check(() => assert.ok(parseMatchDate(arsenal[arsenal.length - 1].date).getMonth() === 6, "das letzte Spiel 2019/20 liegt im Juli 2020"));

  // 6. Kein Zukunftsleck in einer 20er-Liga: Bloecke zu 10 Spielen, jeder Fit kennt nur Spiele
  //    vor seinem ersten Anpfifftag. Gleiche Bauart wie "Walk-forward leckt keine Zukunft".
  const fits: number[] = [];
  const spy = (matches: Match[], options: LeagueModelOptions) => {
    fits.push(Math.max(...matches.map((m) => parseMatchDate(m.date).getTime())));
    return buildLeagueModel(matches, options);
  };
  const eplContexts = leagueWalkForward("E0", ["2019"], PRODUCTION_MODEL_OPTIONS, { buildModel: spy })[0];
  const eplSeason = epl
    .filter((m) => m.season === "2019")
    .sort((a, b) => parseMatchDate(a.date).getTime() - parseMatchDate(b.date).getTime());
  check(() => assert.equal(eplContexts.contexts.length, 380, "alle 380 Spiele bewertet"));
  check(() => assert.equal(fits.length, 38, "38 Refits, einer je Spieltag"));
  for (let block = 0; block < fits.length; block++) {
    check(() => assert.ok(fits[block] < parseMatchDate(eplSeason[block * 10].date).getTime(), `EPL-Refit ${block + 1} sieht die Zukunft`));
  }

  // 7. Die Bundesliga durch den Mehrliga-Weg ist der produktive Walk-forward, Feld fuer Feld.
  const direct = buildWalkForwardContexts(["2021"], PRODUCTION_MODEL_OPTIONS, loadAllMatches(), buildLeagueModel, DEFAULT_BENCHMARK)[0];
  const viaLeagues = leagueWalkForward("D1", ["2021"], PRODUCTION_MODEL_OPTIONS, { benchmark: DEFAULT_BENCHMARK })[0];
  check(() => assert.deepEqual(viaLeagues.contexts, direct.contexts, "Bundesliga ueber die Mehrliga-Messbasis weicht vom produktiven Walk-forward ab"));

  // 8. Und nichts davon im Vorhersageweg.
  for (const file of [
    "src/model/predictPipeline.ts",
    "src/scripts/forwardLog.ts",
    "src/scripts/predict.ts",
    "src/scripts/kickoffSnapshot.ts",
    "src/data/displayPredictions.ts",
    "src/app/api/predictions/route.ts",
  ]) {
    const source = readFileSync(join(process.cwd(), file), "utf-8");
    check(() => assert.ok(!/\/leagues["']|leagueBacktest/.test(source), `${file} benutzt die Mehrliga-Messbasis`));
  }
});
