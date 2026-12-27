// Ersatz fuer das fehlende Testframework: node:assert/strict plus ein tsx-Skript.
// Deckt die Stellen ab, an denen ein Fehler still bleibt und trotzdem alle Zahlen
// verschiebt -- allen voran den Fall, dass eine Buchmacherquote in das Modell
// zurueckkriecht, das sie schlagen soll.
//
//   npm run check

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseCsv } from "csv-parse/sync";
import { withholdResults, writeCsvMerged } from "../data/refreshResults";
import type { ProbeResult, ProbeScenario } from "./refreshProbe";
import {
  ALARM_LATEST_DAYS,
  MATCH_DURATION_HOURS,
  REACTION_HOURS,
  alarmFor,
  firstKickoffsOf,
  openResults,
  pairOf,
} from "../data/datenstand";
import { fillFromFootballData, footballDataXgOf } from "../data/footballDataXg";
import { xgCoverageGaps, xgDuplicatePairings } from "../data/xgCoverage";
import {
  fillFromNachtrag,
  missingXgMatches,
  nachtragAnleitung,
  nachtragTemplate,
  parseXgNachtrag,
  readXgNachtrag,
  unknownNachtragPairings,
} from "../data/xgNachtrag";
import {
  KNOWN_SNAPSHOT_GAPS,
  SNAPSHOT_EARLIEST_MINUTES,
  SNAPSHOT_LATEST_MINUTES,
  chooseDisplaySource,
  missingSnapshotsAfterKickoff,
  readKickoffSnapshots,
  snapshotDecision,
  snapshotKey,
  type KickoffSnapshot,
} from "../data/kickoffSnapshots";
import { displayNumbersFromLog, liveDisplayNumbers, type LoggedRow } from "../data/displayPredictions";
import { mergeMarketRows } from "../data/refreshMarketOdds";
import {
  FOTMOB_TO_UNDERSTAT,
  mergeFallbackXg,
  toUnderstatDate,
  toUnderstatName,
  type XgMatch,
} from "../data/fotmobXg";
import { SWITCH_MATCHDAY, livePipelineFor, liveModelFor } from "../model/livePipeline";
import { baseLambdas } from "../model/predictMatch";
import {
  DEFAULT_PIPELINE,
  FROZEN_CONFIG_HASH,
  HASH_ANCHOR,
  KANDIDAT_CONFIG_HASH,
  KANDIDAT_PIPELINE,
  MODEL_LOGIC_VERSION,
  canonicalUserPrompt,
  configHash,
  hashAnchorDeviations,
  llmMappingCoverageFingerprint,
  llmMappingFingerprint,
  llmPromptFingerprint,
  type PipelineConfig,
} from "../model/pipelineConfig";
import { DEFAULT_MODEL } from "../llm/modelProfile";
import { MAX_SEARCHES } from "../llm/anthropicClient";
import {
  loadAllMatches,
  parseMatchDate,
  deriveSeasonFromDate,
  type Match,
} from "../data/loadMatches";
import {
  MATCHES_PER_REFIT,
  buildContexts,
  buildWalkForwardContexts,
  candidateRunSpec,
  evaluateRun,
  type PredictionContext,
  type SeasonContexts,
} from "../eval/backtestCore";
import { LEAGUES, loadLeagueMatches, teamsInSeason, type LeagueCode } from "../data/leagues";
import {
  LEAGUE_DEVELOPMENT_SEASONS,
  assertLeagueSeasons,
  leagueWalkForward,
  shotsOnTargetFormProvider,
} from "../eval/leagueBacktest";
import {
  F0_PARAMS,
  MESSPLAN_3_FROZEN_RHO,
  MESSPLAN_3_HOLDOUT_BENCHMARK,
  MESSPLAN_3_HOLDOUT_LEAGUES,
  NU_GRID,
  RHO00_GRID,
  RHO_GRID,
  buildFormMatrix,
  f2aParams,
  buildMatrixFromMarginals,
  candidateFormCases,
  comPoissonMarginal,
  fastCase,
  fastScoreProb,
  formMetrics,
  formPipelineMatrix,
  gridFor,
  marginalFor,
  marginalMean,
  marginalVariance,
  poissonMarginal,
  type FormCase,
  type MatrixFormName,
  type MatrixFormParams,
} from "../eval/matrixForms";
import {
  CONSTANT_GRID,
  FIT_HALF_LIFE,
  LEVEL_HALF_LIVES,
  bestChoice,
  chooseLevel,
  fitWithScaledXg,
  levelCase,
  levelCriteria,
  levelFactors,
  levelWeights,
  measurePerBlock,
  xgScale,
  type LevelCase,
  type LevelEvidence,
  type LevelVariant,
  type ModelBuilder,
  type PairedDistance,
} from "../eval/goalLevel";
import {
  CANDIDATE_2027,
  CANDIDATE_FINGERPRINT,
  candidateFingerprint,
  candidateMatrix,
  candidateModelOptions,
  outcomeBaseRate,
  ratioFormLambdas,
  type CandidateConfig,
} from "../model/candidate";
import {
  FIXTURE_TIMEZONE,
  firstKickoffOf,
  nextMatchdayOf,
  parseKickoff,
} from "../data/kickoff";
import {
  HARD_FLOOR_MINUTES,
  LEAD_MINUTES,
  TOLERANCE_MINUTES,
  decideBaseLog,
  decideResearch,
} from "../data/researchWindow";
import { DATA_FILES, isKnownDataFile } from "../data/dataFiles";
import { createZip, crc32 } from "../data/zip";
import { llmStatusOf } from "../llm/llmCache";
import { describeProvenance } from "../app/lib/format";
import { OUR_NAME_TO_UNDERSTAT } from "../data/understatTeamNames";
import { XG_FORM_WINDOW, computeXgForm, computeXgFormResidual } from "../model/xgForm";
import { predictFromLambdas } from "../model/predictMatch";
import {
  PRODUCTION_MODEL_OPTIONS,
  buildLeagueModel,
  exponentialTimeWeights,
  fitPoissonModel,
  type LeagueModelOptions,
} from "../model/teamStrength";
import { lookupMatchXg } from "../model/xgLookup";
import { predictPipeline } from "../model/predictPipeline";
import { aggregateFactors, toLambdaExponents } from "../llm/factMapping";
import {
  DEFAULT_LLM_MAX_LOG_ADJUSTMENT,
  applyAdjustment,
  outcomeProbsOf,
  toLlmAdjustment,
} from "../llm/llmAdjustment";
import { matchToFixtures } from "../llm/anthropicClient";
import { isSameTeam, namesOtherTeam, resolveTeamName } from "../data/teamAliases";
import { OPENLIGADB_TO_OUR_NAME } from "../data/openligaTeamNames";
import {
  CERTAINTY_LEVELS,
  DIRECTIONS,
  EXTRACTION_BLOCK_SIZE,
  FACT_CATEGORIES,
  IMPORTANCE_LEVELS,
  PLAYER_ROLES,
  extractionBlocks,
  isGiveUpSignature,
  isValidMatchContext,
  isValidMatchdayContext,
  type LlmKeyFactor,
  type LlmMatchContext,
  type PlayerRole,
} from "../llm/matchContext";
import { SEARCH_USD_PER_REQUEST, estimateCostUsd, resolveModelProfile } from "../llm/modelProfile";
import {
  DEFAULT_OUTCOME_TEMPERATURE,
  DEFAULT_RHO,
  applyOutcomeTemperature,
  applyOutcomeTemperatureTowards,
  argmaxCell,
  buildDixonColesMatrix,
  goalDifferenceMarginal,
  outcomeMasses,
  scoreProb,
  toScoreGrid,
  toScoreMap,
  totalGoalsMarginal,
} from "../model/scoreMatrix";
import { modeSuffix, scoresByOutcome, sideOf, type OutcomeSide } from "../app/lib/scoreByOutcome";
import { buildPriceSheet, priceOf } from "../model/priceSheet";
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
import { FORWARD_SEASON, accuracyStandardError, seasonsFor } from "../eval/splits";
import {
  KNOWN_GAPS,
  KNOWN_RESEARCH_GAPS,
  latestPerKey,
  logDecision,
  logKey,
  missingAfterKickoff,
  missingResearchAfterKickoff,
  researchTooLate,
} from "../eval/forwardLogRules";
import {
  TAKTGEBER_TICKS_PRO_TAG,
  isTaktgeberRun,
  taktgeberBefund,
  type WorkflowRunSummary,
} from "../data/taktgeber";
import {
  MIN_PASSWORD_LENGTH,
  MIN_TOKEN_SECRET_LENGTH,
  adminConfigProblem,
  checkPassword,
  isAdminConfigured,
  issueToken,
  verifyToken,
} from "../data/adminAuth";
import { createHmac } from "node:crypto";
import { readdirSync, statSync } from "node:fs";

let sectionCount = 0;
let checkCount = 0;

function section(name: string, body: () => void): void {
  sectionCount++;
  const before = checkCount;
  body();
  console.log(`  ✓ ${name.padEnd(38)} ${checkCount - before} Checks`);
}

function check(fn: () => void): void {
  checkCount++;
  fn();
}

function closeTo(actual: number, expected: number, tolerance: number, message: string): void {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message}: ${actual} weicht um mehr als ${tolerance} von ${expected} ab`
  );
}

// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------

// Diese Sektion ist maschinenunabhaengig formuliert: verglichen wird gegen absolute
// UTC-Zeitpunkte, von Hand ausgerechnet. Genau daran scheitert `new Date(naiverString)` --
// dessen Ergebnis haengt davon ab, wo der Rechner steht. Laeuft der Abschnitt auf einem
// UTC-Runner genauso durch wie auf einem deutschen Laptop, ist die Frage erledigt.
section("Anstosszeiten sind zeitzonenfest", () => {
  const utc = (s: string) => parseKickoff(s).toISOString();

  // Sommerzeit, +02:00. Der erste Anpfiff der Saison 2026/27.
  check(() => assert.equal(utc("2026-08-28T20:30:00"), "2026-08-28T18:30:00.000Z"));
  // Winterzeit, +01:00.
  check(() => assert.equal(utc("2026-12-05T15:30:00"), "2026-12-05T14:30:00.000Z"));

  // Die Zeitumstellung im Herbst 2026 faellt auf Sonntag, den 25. Oktober. Ein Samstagsspiel
  // davor und ein Sonntagsspiel danach haben dieselbe Wandzeit und liegen trotzdem eine
  // Stunde auseinander -- der Fall, den ein fester Offset falsch macht.
  check(() => assert.equal(utc("2026-10-24T15:30:00"), "2026-10-24T13:30:00.000Z"));
  check(() => assert.equal(utc("2026-10-25T15:30:00"), "2026-10-25T14:30:00.000Z"));
  // Und die Umstellung im Fruehjahr, Sonntag der 29. Maerz.
  check(() => assert.equal(utc("2026-03-28T15:30:00"), "2026-03-28T14:30:00.000Z"));
  check(() => assert.equal(utc("2026-03-29T15:30:00"), "2026-03-29T13:30:00.000Z"));

  // Traegt der String eine Zone, wird nicht geraten.
  check(() => assert.equal(utc("2026-08-28T20:30:00+02:00"), "2026-08-28T18:30:00.000Z"));
  check(() => assert.equal(utc("2026-08-28T18:30:00Z"), "2026-08-28T18:30:00.000Z"));
  check(() => assert.equal(utc("2026-12-05T15:30:00+01:00"), "2026-12-05T14:30:00.000Z"));

  // Sekunden sind optional, Muell ist es nicht.
  check(() => assert.equal(utc("2026-08-28T20:30:45"), "2026-08-28T18:30:45.000Z"));
  check(() => assert.throws(() => parseKickoff("28.08.2026 20:30")));
  check(() => assert.throws(() => parseKickoff("")));

  // Der komplette Spielplan muss lesbar sein -- eine einzige unlesbare Zeile wuerde die
  // Automatik an einem Spieltag stumm ausfallen lassen.
  const fixtures: { date: string; matchday: number }[] = JSON.parse(
    readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8")
  );
  check(() => assert.ok(fixtures.length > 0, "fixtures.json ist leer"));
  for (const f of fixtures) {
    check(() => assert.ok(!Number.isNaN(parseKickoff(f.date).getTime()), `unlesbar: ${f.date}`));
  }

  // Anpfiffe liegen zwischen 12:00 und 23:00 deutscher Zeit. Der Check faengt genau den
  // Fehler, um den es hier geht: haette parseKickoff die Zone verschluckt, laege ein
  // 20:30-Spiel auf einem UTC-Runner bei 22:30 Ortszeit und fiele aus dem Fenster.
  const stunde = new Intl.DateTimeFormat("en-US", {
    timeZone: FIXTURE_TIMEZONE,
    hourCycle: "h23",
    hour: "2-digit",
  });
  for (const f of fixtures) {
    check(() => {
      const h = Number(stunde.format(parseKickoff(f.date)));
      assert.ok(h >= 12 && h <= 23, `unplausible Anstosszeit ${f.date} -> ${h} Uhr in Berlin`);
    });
  }

  // firstKickoffOf liefert den fruehesten Anpfiff, nicht den ersten in der Dateireihenfolge.
  const spieltag1 = fixtures.filter((f) => f.matchday === 1);
  check(() => {
    const first = firstKickoffOf(fixtures, 1);
    assert.ok(first !== null);
    const min = Math.min(...spieltag1.map((f) => parseKickoff(f.date).getTime()));
    assert.equal(first!.getTime(), min);
  });
  check(() => assert.equal(firstKickoffOf(fixtures, 999), null));

  // nextMatchdayOf richtet sich nach dem Zeitpunkt, nicht nach dem Kalendertag.
  const vorSaison = new Date("2026-08-01T00:00:00Z");
  check(() => assert.equal(nextMatchdayOf(fixtures, vorSaison), 1));
  const nachAllem = new Date("2027-12-31T00:00:00Z");
  check(() => assert.equal(nextMatchdayOf(fixtures, nachAllem), null));

  // Absetzung: eine Partie des 5. Spieltags wird auf Dezember verlegt. Der naechste
  // Spieltag muss trotzdem der 6. sein -- sonst berechnete die Automatik ihr Fenster aus
  // dem Dezembertermin und liesse alles dazwischen unrecherchiert durchlaufen.
  const mitAbsetzung = [
    { date: "2026-09-18T20:30:00", matchday: 5 },
    { date: "2026-09-19T15:30:00", matchday: 5 },
    { date: "2026-12-16T18:30:00", matchday: 5 }, // verlegt
    { date: "2026-09-25T20:30:00", matchday: 6 },
    { date: "2026-10-02T20:30:00", matchday: 7 },
  ];
  const nachSpieltag5 = new Date("2026-09-20T12:00:00Z");
  check(() => assert.equal(nextMatchdayOf(mitAbsetzung, nachSpieltag5), 6));
  check(() =>
    assert.equal(
      decideResearch({
        fixtures: mitAbsetzung,
        now: new Date("2026-09-25T15:30:00Z"), // drei Stunden vor 20:30 Berlin
        cachedMatchday: 5,
      }).due,
      true
    )
  );
  // Und wenn wirklich nur noch die verlegte Partie aussteht, ist sie der naechste Anpfiff.
  check(() =>
    assert.equal(nextMatchdayOf(mitAbsetzung, new Date("2026-12-01T12:00:00Z")), 5)
  );

  // Gleicher Anpfiff, zwei Spieltagsnummern: das Ergebnis darf nicht an der Reihenfolge
  // in der Datei haengen.
  const gleichzeitig = [
    { date: "2026-09-25T20:30:00", matchday: 7 },
    { date: "2026-09-25T20:30:00", matchday: 6 },
  ];
  check(() => assert.equal(nextMatchdayOf(gleichzeitig, vorSaison), 6));
  check(() => assert.equal(nextMatchdayOf([...gleichzeitig].reverse(), vorSaison), 6));
  // Eine Minute nach dem ersten Anpfiff ist Spieltag 1 noch aktuell -- es laufen ja noch
  // acht Partien. Erst wenn die letzte angepfiffen ist, rueckt der Zaehler weiter.
  const nachErstemAnpfiff = new Date(firstKickoffOf(fixtures, 1)!.getTime() + 60_000);
  check(() => assert.equal(nextMatchdayOf(fixtures, nachErstemAnpfiff), 1));
  const letzterAnpfiffSt1 = Math.max(...spieltag1.map((f) => parseKickoff(f.date).getTime()));
  check(() => assert.equal(nextMatchdayOf(fixtures, new Date(letzterAnpfiffSt1 + 60_000)), 2));
});

// ---------------------------------------------------------------------------

// Die Regel, nach der die Automatik recherchiert. Geprueft wird gegen feste Zeitpunkte,
// nicht gegen "jetzt" -- ein Test, der von der Uhr abhaengt, ist an 364 Tagen im Jahr
// gruen und genau dann rot, wenn niemand hinschaut.
section("Recherchefenster", () => {
  const fixtures = [
    { date: "2026-08-28T20:30:00", matchday: 1 }, // Fr, erster Anpfiff
    { date: "2026-08-29T15:30:00", matchday: 1 },
    { date: "2026-08-30T17:30:00", matchday: 1 }, // So, letzter Anpfiff
    { date: "2026-09-04T20:30:00", matchday: 2 },
  ];
  // Anpfiff 18:30 UTC (20:30 Berlin), Soll also 15:30 UTC.
  const soll = new Date("2026-08-28T15:30:00Z");
  const min = (n: number) => new Date(soll.getTime() + n * 60000);
  const decide = (now: Date, extra: Partial<Parameters<typeof decideResearch>[0]> = {}) =>
    decideResearch({ fixtures, now, cachedMatchday: null, ...extra });

  // Das Fenster reicht vom Sollzeitpunkt minus Toleranz bis zur Untergrenze. Bis zum
  // 16.09.2026 endete es 20 Minuten NACH dem Sollzeitpunkt -- und kein geplanter Lauf hat es
  // in drei Spieltagen je getroffen.
  check(() => assert.equal(decide(soll).due, true));
  check(() => assert.equal(decide(min(-20)).due, true));
  check(() => assert.equal(decide(min(-21)).due, false));
  check(() => assert.ok(decide(min(-21)).reason.includes("zu früh")));
  check(() => assert.equal(decide(min(21)).due, true));
  check(() => assert.equal(decide(min(90)).due, true)); // genau 90 Minuten vor Anpfiff
  check(() => assert.equal(decide(min(91)).due, false)); // 89 Minuten vor Anpfiff
  // Weit davor und nach der Untergrenze.
  check(() => assert.equal(decide(new Date("2026-08-25T15:30:00Z")).due, false));
  check(() => assert.equal(decide(new Date("2026-08-28T17:30:00Z")).due, false));

  // Der Fall, der das alte Fenster zu Fall gebracht hat: Spieltag 3, erster Anpfiff Fr
  // 11.09. 20:30 (18:30 UTC). GitHub startete nur zwei geplante Laeufe, um 12:42 und 16:46
  // UTC. Der erste ist zu frueh und bleibt es, der zweite muss faellig sein.
  {
    const st3 = [{ date: "2026-09-11T20:30:00", matchday: 3 }];
    const at = (iso: string) => decideResearch({ fixtures: st3, now: new Date(iso), cachedMatchday: null });
    check(() => assert.equal(at("2026-09-11T12:42:00Z").due, false));
    check(() => assert.equal(at("2026-09-11T16:46:00Z").due, true));
  }

  // Der Sollzeitpunkt bemisst sich am FRUEHESTEN Anpfiff des Spieltags, nicht am ersten
  // Eintrag in der Datei -- sonst haenge die Recherche an der Sortierung von fixtures.json.
  check(() => assert.equal(decide(soll).target!.toISOString(), "2026-08-28T15:30:00.000Z"));
  check(() =>
    assert.equal(decide(soll).firstKickoff!.toISOString(), "2026-08-28T18:30:00.000Z")
  );
  const gedreht = [...fixtures].reverse();
  check(() =>
    assert.equal(
      decideResearch({ fixtures: gedreht, now: soll, cachedMatchday: null }).target!.getTime(),
      soll.getTime()
    )
  );

  // Idempotenz: ist der Spieltag schon recherchiert, passiert nichts mehr. Ohne diese
  // Sperre wuerde jeder Tick im Fenster erneut Geld ausgeben und einen zum richtigen
  // Zeitpunkt entstandenen Befund durch einen spaeteren ersetzen.
  check(() => assert.equal(decide(soll, { cachedMatchday: 1 }).due, false));
  check(() => assert.equal(decide(soll, { cachedMatchday: 2 }).due, true));
  // ... ausser von Hand. Genau dafuer ist der Admin-Knopf da.
  check(() => assert.equal(decide(soll, { cachedMatchday: 1, force: true }).due, true));

  // Die Untergrenze: naeher als 90 Minuten an den Anpfiff geht die Automatik nie, weil
  // dann die Aufstellungen stehen.
  const kickoff = new Date("2026-08-28T18:30:00Z");
  const vorAnpfiff = (n: number) => new Date(kickoff.getTime() - n * 60000);
  check(() => assert.equal(decide(vorAnpfiff(89)).due, false));
  check(() => assert.ok(decide(vorAnpfiff(89)).reason.includes("Untergrenze")));
  check(() => assert.equal(decide(vorAnpfiff(100)).due, true));

  // Von Hand wird das Fenster uebergangen, die Untergrenze nicht. Bis zum 16.09.2026 stand
  // hier das Gegenteil, im Widerspruch zu Kommentar und SAISONBETRIEB.md -- und seit dem
  // Nachtrag im Vorwaerts-Log kaeme ein Befund mit bekannten Aufstellungen sonst in den
  // gepaarten Test.
  check(() => assert.equal(decide(vorAnpfiff(100), { force: true }).due, true));
  check(() => assert.equal(decide(vorAnpfiff(90), { force: true }).due, true));
  check(() => assert.equal(decide(vorAnpfiff(89), { force: true }).due, false));
  check(() => assert.equal(decide(vorAnpfiff(30), { force: true }).due, false));
  check(() => assert.ok(decide(vorAnpfiff(30), { force: true }).reason.includes("auch von Hand")));
  check(() => assert.equal(decide(vorAnpfiff(-1), { force: true }).due, false));
  check(() => assert.ok(decide(vorAnpfiff(-1), { force: true }).reason.includes("begonnen")));

  // Nach dem letzten Anpfiff von Spieltag 1 richtet sich alles auf Spieltag 2 aus.
  const nachSpieltag1 = new Date("2026-08-30T16:00:00Z");
  check(() => assert.equal(decide(nachSpieltag1).matchday, 2));
  check(() =>
    assert.equal(decide(nachSpieltag1).target!.toISOString(), "2026-09-04T15:30:00.000Z")
  );

  // Winterzeit: derselbe Wandkalender-Anpfiff liegt eine Stunde spaeter in UTC, das
  // Fenster wandert mit. Ein fest verdrahteter Offset waere hier falsch.
  const winter = [{ date: "2026-12-04T20:30:00", matchday: 14 }];
  check(() =>
    assert.equal(
      decideResearch({ fixtures: winter, now: new Date("2026-12-04T16:30:00Z"), cachedMatchday: null })
        .target!
        .toISOString(),
      "2026-12-04T16:30:00.000Z"
    )
  );
  check(() =>
    assert.equal(
      decideResearch({ fixtures: winter, now: new Date("2026-12-04T16:30:00Z"), cachedMatchday: null })
        .due,
      true
    )
  );

  // Saisonende: kein kommender Spieltag, kein Lauf, kein Absturz.
  check(() => assert.equal(decide(new Date("2027-07-01T12:00:00Z")).due, false));
  check(() => assert.equal(decide(new Date("2027-07-01T12:00:00Z")).matchday, null));

  // Und der echte Spielplan: das GANZE Fenster jedes Spieltags muss im Stundenbereich des
  // Cron-Ausdrucks in .github/workflows/spielkontext.yml liegen (jeden Tag, 8-18 UTC). Nicht
  // nur sein Anfang -- GitHub startet nur einen Bruchteil der Ticks, und jede Minute des
  // Fensters, die kein Tick erreichen kann, ist verschenkt. Ob GitHub die Ticks auch
  // ausfuehrt, prueft kein Test; dafuer gibt es npm run forward-log-check.
  const echte: { date: string; matchday: number }[] = JSON.parse(
    readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8")
  );
  const CRON_STUNDEN = { von: 8, bis: 18 };
  const spieltage = [...new Set(echte.map((f) => f.matchday))];
  for (const md of spieltage) {
    check(() => {
      const anpfiff = firstKickoffOf(echte, md)!;
      const anfang = new Date(anpfiff.getTime() - (LEAD_MINUTES + TOLERANCE_MINUTES) * 60000);
      const ende = new Date(anpfiff.getTime() - HARD_FLOOR_MINUTES * 60000);
      assert.ok(
        anfang.getUTCHours() >= CRON_STUNDEN.von &&
          ende.getUTCHours() <= CRON_STUNDEN.bis &&
          anfang.getUTCDate() === ende.getUTCDate(),
        `Spieltag ${md}: Fenster ${anfang.toISOString()} bis ${ende.toISOString()} liegt nicht ` +
          `ganz im Zeitplan (${CRON_STUNDEN.von}-${CRON_STUNDEN.bis} Uhr UTC)`
      );
    });
  }

  // Das Basis-Log: ab 48 Stunden vor dem ersten Anpfiff, auch waehrend der Spieltag laeuft.
  {
    const fx = [
      { date: "2026-09-18T20:30:00", matchday: 4 }, // 18:30 UTC
      { date: "2026-09-19T15:30:00", matchday: 4 },
      { date: "2026-09-25T20:30:00", matchday: 5 },
    ];
    const at = (iso: string) => decideBaseLog(fx, new Date(iso));
    check(() => assert.equal(at("2026-09-16T18:29:00Z").due, false)); // 48 h + 1 min
    check(() => assert.equal(at("2026-09-16T18:31:00Z").due, true));
    check(() => assert.equal(at("2026-09-17T09:00:00Z").matchday, 4)); // Donnerstag
    // Freitagspartie laeuft, Samstagspartie noch nicht: weiter Spieltag 4.
    check(() => assert.equal(at("2026-09-18T19:00:00Z").due, true));
    check(() => assert.equal(at("2026-09-18T19:00:00Z").matchday, 4));
    // Nach dem letzten Anpfiff: Spieltag 5, eine Woche entfernt, noch nicht faellig.
    check(() => assert.equal(at("2026-09-19T14:00:00Z").due, false));
    check(() => assert.equal(at("2026-09-19T14:00:00Z").matchday, 5));
    check(() => assert.equal(at("2027-07-01T12:00:00Z").due, false));
  }
});

// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------

// Die Zuordnung der LLM-Antworten auf die angefragten Partien.
//
// Sie entscheidet, ob ein recherchierter Fakt ankommt oder verschwindet, und lief bis zum
// 10.09.2026 ohne eine einzige Pruefung. An Spieltag 2 fielen drei Partien mit "keine
// zuordenbare Antwort" aus -- und zwar exakt die Partien 4 bis 6, also genau ein
// Extraktionsblock. Ob das Modell nichts geliefert hatte oder ob wir seine Antwort nur
// nicht zuordnen konnten, war aus dem Artefakt nicht zu entscheiden.
section("LLM-Antworten den Partien zuordnen", () => {
  const ctx = (homeTeam: string, awayTeam: string, factors = 0) => ({
    homeTeam,
    awayTeam,
    foundAnything: factors > 0,
    summary: "",
    keyFactors: Array.from({ length: factors }, () => ({
      team: "home" as const,
      category: FACT_CATEGORIES[0],
      subject: "X",
      role: PLAYER_ROLES[0],
      importance: IMPORTANCE_LEVELS[0],
      direction: DIRECTIONS[0],
      certainty: CERTAINTY_LEVELS[0],
      note: "",
      source: "https://example.org/x",
    })),
  });

  const kickoff = new Date("2026-09-12T13:30:00Z");
  const block = [
    { homeTeam: "M'gladbach", awayTeam: "Elversberg", kickoff },
    { homeTeam: "Werder Bremen", awayTeam: "RB Leipzig", kickoff },
    { homeTeam: "Paderborn", awayTeam: "Freiburg", kickoff },
  ];

  // Fall 1: exakte Namen. Alles zugeordnet, nichts uebrig.
  {
    const answers = block.map((f) => ctx(f.homeTeam, f.awayTeam, 1));
    const { matched, unmatched } = matchToFixtures(answers, block, []);
    check(() => assert.equal(matched.size, 3, "exakte Namen: alle drei zugeordnet"));
    check(() => assert.equal(unmatched.length, 0, "exakte Namen: nichts uebrig"));
  }

  // Fall 2: das Modell benutzt die offiziellen Vereinsnamen statt unserer Kuerzel. Bis zum
  // 09.12.2026 ging hier nichts zusammen, und an den Spieltagen 4, 10 und 12 fielen so neun
  // fertig recherchierte Partien aus. Seitdem laufen die Namen ueber resolveTeamName.
  {
    const answers = [
      ctx("Borussia Moenchengladbach", "SV Elversberg", 2),
      ctx("SV Werder Bremen", "RasenBallsport Leipzig", 1),
      ctx("SC Paderborn 07", "SC Freiburg", 3),
    ];
    const { matched, unmatched } = matchToFixtures(answers, block, []);
    check(() => assert.equal(matched.size, 3, "offizielle Vereinsnamen: alle drei zugeordnet"));
    check(() => assert.equal(unmatched.length, 0, "offizielle Vereinsnamen: nichts uebrig"));
    check(() =>
      assert.equal(
        matched.get("Paderborn|Freiburg")?.context.keyFactors.length,
        3,
        "die Faktoren landen bei der richtigen Partie"
      )
    );
    check(() =>
      assert.equal(
        matched.get("Werder Bremen|RB Leipzig")?.context.homeTeam,
        "Werder Bremen",
        "zugeordnete Antworten tragen unsere Schreibweise"
      )
    );
  }

  // Fall 2b: die Namen, die an Spieltag 12 tatsaechlich verloren gingen (Block 3, 27 Fakten).
  {
    const block12 = [
      { homeTeam: "Ein Frankfurt", awayTeam: "Werder Bremen", kickoff },
      { homeTeam: "Schalke 04", awayTeam: "Dortmund", kickoff },
      { homeTeam: "Elversberg", awayTeam: "Stuttgart", kickoff },
    ];
    const answers = [
      ctx("Eintracht Frankfurt", "SV Werder Bremen", 9),
      ctx("FC Schalke 04", "Borussia Dortmund", 9),
      ctx("SV Elversberg", "VfB Stuttgart", 9),
    ];
    const { matched, unmatched } = matchToFixtures(answers, block12, []);
    check(() => assert.equal(matched.size, 3, "Spieltag 12, Block 3: alle drei zugeordnet"));
    check(() => assert.equal(unmatched.length, 0, "Spieltag 12, Block 3: nichts uebrig"));
  }

  // Fall 2c: Namen, die sich nicht aufloesen lassen, muessen als "uebrig" sichtbar werden,
  // samt der Namen, die das Modell benutzt hat. Ohne sie ist nicht entscheidbar, ob die
  // Recherche oder die Zuordnung das Problem ist.
  {
    const answers = [
      ctx("Die Fohlen", "SVE", 2),
      ctx("Die Gruen-Weissen", "Die Roten Bullen", 1),
      ctx("SCP", "Breisgauer", 3),
    ];
    const { matched, unmatched } = matchToFixtures(answers, block, []);
    check(() => assert.equal(matched.size, 0, "unaufloesbare Namen: nichts zugeordnet"));
    check(() => assert.equal(unmatched.length, 3, "unaufloesbare Namen: drei uebrig"));
    check(() =>
      assert.equal(unmatched[2].homeTeam, "SCP", "die uebrig gebliebene Antwort behaelt den Namen des MODELLS")
    );
    check(() =>
      assert.equal(unmatched[2].keyFactors.length, 3, "und ihre Faktoren, damit sichtbar ist, was verloren ging")
    );
  }

  // Fall 3: der Positionsrueckfall. Zwei passen ueber den Namen, die dritte ist eindeutig
  // uebrig -- dann wird sie zugeordnet.
  //
  // Der zweite Teil ist der eigentliche Grund fuer diese Pruefung: die so zugeordnete
  // Antwort darf NICHT zusaetzlich als "uebrig" gemeldet werden. Vorher blieb sie in
  // `unclaimed` stehen, weil der Rueckfall sie nie daraus entfernte. Das fiel nicht auf,
  // solange niemand die Restmenge auswertete -- ab jetzt wird sie ausgewertet, und dann
  // haette sie einen erfolgreich zugeordneten Fakt als Verlust gemeldet.
  {
    const answers = [
      ctx("M'gladbach", "Elversberg", 1),
      ctx("Werder Bremen", "RB Leipzig", 1),
      ctx("SCP", "Breisgauer", 2),
    ];
    const { matched, unmatched } = matchToFixtures(answers, block, []);
    check(() => assert.equal(matched.size, 3, "Positionsrueckfall ordnet die letzte Partie zu"));
    check(() =>
      assert.equal(unmatched.length, 0, "die per Rueckfall zugeordnete Antwort gilt nicht als uebrig")
    );
    const rescued = matched.get("Paderborn|Freiburg");
    check(() =>
      assert.equal(rescued?.context.homeTeam, "Paderborn", "Rueckfall zieht die Namen auf unsere Schreibweise")
    );
  }

  // Fall 4: mehrdeutig -- zwei fehlen, zwei sind uebrig. Dann wird NICHT geraten, denn eine
  // vertauschte Zuordnung haengt die Ausfaelle der falschen Mannschaft an.
  {
    const answers = [
      ctx("M'gladbach", "Elversberg", 1),
      ctx("Die Gruen-Weissen", "Die Roten Bullen", 1),
      ctx("SCP", "Breisgauer", 1),
    ];
    const { matched, unmatched } = matchToFixtures(answers, block, []);
    check(() => assert.equal(matched.size, 1, "mehrdeutig: nur der eindeutige Treffer zaehlt"));
    check(() => assert.equal(unmatched.length, 2, "mehrdeutig: es wird nicht geraten"));
  }

  // Fall 5: Heim und Gast vertauscht. Die Faktoren tragen team: "home" | "away" -- zugeordnet
  // landeten die Ausfaelle der Gastmannschaft bei der Heimmannschaft. Also weder ueber den
  // Namen noch ueber den Positionsrueckfall, obwohl genau eine Partie und eine Antwort offen
  // sind.
  {
    const answers = [
      ctx("M'gladbach", "Elversberg", 1),
      ctx("Werder Bremen", "RB Leipzig", 1),
      ctx("SC Freiburg", "SC Paderborn 07", 2),
    ];
    const { matched, unmatched } = matchToFixtures(answers, block, []);
    check(() => assert.equal(matched.has("Paderborn|Freiburg"), false, "vertauschte Seiten: nicht zugeordnet"));
    check(() => assert.equal(unmatched.length, 1, "vertauschte Seiten: bleibt sichtbar uebrig"));
  }

  // Fall 6: eine Antwort zu einer ganz anderen Partie wird auch per Position nicht
  // untergeschoben.
  {
    const answers = [
      ctx("M'gladbach", "Elversberg", 1),
      ctx("Werder Bremen", "RB Leipzig", 1),
      ctx("Bayern Munich", "Hamburger SV", 2),
    ];
    const { matched } = matchToFixtures(answers, block, []);
    check(() => assert.equal(matched.has("Paderborn|Freiburg"), false, "fremde Partie: nicht per Position zugeordnet"));
  }

  // Keine Antwort darf gleichzeitig zugeordnet und uebrig sein -- sonst zaehlt dieselbe
  // Recherche als Treffer und als Verlust.
  {
    const answers = [ctx("M'gladbach", "Elversberg", 1), ctx("Fremd A", "Fremd B", 1)];
    const { matched, unmatched } = matchToFixtures(answers, block, []);
    const matchedContexts = new Set([...matched.values()].map((v) => v.context));
    for (const u of unmatched) {
      check(() => assert.ok(!matchedContexts.has(u), "keine Antwort ist zugleich zugeordnet und uebrig"));
    }
  }
});

// Die Namen hinter der Zuordnung (src/data/teamAliases.ts). Eine falsche Aufloesung waere
// schlimmer als keine: sie haengte recherchierte Ausfaelle der falschen Mannschaft an.
section("Vereinsnamen aufloesen", () => {
  // Alle Namen, mit denen das Modell bis Spieltag 12 tatsaechlich geantwortet hat und die
  // damals verloren gingen (Git-Historie von data/llm_context_cache.json, usage.matching).
  const gesehen: [string, string][] = [
    ["1. FSV Mainz 05", "Mainz"],
    ["Borussia Dortmund", "Dortmund"],
    ["Borussia Mönchengladbach", "M'gladbach"],
    ["Eintracht Frankfurt", "Ein Frankfurt"],
    ["FC Schalke 04", "Schalke 04"],
    ["Leverkusen", "Leverkusen"],
    ["SC Freiburg", "Freiburg"],
    ["SC Paderborn", "Paderborn"],
    ["SV Elversberg", "Elversberg"],
    ["SV Werder Bremen", "Werder Bremen"],
    ["TSG Hoffenheim", "Hoffenheim"],
    ["VfB Stuttgart", "Stuttgart"],
  ];
  for (const [name, ours] of gesehen) {
    check(() => assert.equal(resolveTeamName(name), ours, `"${name}" -> ${ours}`));
  }

  // Umlaute in allen drei Schreibweisen, Zusaetze, unsere eigenen Kuerzel.
  const varianten: [string, string][] = [
    ["Borussia Moenchengladbach", "M'gladbach"],
    ["Borussia Monchengladbach", "M'gladbach"],
    ["1. FC Koeln", "FC Koln"],
    ["FC Bayern München", "Bayern Munich"],
    ["FC Bayern Muenchen", "Bayern Munich"],
    ["RasenBallsport Leipzig", "RB Leipzig"],
    ["TSG 1899 Hoffenheim", "Hoffenheim"],
    ["1. FC Heidenheim 1846", "Heidenheim"],
    ["SC Paderborn 07 e.V.", "Paderborn"],
    ["M'gladbach", "M'gladbach"],
    ["Ein Frankfurt", "Ein Frankfurt"],
    ["HSV", "Hamburg"],
  ];
  for (const [name, ours] of varianten) {
    check(() => assert.equal(resolveTeamName(name), ours, `"${name}" -> ${ours}`));
  }

  // Mehrdeutig oder unbekannt: lieber nichts als die falsche Mannschaft.
  for (const name of ["Bayer", "Borussia", "Berlin", "FC", "Phantasia 09", "Die Fohlen", ""]) {
    check(() => assert.equal(resolveTeamName(name), null, `"${name}" bleibt ungeloest`));
  }
  check(() => assert.equal(resolveTeamName("Bayer 04 Leverkusen"), "Leverkusen", "Bayer 04 ist nicht Bayern"));

  // Jeder Name aus OpenLigaDB landet dort, wo refreshResults ihn auch hinschreibt.
  for (const [openliga, ours] of Object.entries(OPENLIGADB_TO_OUR_NAME)) {
    check(() => assert.equal(resolveTeamName(openliga), ours, `OpenLigaDB "${openliga}" -> ${ours}`));
  }

  // Gleiche Schreibweise zaehlt auch ohne Eintrag in einer Zuordnung -- ein Aufsteiger, der
  // noch nirgends steht, bliebe sonst ab sofort ohne Spielkontext.
  check(() => assert.equal(isSameTeam("1. FC Kaiserslautern", "1. FC Kaiserslautern"), true));
  check(() => assert.equal(isSameTeam("Eintracht Frankfurt", "Ein Frankfurt"), true));
  check(() => assert.equal(isSameTeam("Borussia Dortmund", "M'gladbach"), false));
  check(() => assert.equal(namesOtherTeam("Borussia Dortmund", "M'gladbach"), true, "erkennbar eine andere Mannschaft"));
  check(() => assert.equal(namesOtherTeam("Die Fohlen", "M'gladbach"), false, "unbekannt ist kein Widerspruch"));

  // Echter Spielplan: jede Mannschaft der laufenden Saison erkennt sich selbst. Schlaegt das
  // an, fehlt ein Aufsteiger in openligaTeamNames.ts oder understatTeamNames.ts -- und dann
  // fehlt ihm auch die xG-Form.
  const echteTeams = new Set<string>(
    (JSON.parse(readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8")) as { homeTeam: string; awayTeam: string }[])
      .flatMap((f) => [f.homeTeam, f.awayTeam])
  );
  for (const team of echteTeams) {
    check(() => assert.equal(resolveTeamName(team), team, `${team} aus fixtures.json loest nicht auf sich selbst auf`));
  }
});

// ---------------------------------------------------------------------------

// Der Marker auf der Karte. Geprueft wird die reine Funktion, nicht ueber eine
// hingelegte Cache-Datei -- eine erfundene llm_context_cache.json im Arbeitsverzeichnis
// wuerde von forward-log gelesen und als echter Befund protokolliert.
section("Spielkontext-Marker", () => {
  const kontext = {
    context: {} as never,
    sources: [],
    model: "claude-haiku-4-5",
    fetchedAt: "2026-08-28T15:31:00.000Z",
  };
  const cache = {
    version: 1,
    season: "2026",
    matchday: 1,
    fetchedAt: "2026-08-28T15:31:00.000Z",
    model: "claude-haiku-4-5",
    contexts: { "Bayern Munich|Stuttgart": kontext, "Mainz|Paderborn": kontext },
    failures: { "Dortmund|Hamburg": "keine zuordenbare Antwort" },
  };

  // Recherchiert und die Torerwartung bewegt.
  check(() =>
    assert.equal(llmStatusOf(cache, "Bayern Munich", "Stuttgart", true), "korrigiert")
  );
  // Recherchiert, aber nichts gefunden, was die Zahlen bewegt. Das ist ein Befund und
  // kein Ausfall -- und genau der Fall, der vorher wie "nie gefragt" aussah.
  check(() => assert.equal(llmStatusOf(cache, "Mainz", "Paderborn", false), "ohne_befund"));
  // Recherche gelaufen, Antwort nicht zuzuordnen.
  check(() =>
    assert.equal(llmStatusOf(cache, "Dortmund", "Hamburg", false), "fehlgeschlagen")
  );
  // Partie gar nicht im Cache.
  check(() => assert.equal(llmStatusOf(cache, "Freiburg", "Werder Bremen", false), "nicht_recherchiert"));
  // Kein Cache fuer diesen Spieltag: die Route uebergibt dann null, nicht den Cache eines
  // anderen Spieltags. Ein Kontext aus einem fremden Spieltag waere schlimmer als keiner.
  check(() => assert.equal(llmStatusOf(null, "Bayern Munich", "Stuttgart", false), "nicht_recherchiert"));

  // Vier Zustaende, vier unterscheidbare Beschriftungen -- sonst waere die Unterscheidung
  // im Code zwar da, auf der Karte aber nicht zu sehen.
  const labels = (
    ["korrigiert", "ohne_befund", "fehlgeschlagen", "nicht_recherchiert"] as const
  ).map(describeProvenance);
  check(() => assert.equal(new Set(labels).size, 4));
  check(() => assert.ok(labels.every((l) => l.length > 0)));

  // Die Aufteilung in Extraktionsbloecke. Faellt hier eine Partie heraus oder taucht sie
  // doppelt auf, wird sie nie bzw. widerspruechlich recherchiert -- und zwar lautlos, weil
  // "nicht_recherchiert" auf der Karte harmlos aussieht. Genau die Bauart von Ausfall, die
  // Spieltag 1 gekostet hat, deshalb hier festgenagelt.
  for (const n of [0, 1, 2, 3, 4, 8, 9, 10, 17]) {
    const fixtures = Array.from({ length: n }, (_, i) => i);
    const blocks = extractionBlocks(fixtures);
    check(() =>
      assert.deepEqual(blocks.flat(), fixtures, `${n} Partien: jede genau einmal, in Reihenfolge`)
    );
    check(() =>
      assert.ok(
        blocks.every((b) => b.length > 0 && b.length <= EXTRACTION_BLOCK_SIZE),
        `${n} Partien: kein leerer und kein uebergrosser Block`
      )
    );
  }
  // Neun Partien ergeben drei Bloecke -- der Regelfall eines Bundesliga-Spieltags.
  check(() => assert.equal(extractionBlocks(Array.from({ length: 9 }, (_, i) => i)).length, 3));

  // Der Riegel gegen das Aufgeben. Nachgestellt ist genau der Ausfall von Spieltag 1:
  // einzelne Suchen laufen durch, der Rest kommt als max_uses_exceeded, und danach meldet
  // das Modell fuer jede Partie "nichts gefunden".
  const budgetWeg = ["max_uses_exceeded", "max_uses_exceeded"];
  check(() =>
    assert.equal(
      isGiveUpSignature(budgetWeg, [0, 0, 0, 0, 0, 0, 0, 0, 0]),
      true,
      "Budget erschoepft und ueberall null Faktoren -- das ist der Ausfall, nicht ein ruhiger Spieltag"
    )
  );
  // Ein ruhiger Spieltag OHNE Budgetfehler ist ein gueltiges Ergebnis und muss durch.
  check(() =>
    assert.equal(
      isGiveUpSignature([], [0, 0, 0, 0, 0, 0, 0, 0, 0]),
      false,
      "null Faktoren ohne Budgetfehler ist ein echter Nullspieltag"
    )
  );
  // Budget erschoepft, aber es wurde etwas gefunden: die Befunde sind echt, der Spieltag
  // wird geschrieben. Der Budgetfehler wird trotzdem gemeldet.
  check(() =>
    assert.equal(
      isGiveUpSignature(budgetWeg, [0, 3, 0]),
      false,
      "Teilbefund ueberlebt den Budgetfehler"
    )
  );
  // Ein anderer Suchfehler ist kein Budgetproblem und darf den Spieltag nicht verwerfen.
  check(() =>
    assert.equal(isGiveUpSignature(["unavailable"], [0, 0, 0]), false, "nur max_uses_exceeded zaehlt")
  );
  // Leere Zuordnung: dann greift der Riegel nicht, sondern der Fehlschlagpfad darunter.
  check(() => assert.equal(isGiveUpSignature(budgetWeg, []), false, "ohne Partien kein Urteil"));
});

// ---------------------------------------------------------------------------

// Selbstgeschriebenes Archivformat: ein Fehler darin faellt nicht beim Erzeugen auf,
// sondern beim Entpacken -- moeglicherweise Monate spaeter, wenn jemand an die Daten will.
// Deshalb wird hier ein echtes Archiv gebaut und Byte fuer Byte gegengelesen.
section("ZIP-Buendel", () => {
  const inhalt = [
    { name: "fixtures.json", data: Buffer.from(JSON.stringify({ a: 1, b: "ü" }), "utf-8") },
    { name: "D1_2627.csv", data: Buffer.from("Div,Date\nD1,28/08/2026\n", "utf-8") },
    // Gut komprimierbar: die deflate-Groesse muss unter der Rohgroesse liegen.
    { name: "gross.txt", data: Buffer.from("x".repeat(50_000), "utf-8") },
    { name: "leer.txt", data: Buffer.alloc(0) },
  ];
  const zip = createZip(inhalt, new Date("2026-08-19T12:34:56Z"));

  // Signaturen: lokaler Kopf am Anfang, End-of-Central-Directory am Ende.
  check(() => assert.equal(zip.readUInt32LE(0), 0x04034b50));
  const eocdOffset = zip.length - 22;
  check(() => assert.equal(zip.readUInt32LE(eocdOffset), 0x06054b50));
  check(() => assert.equal(zip.readUInt16LE(eocdOffset + 8), inhalt.length));
  check(() => assert.equal(zip.readUInt16LE(eocdOffset + 10), inhalt.length));

  // Das zentrale Verzeichnis muss genau dort liegen, wo der Abschluss es behauptet, und
  // jeder Eintrag dort auf einen gueltigen lokalen Kopf zeigen. Genau diese beiden
  // Offsets sind es, an denen ein selbstgebautes ZIP typischerweise scheitert.
  const centralSize = zip.readUInt32LE(eocdOffset + 12);
  const centralStart = zip.readUInt32LE(eocdOffset + 16);
  check(() => assert.equal(centralStart + centralSize, eocdOffset));

  let cursor = centralStart;
  for (const erwartet of inhalt) {
    check(() => assert.equal(zip.readUInt32LE(cursor), 0x02014b50));
    const crcGespeichert = zip.readUInt32LE(cursor + 16);
    const komprimiert = zip.readUInt32LE(cursor + 20);
    const roh = zip.readUInt32LE(cursor + 24);
    const nameLen = zip.readUInt16LE(cursor + 28);
    const localOffset = zip.readUInt32LE(cursor + 42);
    const name = zip.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf-8");

    check(() => assert.equal(name, erwartet.name));
    check(() => assert.equal(roh, erwartet.data.length));
    check(() => assert.equal(crcGespeichert, crc32(erwartet.data)));
    check(() => assert.equal(zip.readUInt32LE(localOffset), 0x04034b50));

    // Und der eigentliche Test: die Daten wieder herausholen und vergleichen.
    const localNameLen = zip.readUInt16LE(localOffset + 26);
    const localExtraLen = zip.readUInt16LE(localOffset + 28);
    const datenStart = localOffset + 30 + localNameLen + localExtraLen;
    const roher = inflateRawSync(zip.subarray(datenStart, datenStart + komprimiert));
    check(() => assert.ok(roher.equals(erwartet.data), `${name} entpackt nicht identisch`));

    cursor += 46 + nameLen;
  }
  check(() => assert.equal(cursor, eocdOffset));

  // Der UTF-8-Merker im Flag-Feld -- ohne ihn zeigen Archivprogramme Umlaute in
  // Dateinamen als Buchstabensalat.
  check(() => assert.equal(zip.readUInt16LE(6) & 0x0800, 0x0800));

  // Ein leeres Archiv muss gueltig bleiben, nicht abstuerzen.
  const leer = createZip([]);
  check(() => assert.equal(leer.length, 22));
  check(() => assert.equal(leer.readUInt32LE(0), 0x06054b50));

  // Bekannte CRC32-Pruefwerte, damit die Tabelle nicht unbemerkt kippt.
  check(() => assert.equal(crc32(Buffer.from("", "utf-8")), 0));
  check(() => assert.equal(crc32(Buffer.from("123456789", "utf-8")), 0xcbf43926));
  check(() => assert.equal(crc32(Buffer.from("The quick brown fox jumps over the lazy dog")), 0x414fa339));

  // Die Dateiliste des Download-Panels muss zu dem passen, was wirklich unter data/
  // liegt -- ein Eintrag, den es nicht gibt, waere ein toter Link im Panel.
  for (const f of DATA_FILES) {
    check(() => assert.ok(isKnownDataFile(f.name), `${f.name} nicht in der Freigabeliste`));
  }
  // Und nichts anderes kommt durch. Der Name aus dem Request landet sonst im Dateisystem.
  check(() => assert.equal(isKnownDataFile("../.env"), false));
  check(() => assert.equal(isKnownDataFile("../../.env.local"), false));
  check(() => assert.equal(isKnownDataFile("D1_2627.csv"), true));
  check(() => assert.equal(isKnownDataFile("beliebig.json"), false));
});

// ---------------------------------------------------------------------------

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

  // Aequivalenz zur bisherigen Implementierung in predictMatch.ts. Bitgenau, nicht nur
  // ungefaehr -- sonst waere nach dem Umbau nicht mehr entscheidbar, ob eine spaetere
  // Aenderung wirkt oder nur anders rundet.
  const lambdaPairs: [number, number][] = [
    [1.7, 1.1],
    [0.8, 2.4],
    [2.9, 0.4],
    [1.35, 1.35],
    [0.21, 0.19],
    [4.6, 3.1],
  ];
  for (const [lh, la] of lambdaPairs) {
    const legacy = predictFromLambdas(lh, la);
    const matrix = buildDixonColesMatrix(lh, la);
    const mm = outcomeMasses(matrix);

    check(() => assert.equal(mm.homeWinProb, legacy.homeWinProb, `Heimsieg-Masse ${lh}/${la}`));
    check(() => assert.equal(mm.drawProb, legacy.drawProb, `Remis-Masse ${lh}/${la}`));
    check(() => assert.equal(mm.awayWinProb, legacy.awayWinProb, `Auswaerts-Masse ${lh}/${la}`));
    check(() => assert.equal(argmaxCell(matrix), legacy.mostLikelyScore, `Argmax ${lh}/${la}`));

    const asMap = toScoreMap(matrix);
    for (const [score, p] of legacy.scoreProbabilities) {
      assert.equal(asMap.get(score), p, `Zelle ${score} bei ${lh}/${la}`);
    }
    checkCount += legacy.scoreProbabilities.size;
  }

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

// ---------------------------------------------------------------------------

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
  checkCount += 100 * 10;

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

// ---------------------------------------------------------------------------

section("Ergebnis je Ausgang", () => {
  // Die Karte zeigt zu Heimsieg, Remis und Auswaertssieg je das wahrscheinlichste Ergebnis
  // (src/app/lib/scoreByOutcome.ts). Damit das eine Umformung ist und keine Behauptung,
  // muessen drei Dinge gelten: jeder Eintrag ist das echte Maximum seines Ausgangs ueber die
  // VOLLE Matrix, das haeufigste Ergebnis ist einer der drei, und wo die Daten nicht reichen
  // (Logzeilen mit zehn Ergebnissen), bleibt das Feld leer, statt falsch zu sein.
  const sides: OutcomeSide[] = ["home", "draw", "away"];
  const rng = mulberry32(20261118);
  let leftEmpty = 0;

  for (let trial = 0; trial < 200; trial++) {
    const lambdaHome = 0.3 + rng() * 3.7;
    const lambdaAway = 0.3 + rng() * 3.7;
    const label = `${lambdaHome.toFixed(3)}/${lambdaAway.toFixed(3)}`;
    // Derselbe Weg wie in predictPipeline: Matrix, dann Temperatur, dann Preisblatt.
    const matrix = buildDixonColesMatrix(lambdaHome, lambdaAway);
    applyOutcomeTemperature(matrix, DEFAULT_OUTCOME_TEMPERATURE);
    const sheet = buildPriceSheet(matrix);

    const truth: Record<OutcomeSide, { score: string; prob: number }> = {
      home: { score: "", prob: -1 },
      draw: { score: "", prob: -1 },
      away: { score: "", prob: -1 },
    };
    for (let h = 0; h <= matrix.maxGoals; h++) {
      for (let a = 0; a <= matrix.maxGoals; a++) {
        const p = scoreProb(matrix, h, a);
        const t = truth[sideOf(h, a)];
        if (p > t.prob) {
          t.prob = p;
          t.score = `${h}:${a}`;
        }
      }
    }

    // Live, Schnappschuss und Simulator: 20 Ergebnisse plus Ausschnitt 0-5. Nie leer.
    const live = scoresByOutcome(sheet.correctScore, toScoreGrid(matrix, 5));
    for (const side of sides) {
      check(() => assert.equal(live[side]?.score, truth[side].score, `${side} bei ${label}`));
      check(() => assert.equal(live[side]?.prob, truth[side].prob, `${side}-Wahrscheinlichkeit bei ${label}`));
    }
    const top = sides.map((s) => live[s]!).reduce((x, y) => (y.prob > x.prob ? y : x));
    check(() => assert.equal(top.score, argmaxCell(matrix), `Haeufigstes nicht unter den dreien bei ${label}`));

    // Logzeile: zehn Ergebnisse, kein Ausschnitt. Was da ist, stimmt; was fehlt, bleibt leer.
    const logged = scoresByOutcome(sheet.correctScore.slice(0, 10), []);
    for (const side of sides) {
      if (logged[side] === null) leftEmpty++;
      else check(() => assert.equal(logged[side]!.score, truth[side].score, `Logzeile ${side} bei ${label}`));
    }
  }
  // Sonst prueft der Logzeilen-Teil nur den Fall, in dem nichts fehlt.
  check(() => assert.ok(leftEmpty > 0, "in 200 Faellen fehlte nie ein Ausgang in den Top 10 -- Test zu zahm"));

  // Der Fall, fuer den es die Zeile gibt: Heimsieg ist der wahrscheinlichste Ausgang, das
  // haeufigste Einzelergebnis trotzdem ein Remis -- und je Ausgang steht ein Sieg-Ergebnis.
  const typical = buildDixonColesMatrix(2.1, 1.1);
  applyOutcomeTemperature(typical, DEFAULT_OUTCOME_TEMPERATURE);
  const masses = outcomeMasses(typical);
  const [modeHome, modeAway] = argmaxCell(typical).split(":").map(Number);
  const typicalScores = scoresByOutcome(buildPriceSheet(typical).correctScore, toScoreGrid(typical, 5));
  check(() => assert.ok(masses.homeWinProb > masses.drawProb && masses.homeWinProb > masses.awayWinProb));
  check(() => assert.equal(sideOf(modeHome, modeAway), "draw", "Haeufigstes ist hier ein Remis"));
  check(() => assert.equal(typicalScores.home?.score, "2:1", "bester Heimsieg bei 2,1 : 1,1"));
  check(() => assert.match(modeSuffix(typicalScores, argmaxCell(typical)), /^ · \d+%$/));
  check(() => assert.equal(modeSuffix(typicalScores, "7:7"), "", "unbekanntes Ergebnis: keine Zahl"));

  // Der echte Bestand: jede Logzeile und jeder Schnappschuss liefert das gespeicherte
  // haeufigste Ergebnis als groesstes der drei, und ein Schnappschuss laesst keinen Ausgang leer.
  const rows = readFileSync(join(process.cwd(), "data", "forward_log.jsonl"), "utf-8")
    .split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as LoggedRow)
    .filter((r) => r.variants?.model?.topScores);
  const shown = [
    ...rows.map((r) => displayNumbersFromLog(r)),
    ...readKickoffSnapshots().map((s) => s.numbers),
  ];
  for (const n of shown) {
    const scores = scoresByOutcome(n.prices.correctScore, n.scoreGrid);
    const present = sides.flatMap((s) => (scores[s] ? [scores[s]!] : []));
    const largest = present.reduce((x, y) => (y.prob > x.prob ? y : x));
    check(() => assert.equal(largest.score, n.mostLikelyScore, "gespeichertes Haeufigstes nicht das groesste"));
    if (n.scoreGrid.length > 0) check(() => assert.equal(present.length, 3, "Schnappschuss mit leerem Ausgang"));
  }
});

// ---------------------------------------------------------------------------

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
  checkCount += seasonsFor("all").length;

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
      checkCount++;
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

// ---------------------------------------------------------------------------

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

  checkCount += compared;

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

// ---------------------------------------------------------------------------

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
  checkCount += plain.teams.size * 2;

  // Ein konstanter Gewichtsfaktor darf ebenfalls nichts aendern -- die geschlossene Form
  // ist ein Quotient, gemeinsame Faktoren kuerzen sich heraus.
  const scaled = fitPoissonModel(matches, avgHome, avgAway, {
    weights: new Float64Array(matches.length).fill(3.7),
  });
  for (const [team, strength] of plain.teams) {
    const other = scaled.teams.get(team)!;
    assert.ok(Math.abs(strength.attack - other.attack) < 1e-10, `skaliert attack ${team}`);
  }
  checkCount += plain.teams.size;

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
  checkCount += expectedFor.size;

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
  checkCount += sorted.length - 1;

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
  checkCount += plain.teams.size;
});

// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------

section("LLM-Kontext: Mapping und Guardrails", () => {
  function factor(overrides: Partial<LlmKeyFactor> = {}): LlmKeyFactor {
    return {
      team: "home",
      category: "absence",
      subject: "Testspieler",
      role: "forward",
      importance: "key",
      direction: "weakens",
      certainty: "confirmed",
      note: "Test",
      source: "https://example.org/a",
      ...overrides,
    };
  }

  // Spieltag-Schema: ein Aufruf liefert alle neun Partien.
  check(() => assert.equal(isValidMatchdayContext(null), false));
  check(() => assert.equal(isValidMatchdayContext({ matches: "keine Liste" }), false));
  check(() => assert.equal(isValidMatchdayContext({ matches: [] }), true));
  check(() =>
    assert.equal(
      isValidMatchdayContext({
        matches: [{ homeTeam: "A", awayTeam: "B", foundAnything: false, keyFactors: [], summary: "" }],
      }),
      true
    )
  );
  check(() =>
    assert.equal(
      isValidMatchdayContext({ matches: [{ homeTeam: "A" }] }),
      false,
      "eine kaputte Partie macht den ganzen Spieltag ungueltig"
    )
  );

  // Modellprofil: die API-Oberflaeche unterscheidet sich, und ein falsches Feld ist ein
  // harter Fehler statt einer stillen Verschlechterung.
  const haiku = { ...resolveModelProfile() };
  check(() => assert.ok(haiku.model.startsWith("claude-"), `Modell-ID: ${haiku.model}`));
  check(() =>
    assert.ok(
      haiku.webSearchType === "web_search_20260209" || haiku.webSearchType === "web_search_20250305",
      "gueltiger Websuche-Typ"
    )
  );
  check(() =>
    assert.ok(
      haiku.model !== "claude-haiku-4-5" || haiku.supportsEffort === false,
      "Haiku 4.5 lehnt output_config.effort ab -- darf nicht gesetzt werden"
    )
  );
  check(() =>
    assert.ok(
      haiku.model !== "claude-haiku-4-5" || haiku.webSearchType === "web_search_20250305",
      "Haiku 4.5 kennt die dynamische Filterung nicht"
    )
  );

  // Kostenschaetzung, geeicht an einer echten Messung statt an einer Annahme.
  //
  // Hier stand vorher eine Rechnung mit 16.000 Eingabe-Token auf acht Suchen und daraus die
  // Behauptung, die Suchgebuehr dominiere die Kosten. Beides war falsch: gemessen am
  // 2026-09-01 kostete ein Lauf mit acht Suchen 151.243 Eingabe-Token, weil in der
  // serverseitigen Suchschleife bei jeder Iteration der ganze angesammelte Kontext neu
  // abgerechnet wird. Die Gebuehr ist rund ein Drittel, die Token sind zwei Drittel.
  //
  // Die Zahlen unten sind genau dieser gemessene Lauf. Wandert die Schaetzung davon weg --
  // etwa weil jemand einen Preis anfasst -- soll das auffallen.
  const gemessen = { inputTokens: 151243, outputTokens: 1236, webSearches: 8 };
  const cost = estimateCostUsd(haiku, gemessen);
  check(() =>
    assert.ok(
      Math.abs(cost - 0.2374) < 0.01,
      `gemessener Lauf (3 Partien, 8 Suchen) kostet ~0.24 USD, geschaetzt: ${cost.toFixed(4)}`
    )
  );
  const searchShare = (gemessen.webSearches * SEARCH_USD_PER_REQUEST) / cost;
  check(() =>
    assert.ok(
      searchShare > 0.25 && searchShare < 0.45,
      `die Suchgebuehr ist rund ein Drittel der Kosten, nicht die Mehrheit: ` +
        `${(searchShare * 100).toFixed(0)}%`
    )
  );

  // Hochrechnung auf einen ganzen Spieltag mit dem gesetzten Suchbudget. Kein
  // Qualitaetsurteil, nur ein Riegel gegen eine stille Verzehnfachung: wer MAX_SEARCHES
  // hochdreht, soll die Kosten hier sehen.
  const spieltag = estimateCostUsd(haiku, { inputTokens: 265000, outputTokens: 6000, webSearches: 14 });
  check(() =>
    assert.ok(
      spieltag < 0.8,
      `ein Spieltag bleibt unter 0.80 USD (~27 USD/Saison): ${spieltag.toFixed(2)} USD`
    )
  );

  // Schema-Validierung: das Modell kann trotz Structured Outputs bei einer Verweigerung
  // etwas anderes liefern, und ein halb geparster Kontext waere schlimmer als keiner.
  check(() => assert.equal(isValidMatchContext(null), false));
  check(() => assert.equal(isValidMatchContext({}), false));
  check(() => assert.equal(isValidMatchContext({ homeTeam: "A", awayTeam: "B" }), false));
  check(() =>
    assert.equal(
      isValidMatchContext({ homeTeam: "A", awayTeam: "B", foundAnything: false, keyFactors: [], summary: "" }),
      true
    )
  );
  check(() =>
    assert.equal(
      isValidMatchContext({
        homeTeam: "A",
        awayTeam: "B",
        foundAnything: true,
        summary: "",
        keyFactors: [{ ...factor(), role: "kein-gueltiger-wert" }],
      }),
      false,
      "unbekannter Enum-Wert muss abgelehnt werden"
    )
  );

  // Richtung der Wirkung. Ein fehlender Heim-Stuermer senkt die Heim-Torerwartung.
  const homeForwardOut = aggregateFactors([factor({ role: "forward" })]);
  check(() => assert.ok(homeForwardOut.homeAttack < 0, "fehlender Stuermer senkt den Angriff"));
  check(() => assert.equal(homeForwardOut.homeDefense, 0, "Stuermer wirkt nicht defensiv"));

  // Ein fehlender Auswaerts-Torhueter erhoeht die Heim-Torerwartung -- genau der Kanal,
  // der der xG-Formkurve komplett fehlt.
  const awayKeeperOut = aggregateFactors([factor({ team: "away", role: "goalkeeper" })]);
  check(() => assert.ok(awayKeeperOut.awayDefense > 0, "fehlender Torhueter erhoeht Gegentore"));
  const awayKeeperExp = toLambdaExponents(awayKeeperOut);
  check(() => assert.ok(awayKeeperExp.home > 0, "und damit die Heim-Torerwartung"));
  check(() => assert.equal(awayKeeperExp.away, 0, "die Auswaerts-Torerwartung bleibt unberuehrt"));

  // Rueckkehrer drehen das Vorzeichen.
  const returning = aggregateFactors([factor({ category: "return", direction: "strengthens" })]);
  check(() => assert.ok(returning.homeAttack > 0, "Rueckkehrer hebt den Angriff"));

  // Sicherheitsgrad und Bedeutung skalieren monoton nach unten.
  const confirmedKey = Math.abs(aggregateFactors([factor()]).homeAttack);
  const likelyKey = Math.abs(aggregateFactors([factor({ certainty: "likely" })]).homeAttack);
  const reportedKey = Math.abs(aggregateFactors([factor({ certainty: "reported" })]).homeAttack);
  check(() => assert.ok(confirmedKey > likelyKey && likelyKey > reportedKey, "Sicherheit skaliert"));

  const regular = Math.abs(aggregateFactors([factor({ importance: "regular" })]).homeAttack);
  const squad = Math.abs(aggregateFactors([factor({ importance: "squad" })]).homeAttack);
  check(() => assert.ok(confirmedKey > regular && regular > squad, "Bedeutung skaliert"));

  // Abnehmender Grenzertrag: vier fehlende Stuermer sind nicht viermal so schlimm.
  const one = Math.abs(aggregateFactors([factor()]).homeAttack);
  const four = Math.abs(
    aggregateFactors([factor(), factor({ subject: "B" }), factor({ subject: "C" }), factor({ subject: "D" })])
      .homeAttack
  );
  check(() => assert.ok(four > one, "mehr Ausfaelle wirken staerker"));
  check(() => assert.ok(four < 4 * one, `aber unterlinear: ${four.toFixed(4)} statt ${(4 * one).toFixed(4)}`));

  // Leerer Kontext = keine Korrektur.
  const empty: LlmMatchContext = {
    homeTeam: "A",
    awayTeam: "B",
    foundAnything: false,
    keyFactors: [],
    summary: "",
  };
  const noAdj = toLlmAdjustment(empty);
  check(() => assert.equal(noAdj.homeLogAdj, 0));
  check(() => assert.equal(noAdj.awayLogAdj, 0));

  const untouched = applyAdjustment(1.8, 1.0, noAdj);
  check(() => assert.equal(untouched.lambdaHome, 1.8, "ohne Faktoren bleibt lambda gleich"));
  check(() => assert.equal(untouched.lambdaAway, 1.0));

  // Klammerung: selbst absurd viele Faktoren duerfen die Grenze nicht ueberschreiten.
  const many: LlmMatchContext = {
    ...empty,
    foundAnything: true,
    keyFactors: Array.from({ length: 25 }, (_, i) =>
      factor({ subject: `Spieler ${i}`, role: i % 2 === 0 ? "forward" : "midfielder" })
    ),
  };
  const clamped = toLlmAdjustment(many);
  check(() =>
    assert.ok(
      Math.abs(clamped.homeLogAdj) <= DEFAULT_LLM_MAX_LOG_ADJUSTMENT + 1e-12,
      `Klammerung greift: ${clamped.homeLogAdj}`
    )
  );

  // Anwendung: die geklammerte Korrektur wirkt multiplikativ und exakt. Nichts zwischen
  // Klammerung und Torerwartung darf noch an der Groesse drehen.
  const tight: LlmMatchContext = {
    ...empty,
    foundAnything: true,
    keyFactors: [
      factor({ role: "forward" }),
      factor({ role: "midfielder", subject: "B" }),
      factor({ team: "away", role: "goalkeeper", direction: "strengthens", subject: "C" }),
    ],
  };
  const tightAdj = toLlmAdjustment(tight);
  const applied = applyAdjustment(1.34, 1.3, tightAdj);
  check(() =>
    closeTo(applied.lambdaHome, 1.34 * Math.exp(tightAdj.homeLogAdj), 1e-12, "Heim exakt angewandt")
  );
  check(() =>
    closeTo(applied.lambdaAway, 1.3 * Math.exp(tightAdj.awayLogAdj), 1e-12, "Auswaerts exakt angewandt")
  );

  // Die Favoritensicherung ist am 2026-08-19 ausgebaut worden -- Begruendung und Messtabelle
  // stehen im Kopf von llmAdjustment.ts. Sie schuetzte das Tendenz-Etikett, das seit dem
  // Umbau gar nicht mehr bewertet wird, und verwarf dafuer in Tossup-Spielen die gesamte
  // Korrektur. Was bleibt, ist die Klammerung -- und die ist der Schutz, den dieser Test
  // festnagelt: egal welche Faktoren recherchiert werden, keine einzelne Ausgangs-
  // wahrscheinlichkeit darf sich um mehr als 20 Punkte bewegen. Ueber ein dichtes Raster
  // aller Lambda-Paare von 0,4 bis 3,0 liegt das gemessene Maximum bei 14,6 Punkten (bei
  // 3,00/3,00, also einem torreichen Gleichstand). Reisst dieser Test, ist die Klammerung
  // defekt.
  const MAX_SHIFT = 0.2;
  const rng = mulberry32(4242);
  let flipped = 0;
  let worstShift = 0;
  for (let trial = 0; trial < 300; trial++) {
    const lh = 0.4 + rng() * 2.6;
    const la = 0.4 + rng() * 2.6;
    const count = 1 + Math.floor(rng() * 4);
    const roles: LlmKeyFactor["role"][] = ["forward", "midfielder", "defender", "goalkeeper"];
    const factors = Array.from({ length: count }, (_, i) =>
      factor({
        subject: `S${i}`,
        team: rng() < 0.5 ? "home" : "away",
        role: roles[Math.floor(rng() * roles.length)],
        direction: rng() < 0.5 ? "weakens" : "strengthens",
      })
    );
    const adj = toLlmAdjustment({ ...empty, foundAnything: true, keyFactors: factors });
    const out = applyAdjustment(lh, la, adj);
    const before = outcomeProbsOf(lh, la);
    const after = outcomeProbsOf(out.lambdaHome, out.lambdaAway);
    worstShift = Math.max(
      worstShift,
      Math.abs(after.homeWinProb - before.homeWinProb),
      Math.abs(after.drawProb - before.drawProb),
      Math.abs(after.awayWinProb - before.awayWinProb)
    );
    if (argmaxOutcome(before) !== argmaxOutcome(after)) flipped++;
  }
  checkCount += 300;
  check(() =>
    assert.ok(
      worstShift <= MAX_SHIFT,
      `groesste Verschiebung ${(worstShift * 100).toFixed(1)} Punkte -- Klammerung defekt`
    )
  );
  // Die Gegenprobe zum Ausbau: in knappen Spielen MUSS die Tendenz jetzt kippen koennen.
  // Baut jemand die Sicherung wieder ein, ohne die Messtabelle zu schlagen, faellt genau
  // dieser Check.
  check(() =>
    assert.ok(flipped > 0, "keine einzige Tendenz gekippt -- ist die Favoritensicherung zurueck?")
  );

  // Die Pipeline muss den Kontext auch tatsaechlich verwenden -- und ohne ihn identisch
  // rechnen wie vorher.
  const model = buildLeagueModel(loadAllMatches().filter((m) => m.season < "2025"));
  const withoutLlm = predictPipeline({
    model,
    homeTeam: "Bayern Munich",
    awayTeam: "Augsburg",
  });
  const withLlmContext = predictPipeline({
    model,
    homeTeam: "Bayern Munich",
    awayTeam: "Augsburg",
    llmContext: {
      ...empty,
      foundAnything: true,
      keyFactors: [factor({ role: "forward", importance: "key", certainty: "confirmed" })],
    },
  });
  check(() => assert.equal(withoutLlm.llmAdjustment, null, "ohne Kontext keine Korrektur"));
  check(() => assert.ok(withLlmContext.llmAdjustment !== null, "mit Kontext eine Korrektur"));
  check(() =>
    assert.ok(
      withLlmContext.expectedHomeGoals < withoutLlm.expectedHomeGoals,
      "fehlender Heim-Stuermer muss die Heim-Torerwartung senken"
    )
  );
  check(() =>
    closeTo(
      withLlmContext.formLambdaHome,
      withoutLlm.formLambdaHome,
      1e-12,
      "die Lambdas VOR der Korrektur bleiben unveraendert"
    )
  );
});

// ---------------------------------------------------------------------------

section("FotMob fuellt xG-Luecken, ohne Understat anzufassen", () => {
  const understat = (date: string, home: string, away: string, hx: number, ax: number): XgMatch => ({
    season: "2026", date, homeTeam: home, awayTeam: away, homeGoals: 1, awayGoals: 1, homeXG: hx, awayXG: ax,
  });
  const existing = [
    understat("2026-11-01 14:30:00", "Bayern Munich", "Werder Bremen", 2.9, 0.7),
    understat("2026-10-25 16:30:00", "FC Cologne", "Mainz 05", 1.4, 1.1),
  ];
  const fallback: XgMatch[] = [
    // Dasselbe Spiel wie oben, andere Werte: der Understat-Eintrag muss gewinnen.
    { ...understat("2026-11-01 14:30:00", "Bayern Munich", "Werder Bremen", 2.5, 0.6), source: "fotmob" },
    { ...understat("2026-11-08 18:30:00", "Hoffenheim", "Schalke 04", 2.23, 2.6), source: "fotmob" },
  ];
  const merged = mergeFallbackXg(existing, fallback);

  check(() => assert.equal(merged.length, 3, "zwei bestehende plus ein neues Spiel"));
  check(() =>
    assert.equal(
      merged.find((m) => m.homeTeam === "Bayern Munich")?.homeXG,
      2.9,
      "bestehender Understat-Wert bleibt, FotMob ueberschreibt nichts"
    )
  );
  check(() =>
    assert.deepEqual(
      merged.map((m) => m.date),
      ["2026-10-25 16:30:00", "2026-11-01 14:30:00", "2026-11-08 18:30:00"],
      "chronologisch sortiert -- buildXgIndex verlaesst sich auf die Reihenfolge"
    )
  );
  check(() => assert.equal(merged[merged.length - 1]?.source, "fotmob", "Lueckenfueller sind markiert"));

  check(() => assert.equal(toUnderstatName("Bayern München"), "Bayern Munich"));
  check(() => assert.equal(toUnderstatName("1. FC Köln"), "FC Cologne"));
  check(() => assert.equal(toUnderstatName("RB Leipzig"), "RasenBallsport Leipzig"));
  check(() => assert.equal(toUnderstatName("Elversberg"), "Elversberg", "gleiche Schreibweise geht 1:1 durch"));
  check(() =>
    assert.throws(() => toUnderstatName("Phantasia 09"), /FOTMOB_TO_UNDERSTAT/, "unbekannter Name laeuft laut auf")
  );
  // Jede Zuordnung muss auf einen Namen zeigen, den computeXgForm auch nachschlaegt.
  const understatNames = new Set(Object.values(OUR_NAME_TO_UNDERSTAT));
  for (const [fotmob, mapped] of Object.entries(FOTMOB_TO_UNDERSTAT)) {
    check(() => assert.ok(understatNames.has(mapped), `${fotmob} -> "${mapped}" ist kein Understat-Name`));
  }

  check(() => assert.equal(toUnderstatDate("2026-11-08T18:30:00Z"), "2026-11-08 18:30:00"));
  check(() => assert.equal(toUnderstatDate("2026-11-08T18:30:00.000Z"), "2026-11-08 18:30:00"));
});

section("xG-Feed deckt die Ergebnis-CSV", () => {
  // VERBESSERUNGEN.md, Punkt 2: fehlt einem Team ein Spiel dieser Saison im xG-Feed, zieht
  // die eingefrorene Formkurve ein Spiel der Vorsaison ins Fenster. refreshSeasonData laesst
  // so ein Ergebnis deshalb nicht ins Repo; hier wird geprueft, dass die Erkennung stimmt und
  // dass der echte Datenstand sauber ist.
  const bayern = "Bayern Munich";
  const koeln = "FC Koln";
  const bayernXg = OUR_NAME_TO_UNDERSTAT[bayern];
  const koelnXg = OUR_NAME_TO_UNDERSTAT[koeln];
  check(() => assert.ok(bayernXg && koelnXg, "Testteams haben eine Understat-Zuordnung"));
  const row = (season: string, home: string, away: string) => ({ season, homeTeam: home, awayTeam: away });

  const results = [row("2026", bayern, koeln), row("2026", koeln, bayern), row("2025", bayern, koeln)];
  const complete = [row("2026", bayernXg, koelnXg), row("2026", koelnXg, bayernXg), row("2025", bayernXg, koelnXg)];

  check(() => assert.deepEqual(xgCoverageGaps("2026", results, complete), [], "vollstaendig: keine Luecke"));
  check(() =>
    assert.deepEqual(
      xgCoverageGaps("2026", results, complete.slice(1)),
      [
        { team: bayern, xgName: bayernXg, results: 2, xg: 1 },
        { team: koeln, xgName: koelnXg, results: 2, xg: 1 },
      ],
      "ein fehlendes Spiel trifft beide Teams"
    )
  );
  check(() =>
    assert.deepEqual(
      xgCoverageGaps("2026", results.slice(0, 1), complete),
      [],
      "Feed weiter als die CSV ist harmlos -- das Fenster bleibt in der Saison"
    )
  );
  check(() =>
    assert.deepEqual(
      xgCoverageGaps("2026", results, [...complete.slice(0, 2)]),
      [],
      "die Vorsaison zaehlt nicht mit"
    )
  );
  check(() =>
    assert.deepEqual(
      xgCoverageGaps("2026", [row("2026", "Phantasia 09", bayern)], [row("2026", bayernXg, "X")]),
      [],
      "Team ohne Zuordnung bleibt aussen vor (Form 0, nicht verschoben)"
    )
  );

  check(() => assert.deepEqual(xgDuplicatePairings("2026", complete), [], "Hin- und Rueckspiel sind kein Duplikat"));
  check(() =>
    assert.deepEqual(
      xgDuplicatePairings("2026", [...complete, row("2026", bayernXg, koelnXg), row("2025", koelnXg, bayernXg)]),
      [`${bayernXg} - ${koelnXg}`],
      "dieselbe Paarung zweimal in einer Saison ist ein Duplikat, die Vorsaison nicht"
    )
  );

  // Echter Stand. Schlaegt das an, steht ein halber Datenstand im Repo.
  const xgRows = JSON.parse(readFileSync(join(process.cwd(), "data", "xg_bundesliga.json"), "utf-8")) as XgMatch[];
  const realResults = loadAllMatches();
  const season = deriveSeasonFromDate(new Date());
  check(() =>
    assert.deepEqual(
      xgCoverageGaps(season, realResults, xgRows),
      [],
      `xG-Feed fuehrt nicht alle Spiele der Saison ${season} -- npm run refresh`
    )
  );
  check(() => assert.deepEqual(xgDuplicatePairings(season, xgRows), [], "doppelte Paarung im echten xG-Feed"));
  // Gegenprobe am echten Stand: das letzte Bayern-Spiel aus dem Feed genommen, genau der
  // Zustand aus Punkt 2 (nachgestellt am 10.09.2026). Die Erkennung muss ihn sehen.
  let lastBayern = -1;
  xgRows.forEach((m, i) => {
    if (m.season === season && (m.homeTeam === bayernXg || m.awayTeam === bayernXg)) lastBayern = i;
  });
  if (lastBayern >= 0) {
    const lagging = xgRows.filter((_, i) => i !== lastBayern);
    check(() =>
      assert.ok(
        xgCoverageGaps(season, realResults, lagging).some((g) => g.team === bayern && g.xg === g.results - 1),
        "ein haengender Feed am echten Stand wird erkannt"
      )
    );
    // Dieselbe Gegenprobe je Partie: genau dieses eine Spiel muss als fehlend erscheinen.
    check(() =>
      assert.equal(
        missingXgMatches(season, realResults, lagging).length,
        1,
        "der Abgleich je Partie findet genau das herausgenommene Spiel"
      )
    );
  }
  check(() =>
    assert.deepEqual(missingXgMatches(season, realResults, xgRows), [], "echter Stand: keine Partie ohne xG")
  );
});

// data/xg_nachtrag.json (src/data/xgNachtrag.ts). Anlass: ab dem 02.12.2026 lieferten weder
// Understat noch FotMob, und Spieltag 12 kam nicht ins Repo. Geprueft wird, dass ein
// eingetragener Wert genau dort landet, wo er hingehoert, und dass ein Tippfehler laut wird
// statt still eine falsche Formkurve zu erzeugen.
section("xG von Hand nachtragen", () => {
  const res = (home: string, away: string, hg: number, ag: number, season = "2026") => ({
    season,
    homeTeam: home,
    awayTeam: away,
    homeGoals: hg,
    awayGoals: ag,
  });
  const feed = (home: string, away: string, season = "2026") => ({
    season,
    homeTeam: OUR_NAME_TO_UNDERSTAT[home],
    awayTeam: OUR_NAME_TO_UNDERSTAT[away],
  });
  const results = [
    res("Bayern Munich", "Paderborn", 4, 0),
    res("RB Leipzig", "Mainz", 2, 1),
    res("Bayern Munich", "Paderborn", 3, 1, "2025"),
  ];
  const xgFeed = [feed("RB Leipzig", "Mainz"), feed("Bayern Munich", "Paderborn", "2025")];

  const missing = missingXgMatches("2026", results, xgFeed);
  check(() =>
    assert.deepEqual(
      missing,
      [{ homeTeam: "Bayern Munich", awayTeam: "Paderborn", homeGoals: 4, awayGoals: 0 }],
      "es fehlt genau die Partie dieser Saison -- dieselbe Paarung der Vorsaison zaehlt nicht"
    )
  );
  check(() =>
    assert.deepEqual(
      missingXgMatches("2026", results, [...xgFeed, feed("Bayern Munich", "Paderborn")]),
      [],
      "vollstaendig: nichts fehlt"
    )
  );
  check(() =>
    assert.deepEqual(
      missingXgMatches("2026", [res("Phantasia 09", "Bayern Munich", 1, 1)], []),
      [],
      "Team ohne Zuordnung: keine Luecke, wie in xgCoverageGaps"
    )
  );

  const fixtures = [
    { homeTeam: "Bayern Munich", awayTeam: "Paderborn", date: "2026-12-04T20:30:00", matchday: 12 },
    { homeTeam: "RB Leipzig", awayTeam: "Mainz", date: "2026-12-05T15:30:00", matchday: 12 },
  ];
  const datei = (eintraege: unknown[]) => JSON.stringify({ hinweis: "Test", eintraege });
  const eintrag = (homeXG: unknown, awayXG: unknown, extra: Record<string, unknown> = {}) => ({
    season: "2026",
    matchday: 12,
    homeTeam: "Bayern Munich",
    awayTeam: "Paderborn",
    homeXG,
    awayXG,
    quelle: "",
    ...extra,
  });

  // Eingetragen: ein Feed-Eintrag mit Understat-Namen, Anstoss in UTC und den Toren der CSV.
  {
    const { filled, open } = fillFromNachtrag(
      "2026",
      parseXgNachtrag(datei([eintrag(2.85, 0.41)])),
      missing,
      fixtures
    );
    check(() => assert.equal(open.length, 0, "eingetragene Partie ist nicht mehr offen"));
    check(() =>
      assert.deepEqual(
        filled,
        [
          {
            season: "2026",
            date: "2026-12-04 19:30:00",
            homeTeam: "Bayern Munich",
            awayTeam: "Paderborn",
            homeGoals: 4,
            awayGoals: 0,
            homeXG: 2.85,
            awayXG: 0.41,
            source: "nachtrag",
          },
        ],
        "20:30 Berliner Winterzeit ist 19:30 UTC, wie bei Understat; Tore aus der CSV, markiert als Nachtrag"
      )
    );
  }
  {
    const { filled, open } = fillFromNachtrag(
      "2026",
      parseXgNachtrag(datei([eintrag(null, null)])),
      missing,
      fixtures
    );
    check(() => assert.equal(filled.length, 0, "null wird nicht als 0 gelesen"));
    check(() => assert.equal(open.length, 1, "null heisst: noch offen"));
  }
  {
    const { filled } = fillFromNachtrag(
      "2026",
      parseXgNachtrag(datei([eintrag(1.1, 0.9, { season: "2025" })])),
      missing,
      fixtures
    );
    check(() =>
      assert.equal(filled.length, 0, "ein Eintrag der Vorsaison fuellt nicht dieselbe Paarung dieser Saison")
    );
  }
  check(() =>
    assert.throws(
      () => fillFromNachtrag("2026", parseXgNachtrag(datei([eintrag(1.1, 0.9)])), missing, []),
      /fixtures\.json/,
      "ohne Anstosszeit kein Einsortieren"
    )
  );

  // Tippfehler werden laut, mit Eintrag und Feld.
  check(() => assert.throws(() => parseXgNachtrag(datei([eintrag(1.2, null)])), /nur einer der beiden/));
  check(() => assert.throws(() => parseXgNachtrag(datei([eintrag("1,23", 0.4)])), /kein xG-Wert/, "Komma statt Punkt"));
  check(() => assert.throws(() => parseXgNachtrag(datei([eintrag(123, 0.4)])), /kein xG-Wert/, "verrutschter Dezimalpunkt"));
  check(() => assert.throws(() => parseXgNachtrag(datei([eintrag(-0.1, 0.4)])), /kein xG-Wert/, "negativ"));
  check(() =>
    assert.throws(
      () => parseXgNachtrag(datei([eintrag(1, 1, { homeTeam: "FC Bayern München" })])),
      /kein bekannter Teamname/,
      "Namen wie in fixtures.json, nicht die offiziellen"
    )
  );
  check(() => assert.throws(() => parseXgNachtrag(datei([eintrag(1, 1), eintrag(2, 2)])), /zweimal/));
  check(() => assert.throws(() => parseXgNachtrag('{"eintraege": [ {"season": "2026"} '), /kein gueltiges JSON/));
  check(() => assert.throws(() => parseXgNachtrag("[]"), /"eintraege"/));
  check(() => assert.throws(() => parseXgNachtrag(datei([eintrag(1, 1, { season: "26/27" })])), /Startjahr/));

  // Die Vorlage aus der Fehlermeldung laesst sich unveraendert einfuegen und bleibt offen.
  const ausVorlage = parseXgNachtrag(`{"eintraege": [\n${nachtragTemplate("2026", missing, fixtures)}\n]}`);
  check(() =>
    assert.deepEqual(
      ausVorlage.map((e) => [e.season, e.matchday, e.homeTeam, e.awayTeam, e.homeXG, e.awayXG]),
      [["2026", 12, "Bayern Munich", "Paderborn", null, null]],
      "die Vorlage ist gueltiges JSON mit Spieltag und null"
    )
  );

  check(() =>
    assert.deepEqual(
      unknownNachtragPairings(
        "2026",
        parseXgNachtrag(datei([eintrag(1, 1, { homeTeam: "Paderborn", awayTeam: "Bayern Munich" })])),
        fixtures
      ).map((e) => e.homeTeam),
      ["Paderborn"],
      "Heim und Gast vertauscht wird erkannt"
    )
  );

  // Echter Stand: die Datei im Repo ist lesbar, und jeder Eintrag der laufenden Saison nennt
  // eine Partie aus dem Spielplan. Ein Tippfehler faellt damit bei npm test auf, nicht erst
  // im naechsten Ergebnislauf, der die Datei braucht.
  const echt = readXgNachtrag(join(process.cwd(), "data"));
  const echteFixtures = JSON.parse(readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8"));
  check(() =>
    assert.deepEqual(
      unknownNachtragPairings(deriveSeasonFromDate(new Date()), echt, echteFixtures).map(
        (e) => `${e.homeTeam} - ${e.awayTeam}`
      ),
      [],
      "data/xg_nachtrag.json nennt eine Paarung, die es im Spielplan nicht gibt"
    )
  );

  // Die Anleitung im Alarm: steht eine Partie schon mit null in der Datei, ist nur noch
  // auszufuellen; eine zweite Zeile fuer sie waere ein Fehler ("steht zweimal in der Datei").
  const leipzig = { homeTeam: "RB Leipzig", awayTeam: "Mainz" };
  const anleitung = nachtragAnleitung(
    "2026",
    [...missing, leipzig],
    parseXgNachtrag(datei([eintrag(null, null)])),
    fixtures
  ).join("\n");
  check(() => assert.match(anleitung, /nur noch null durch die Zahlen ersetzen: Bayern Munich - Paderborn\./));
  check(() => assert.ok(anleitung.includes(nachtragTemplate("2026", [leipzig], fixtures)), "Vorlage fuer die uebrige"));
  check(() =>
    assert.ok(!anleitung.includes(nachtragTemplate("2026", missing, fixtures)), "keine zweite Zeile fuer die vorhandene")
  );
  check(() =>
    assert.doesNotMatch(anleitung, /Heim und Gast vertauscht/, "ohne vertauschte Paarung kein Hinweis darauf")
  );
});

// xG aus den Spalten HxG und AxG (src/data/footballDataXg.ts). Seit dem 27.12.2026 der
// automatische Ersatz fuer Understat. Geprueft wird vor allem, dass ein leeres oder kaputtes
// Feld als "fehlt" zaehlt und nicht als 0: eine Null waere ein Spiel ohne jede Chance und zoege
// die Formkurve herunter, ohne dass etwas rot wird.
section("xG aus football-data", () => {
  const xg = (HxG: string | undefined, AxG: string | undefined) =>
    footballDataXgOf({ HomeTeam: "Mainz", ...(HxG === undefined ? {} : { HxG }), ...(AxG === undefined ? {} : { AxG }) });
  check(() => assert.deepEqual(xg("4.06", "0.78"), [4.06, 0.78]));
  check(() => assert.deepEqual(xg("0", "6.23"), [0, 6.23], "eine Mannschaft ohne Torschuss gibt es"));
  check(() => assert.equal(xg("0", "0"), null, "null zu null ist ein Platzhalter, kein Spiel"));
  check(() => assert.equal(xg("", ""), null, "leer heisst: noch nicht da"));
  check(() => assert.equal(xg("  ", "1.2"), null, "Leerzeichen sind keine 0"));
  check(() => assert.equal(xg("1.2", ""), null, "ein halbes Paar zaehlt nicht"));
  check(() => assert.equal(xg(undefined, undefined), null, "Spalten fehlen ganz, wie in jeder frueheren Saison"));
  check(() => assert.equal(xg("n/a", "1.2"), null));
  check(() => assert.equal(xg("-0.3", "1.2"), null));
  check(() => assert.equal(xg("123", "1.2"), null, "verrutschter Dezimalpunkt"));

  const fixtures = [
    { homeTeam: "FC Koln", awayTeam: "RB Leipzig", date: "2026-12-12T15:30:00", matchday: 13 },
    { homeTeam: "Mainz", awayTeam: "Freiburg", date: "2026-12-13T15:30:00", matchday: 13 },
  ];
  const missing = [
    { homeTeam: "FC Koln", awayTeam: "RB Leipzig", homeGoals: 1, awayGoals: 2 },
    { homeTeam: "Mainz", awayTeam: "Freiburg", homeGoals: 0, awayGoals: 0 },
  ];
  const { filled, open } = fillFromFootballData(
    "2026",
    [
      // Andere Tore und ein anderer Tag als bei uns: die Paarung entscheidet, und Tore und
      // Anstosszeit kommen aus Ergebnis-CSV und Spielplan.
      { Date: "13/12/2026", HomeTeam: "FC Koln", AwayTeam: "RB Leipzig", FTHG: "9", FTAG: "9", HxG: "0.9", AxG: "1.75" },
      { Date: "13/12/2026", HomeTeam: "Mainz", AwayTeam: "Freiburg", FTHG: "0", FTAG: "0", HxG: "", AxG: "" },
      { Date: "20/04/2027", HomeTeam: "Freiburg", AwayTeam: "Mainz", FTHG: "1", FTAG: "1", HxG: "1.1", AxG: "1.3" },
    ],
    missing,
    fixtures
  );
  check(() =>
    assert.deepEqual(filled, [
      {
        season: "2026",
        date: "2026-12-12 14:30:00",
        homeTeam: OUR_NAME_TO_UNDERSTAT["FC Koln"],
        awayTeam: OUR_NAME_TO_UNDERSTAT["RB Leipzig"],
        homeGoals: 1,
        awayGoals: 2,
        homeXG: 0.9,
        awayXG: 1.75,
        source: "football-data",
      },
    ])
  );
  check(() => assert.deepEqual(open, [missing[1]], "leeres xG bleibt offen, und das Rueckspiel fuellt nicht das Hinspiel"));

  // Echter Stand: gehoert HxG wirklich zur Heimmannschaft? Vertauschte Spalten fielen sonst
  // nirgends auf. Verglichen wird mit dem Feed, der ueberwiegend aus anderen Quellen stammt.
  const season = deriveSeasonFromDate(new Date());
  const feed = new Map(
    (JSON.parse(readFileSync(join(process.cwd(), "data", "xg_bundesliga.json"), "utf-8")) as XgMatch[])
      .filter((m) => m.season === season && m.source !== "football-data")
      .map((m) => [`${m.homeTeam}|${m.awayTeam}`, m])
  );
  const suffix = `${season.slice(2)}${String(Number(season) + 1).slice(2)}`;
  let same = 0;
  let swapped = 0;
  let compared = 0;
  if (DATA_FILES.some((f) => f.name === `D1_${suffix}.csv`)) {
    const rows: Record<string, string>[] = parseCsv(
      readFileSync(join(process.cwd(), "data", `D1_${suffix}.csv`), "utf-8"),
      { columns: true, skip_empty_lines: true, bom: true }
    );
    for (const row of rows) {
      const pair = footballDataXgOf(row);
      const m = feed.get(`${OUR_NAME_TO_UNDERSTAT[row.HomeTeam]}|${OUR_NAME_TO_UNDERSTAT[row.AwayTeam]}`);
      if (!pair || !m) continue;
      compared++;
      same += Math.abs(pair[0] - m.homeXG) + Math.abs(pair[1] - m.awayXG);
      swapped += Math.abs(pair[1] - m.homeXG) + Math.abs(pair[0] - m.awayXG);
    }
  }
  if (compared >= 20) {
    check(() =>
      assert.ok(
        same < swapped / 2,
        `HxG/AxG passen nicht zum Feed: Abweichung ${same.toFixed(1)} gegen ${swapped.toFixed(1)} vertauscht (${compared} Spiele)`
      )
    );
  }
});

// Der ganze Abruf, gegen nachgestellte Quellen (refreshProbe.ts). Bis zum 27.12.2026 brach er ab,
// sobald einer Partie das xG fehlte; seitdem haelt er genau diese Partie zurueck. Das ist der
// Schritt, der die echten Datendateien schreibt, deshalb hier der Durchlauf und nicht nur die
// Einzelteile.
section("Ergebnisse ohne xG bleiben draussen", () => {
  const HEADER = "Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR,HxG,AxG,AvgCH";
  // Zwei Partien im Bestand, zwei neue. Alle vier sind bei OpenLigaDB beendet.
  const bayern = "D1,28/08/2026,Bayern Munich,Stuttgart,5,1,H,4.06,0.78,1.20";
  const dortmund = "D1,29/08/2026,Dortmund,Mainz,2,0,H,1.90,0.60,1.55";
  const stuttgart = "D1,04/09/2026,Stuttgart,Dortmund,1,1,D,1.31,1.42,2.40";
  const mainz = "D1,05/09/2026,Mainz,Bayern Munich,0,3,A,0.44,2.95,7.10";
  const csv = (...rows: string[]) => `${[HEADER, ...rows].join("\n")}\n`;
  const ohneXg = (row: string) => row.split(",").map((v, i) => (i === 7 || i === 8 ? "" : v)).join(",");

  const partien: [string, string, string, string, [number, number], [number, number]][] = [
    ["Bayern Munich", "Stuttgart", "2026-08-28T20:30:00", "2026-08-28 18:30:00", [5, 1], [3.9, 0.7]],
    ["Dortmund", "Mainz", "2026-08-29T15:30:00", "2026-08-29 13:30:00", [2, 0], [1.8, 0.5]],
    ["Stuttgart", "Dortmund", "2026-09-04T20:30:00", "2026-09-04 18:30:00", [1, 1], [1.2, 1.5]],
    ["Mainz", "Bayern Munich", "2026-09-05T15:30:00", "2026-09-05 13:30:00", [0, 3], [0.4, 3.1]],
  ];
  const fixtures = partien.map(([homeTeam, awayTeam, date], i) => ({ homeTeam, awayTeam, date, matchday: i < 2 ? 1 : 2 }));
  type UnderstatMatch = Extract<ProbeScenario["understat"], unknown[]>[number] & { xg: [number, number] };
  const understat = partien.map(([h, a, , date, goals, xg]): UnderstatMatch => ({
    homeTeam: OUR_NAME_TO_UNDERSTAT[h],
    awayTeam: OUR_NAME_TO_UNDERSTAT[a],
    date,
    goals,
    xg,
  }));
  const feed: XgMatch[] = understat.slice(0, 2).map((m) => ({
    season: "2026",
    date: m.date,
    homeTeam: m.homeTeam,
    awayTeam: m.awayTeam,
    homeGoals: m.goals[0],
    awayGoals: m.goals[1],
    homeXG: m.xg[0],
    awayXG: m.xg[1],
  }));
  const basis: ProbeScenario = {
    csv: csv(bayern, dortmund),
    xg: feed,
    fixtures,
    nachtrag: [],
    openLiga: partien.map(([homeTeam, awayTeam, , utc, goals]) => ({
      homeTeam,
      awayTeam,
      kickoff: `${utc.replace(" ", "T")}Z`,
      goals,
    })),
    understat: null,
    footballData: csv(bayern, dortmund, stuttgart, mainz),
  };
  const nachtragMainz = { season: "2026", homeTeam: "Mainz", awayTeam: "Bayern Munich", homeXG: 0.51, awayXG: 2.88 };

  const szenarien: Record<string, Partial<ProbeScenario>> = {
    vollstaendig: {},
    eineFehlt: { footballData: csv(bayern, dortmund, stuttgart) },
    zeileOhneXg: { footballData: csv(bayern, dortmund, stuttgart, ohneXg(mainz)) },
    footballDataWeg: { footballData: null },
    vonHand: { nachtrag: [nachtragMainz] },
    understatZurueck: { understat },
    understatHinktNach: { understat: understat.slice(0, 2), footballData: csv(bayern, dortmund, stuttgart) },
    understatNurTeilweise: { understat: understat.slice(0, 1), footballData: null },
    understatOhneXg: { understat: understat.map((m, i) => (i === 3 ? { ...m, xg: null } : m)) },
    understatOhneListe: { understat: "ohneListe" },
    bestandOhneXg: { csv: csv(bayern, ohneXg(dortmund)), xg: feed.slice(0, 1), footballData: null },
    ohneErgebnisse: { openLiga: null, understat },
  };

  const dir = mkdtempSync(join(tmpdir(), "tippki-probe-"));
  const lauf: Record<string, ProbeResult> = {};
  try {
    const child = spawnSync(
      process.execPath,
      [...process.execArgv, join(process.cwd(), "src", "scripts", "refreshProbe.ts")],
      {
        cwd: dir,
        input: JSON.stringify(Object.values(szenarien).map((s) => ({ ...basis, ...s }))),
        encoding: "utf-8",
        maxBuffer: 16 * 1024 * 1024,
      }
    );
    check(() => assert.equal(child.status, 0, `refreshProbe abgebrochen: ${child.stderr}`));
    const results: ProbeResult[] = child.status === 0 ? JSON.parse(child.stdout) : [];
    Object.keys(szenarien).forEach((name, i) => (lauf[name] = results[i]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (!lauf.vollstaendig) return;

  const paarungen = (text: string) =>
    (parseCsv(text, { columns: true, skip_empty_lines: true }) as Record<string, string>[]).map((r) => r.HomeTeam);
  const offen = (r: ProbeResult) => r.summary?.held.map((m) => m.homeTeam);

  // football-data hat alles: beide neuen Partien kommen herein, mit Quote und xG.
  {
    const r = lauf.vollstaendig;
    check(() => assert.equal(r.error, undefined));
    check(() => assert.deepEqual(r.summary?.xgFilled, { nachtrag: 0, footballData: 2, fotmob: 0 }));
    check(() => assert.deepEqual(offen(r), []));
    check(() => assert.deepEqual([r.summary?.resultsCount, r.summary?.xgCount, r.summary?.oddsCount], [4, 4, 4]));
    check(() => assert.equal(r.csv, csv(bayern, dortmund, stuttgart, mainz)));
    check(() => assert.deepEqual(r.xg.slice(0, 2), feed, "bestehende Eintraege bleiben, wie sie sind"));
    check(() =>
      assert.deepEqual(
        [r.xg[3].date, r.xg[3].homeXG, r.xg[3].awayXG, r.xg[3].homeGoals, r.xg[3].awayGoals, r.xg[3].source],
        ["2026-09-05 13:30:00", 0.44, 2.95, 0, 3, "football-data"]
      )
    );
    check(() => assert.equal(r.askedFotmob, false, "fehlt nichts mehr, wird FotMob nicht gefragt"));
  }

  // Eine Partie fehlt noch: nur sie bleibt draussen, die andere kommt herein.
  for (const name of ["eineFehlt", "zeileOhneXg", "understatHinktNach"]) {
    const r = lauf[name];
    check(() => assert.equal(r.error, undefined, `${name}: kein Abbruch`));
    check(() => assert.deepEqual(offen(r), ["Mainz"], `${name}: genau die Partie ohne xG wartet`));
    check(() => assert.deepEqual(paarungen(r.csv), ["Bayern Munich", "Dortmund", "Stuttgart"], name));
    check(() => assert.equal(r.xg.length, 3, `${name}: Feed und CSV passen zusammen`));
    check(() => assert.deepEqual([r.summary?.resultsCount, r.summary?.oddsCount], [3, 3], `${name}: Zurueckgehaltene zaehlen nicht`));
    check(() => assert.equal(r.askedFotmob, true, `${name}: vorher wurde FotMob noch gefragt`));
  }

  // football-data antwortet nicht: beide warten, und die Dateien aendern sich um kein Zeichen.
  // Sonst committete jeder Lauf am Spielabend eine Aenderung, die keine ist.
  {
    const r = lauf.footballDataWeg;
    check(() => assert.equal(r.error, undefined, "ein Ausfall von football-data ist kein Fehler"));
    check(() => assert.deepEqual(offen(r), ["Stuttgart", "Mainz"]));
    check(() => assert.equal(r.csv, basis.csv));
    check(() => assert.deepEqual(r.xg, basis.xg));
    check(() => assert.equal(r.summary?.oddsUnreachable, true));
    check(() => assert.match(r.summary?.footballDataError ?? "", /nicht erreichbar/));
  }

  // Von Hand eingetragen geht vor football-data: es ist ausdruecklich so gewollt.
  {
    const r = lauf.vonHand;
    check(() => assert.deepEqual(r.summary?.xgFilled, { nachtrag: 1, footballData: 1, fotmob: 0 }));
    check(() => assert.deepEqual([r.xg[3].homeXG, r.xg[3].source], [0.51, "nachtrag"]));
  }

  // Understat ist zurueck: seine Werte ersetzen die ganze Saison, wie bisher.
  {
    const r = lauf.understatZurueck;
    check(() => assert.equal(r.summary?.xgSource, "understat"));
    check(() => assert.deepEqual(r.xg.map((m) => m.homeXG), partien.map((p) => p[5][0])));
    check(() => assert.ok(r.xg.every((m) => m.source === undefined), "kein Lueckenfueller uebrig"));
  }

  // Understat ist zurueck, fuehrt aber erst eine der beiden alten Partien. Die andere behaelt den
  // Wert, den wir schon hatten.
  {
    const r = lauf.understatNurTeilweise;
    check(() => assert.equal(r.error, undefined));
    check(() => assert.deepEqual(r.xg, feed, "nichts verloren"));
    check(() => assert.deepEqual(offen(r), ["Stuttgart", "Mainz"]));
  }

  // Understat fuehrt eine Partie als beendet, aber ohne xG. Daraus darf keine 0 werden.
  {
    const r = lauf.understatOhneXg;
    check(() => assert.deepEqual(r.xg.map((m) => m.source), [undefined, undefined, undefined, "football-data"]));
    check(() => assert.deepEqual([r.xg[3].homeXG, r.xg[3].awayXG], [0.44, 2.95]));
  }

  // JSON ohne Spielliste zaehlt wie eine Stoerung, nicht wie eine leere Saison.
  {
    const r = lauf.understatOhneListe;
    check(() => assert.deepEqual([r.summary?.xgSource, r.summary?.xgCount], ["bestand", 4]));
    check(() => assert.match(r.summary?.understatError ?? "", /ohne Spielliste/));
  }

  // Ein Ergebnis im Bestand hat kein xG, und keine Quelle liefert es: Abbruch, laut, und ohne
  // etwas zu loeschen oder halb geschrieben zu lassen.
  {
    const r = lauf.bestandOhneXg;
    check(() => assert.match(r.error ?? "", /Im Bestand stehen 1 Ergebnis\(se\)/));
    check(() => assert.match(r.error ?? "", /Dortmund - Mainz 2:0/));
    check(() => assert.equal(r.csv, csv(bayern, ohneXg(dortmund)), "nach dem Abbruch steht die CSV wie vorher"));
    check(() => assert.deepEqual(r.xg, feed.slice(0, 1), "und der Feed auch"));
  }

  // Scheitert OpenLigaDB, darf das eben geholte Understat-xG nicht allein liegen bleiben.
  {
    const r = lauf.ohneErgebnisse;
    check(() => assert.match(r.error ?? "", /OpenLigaDB/));
    check(() => assert.equal(r.csv, basis.csv));
    check(() => assert.deepEqual(r.xg, basis.xg));
  }

  // Das Zurueckhalten selbst: uebrige Zeilen und Spalten bleiben, Felder mit Komma auch.
  const file = join(mkdtempSync(join(tmpdir(), "tippki-held-")), "D1_test.csv");
  try {
    const mitKomma = 'D1,28/08/2026,Bayern Munich,Stuttgart,5,1,H,4.06,0.78,"1,20"';
    writeFileSync(file, csv(mitKomma, mainz));
    check(() => assert.equal(withholdResults(file, new Set()), 0));
    check(() => assert.equal(withholdResults(file, new Set([pairOf({ homeTeam: "Bayern Munich", awayTeam: "Mainz" })])), 0, "Rueckspiel ist eine andere Partie"));
    check(() => assert.equal(readFileSync(file, "utf-8"), csv(mitKomma, mainz)));
    check(() => assert.equal(withholdResults(file, new Set([pairOf({ homeTeam: "Mainz", awayTeam: "Bayern Munich" })])), 1));
    check(() => assert.equal(readFileSync(file, "utf-8"), csv(mitKomma)));
    // Alle Partien zurueckgehalten: die Spalten ueberleben, damit der naechste Merge sie kennt.
    check(() => assert.equal(withholdResults(file, new Set([pairOf({ homeTeam: "Bayern Munich", awayTeam: "Stuttgart" })])), 1));
    check(() => assert.equal(readFileSync(file, "utf-8"), csv()));
  } finally {
    rmSync(join(file, ".."), { recursive: true, force: true });
  }
});

// Ab wann ein fehlendes Ergebnis ein Alarm ist (src/data/datenstand.ts). Zwei Fehler waeren
// gleich schlimm: zu spaet, dann ist die Recherche schon gelaufen; und zu frueh, dann ist der
// Lauf rot, obwohl Warten genuegt, und niemand sieht mehr hin, wenn es darauf ankommt.
section("Datenstand: ab wann ein fehlendes Ergebnis draengt", () => {
  const spiel = (homeTeam: string, awayTeam: string, date: string, matchday: number) => ({ homeTeam, awayTeam, date, matchday });
  const at = (local: string) => parseKickoff(local);
  const keine = new Set<string>();

  // Gewoehnliche Woche: Freitag bis Sonntag, der naechste Spieltag beginnt am Freitag darauf.
  {
    const fx = [
      spiel("Hamburg", "Schalke 04", "2026-12-11T20:30:00", 13),
      spiel("Werder Bremen", "Leverkusen", "2026-12-13T19:30:00", 13),
      spiel("Bayern Munich", "Werder Bremen", "2026-12-18T20:30:00", 14),
    ];
    const stand = (local: string) => openResults(fx, keine, at(local));
    check(() => assert.deepEqual(stand("2026-12-11T23:29:00"), [], "noch nicht abgepfiffen"));
    check(() => assert.deepEqual(stand("2026-12-11T23:30:00").map((o) => o.overdue), [false], "Spielabend: offen, kein Alarm"));
    check(() => assert.deepEqual(stand("2026-12-15T08:00:00").map((o) => o.overdue), [false, false], "Dienstag: Geduld"));
    check(() =>
      assert.deepEqual(stand("2026-12-17T08:00:00").map((o) => o.overdue), [false, false], "Donnerstag frueh: der Mittag kommt noch")
    );
    check(() => assert.deepEqual(stand("2026-12-17T16:00:00").map((o) => o.overdue), [true, true], "Donnerstag 16 Uhr: Alarm"));
    check(() => assert.equal(stand("2026-12-17T16:00:00")[1].nextMatchday, 14));
    check(() =>
      assert.equal(stand("2026-12-17T16:00:00")[1].deadline!.toISOString(), "2026-12-18T16:10:00.000Z", "Beginn des Recherchefensters")
    );
    check(() =>
      assert.deepEqual(
        openResults(fx, new Set([pairOf(fx[0])]), at("2026-12-17T16:00:00")).map((o) => o.homeTeam),
        ["Werder Bremen"],
        "was im Repo steht, fehlt nicht"
      )
    );
    // Am Spieltag selbst: die Freitagspartie von Spieltag 14 ist fuer Spieltag 14 egal.
    check(() =>
      assert.equal(
        openResults([...fx, spiel("Mainz", "FC Koln", "2026-12-19T15:30:00", 14)], keine, at("2026-12-19T09:00:00"))
          .find((o) => o.homeTeam === "Bayern Munich")!.overdue,
        false
      )
    );
  }

  // Pause: niemand braucht das Ergebnis bald, trotzdem faellt ein Ausfall nach sechs Tagen auf.
  {
    const fx = [
      spiel("Schalke 04", "M'gladbach", "2026-12-20T19:30:00", 14),
      spiel("Dortmund", "Mainz", "2027-01-08T20:30:00", 15),
    ];
    check(() => assert.equal(openResults(fx, keine, at("2026-12-26T19:29:00"))[0].overdue, false));
    check(() => assert.equal(openResults(fx, keine, at("2026-12-26T19:30:00"))[0].overdue, true));
    check(() => assert.equal(ALARM_LATEST_DAYS, 6));
  }

  // Englische Woche, Spieltag 15 bis 18 mit den echten Zeiten. Der Alarm darf nur dann kommen,
  // wenn Warten nicht mehr genuegt: am Dienstag, wenn die Nacht nichts gebracht hat, und nach der
  // Donnerstagspartie sofort. Am Montag und am Donnerstag frueh waere er falsch.
  {
    const sonntag = spiel("Hamburg", "Leverkusen", "2027-01-10T17:30:00", 15);
    const dienstag = spiel("RB Leipzig", "Stuttgart", "2027-01-12T18:30:00", 16);
    const mittwoch = spiel("Bayern Munich", "Leverkusen", "2027-01-13T20:30:00", 16);
    const donnerstag = spiel("Schalke 04", "Werder Bremen", "2027-01-14T20:30:00", 16);
    const freitag = spiel("Stuttgart", "Mainz", "2027-01-15T20:30:00", 17);
    const danach = spiel("Dortmund", "Hoffenheim", "2027-01-22T20:30:00", 18);
    const fx = [sonntag, dienstag, mittwoch, donnerstag, freitag, danach];
    const draengt = (partie: typeof sonntag, local: string) =>
      openResults(fx, new Set(fx.filter((f) => f !== partie).map(pairOf)), at(local)).map((o) => [o.overdue, o.nextMatchday]);
    check(() => assert.deepEqual(draengt(sonntag, "2027-01-11T08:00:00"), [[false, 16]], "Montag: die Nacht zum Dienstag kommt noch"));
    check(() => assert.deepEqual(draengt(sonntag, "2027-01-12T08:00:00"), [[true, 16]], "Dienstag: jetzt fehlt es wirklich"));
    check(() => assert.deepEqual(draengt(mittwoch, "2027-01-14T08:00:00"), [[false, 17]], "Donnerstag frueh: der Mittag kommt noch"));
    check(() => assert.deepEqual(draengt(mittwoch, "2027-01-14T16:00:00"), [[true, 17]], "Donnerstag 16 Uhr: Alarm"));
    check(() => assert.deepEqual(draengt(donnerstag, "2027-01-14T23:30:00"), [[true, 17]], "nach dem Abpfiff sofort"));
    check(() => assert.deepEqual(draengt(donnerstag, "2027-01-15T08:00:00"), [[true, 17]]));
    // Ist die Recherche vorbei, hilft ein Nachtrag Spieltag 17 nicht mehr. Fuer Spieltag 18
    // kommt das xG von selbst, also wieder Ruhe statt eines Alarms ohne Aufgabe.
    check(() => assert.deepEqual(draengt(donnerstag, "2027-01-16T19:00:00"), [[false, 18]]));
  }

  // Letzter Spieltag: kein naechster, also gilt die Frist von sechs Tagen.
  {
    const o = openResults([spiel("Mainz", "Hamburg", "2027-05-22T15:30:00", 34)], keine, at("2027-05-23T12:00:00"))[0];
    check(() => assert.deepEqual([o.nextMatchday, o.deadline, o.overdue], [null, null, false]));
  }

  // Verlegte Partie von Spieltag 5, nachgeholt zwischen 13 und 14: gebraucht wird sie fuer 14.
  {
    const fx = [
      spiel("Mainz", "Hamburg", "2026-12-15T20:30:00", 5),
      spiel("Augsburg", "Paderborn", "2026-09-26T15:30:00", 5),
      spiel("Bayern Munich", "Werder Bremen", "2026-12-18T20:30:00", 14),
    ];
    const o = openResults(fx, new Set([pairOf(fx[1])]), at("2026-12-16T09:00:00"))[0];
    check(() => assert.deepEqual([o.matchday, o.nextMatchday, o.overdue], [5, 14, false]));
  }

  // Der echte Spielplan gegen die echten Zeitplaene. Fuer jede Partie muss nach dem Beginn des
  // Alarms noch ein Lauf kommen, der ihn meldet, und zwar so rechtzeitig, dass sich die Werte vor
  // der Recherche von Hand eintragen lassen. Und an jedem Tag, an dem gespielt wird, muss abends
  // ein Ergebnislauf geplant sein; der Donnerstag fehlte bis zum 27.12.2026, obwohl Spieltag 16
  // an einem Donnerstag endet.
  const workflow = (name: string) =>
    readFileSync(join(process.cwd(), ".github", "workflows", `${name}.yml`), "utf-8");
  const cron = (yml: string) => {
    const [minute, hour, , , days] = yml.match(/cron: "([^"]+)"/)![1].split(" ");
    const list = (field: string) =>
      field.split(",").flatMap((part) => {
        const [from, to] = part.split("-").map(Number);
        return Array.from({ length: (to ?? from) - from + 1 }, (_, i) => from + i);
      });
    return { minute, hours: list(hour), days: list(days).map((d) => d % 7) };
  };
  const nachbereitung = cron(workflow("nachbereitung"));
  const ergebnisse = cron(workflow("ergebnisse"));
  check(() => assert.deepEqual([nachbereitung.minute, nachbereitung.hours], ["0", [7]]));

  const echte: { homeTeam: string; awayTeam: string; date: string; matchday: number }[] = JSON.parse(
    readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8")
  );
  const STUNDE = 3600000;
  const geplant = (d: Date) =>
    (nachbereitung.days.includes(d.getUTCDay()) && nachbereitung.hours.includes(d.getUTCHours())) ||
    (ergebnisse.days.includes(d.getUTCDay()) && ergebnisse.hours.includes(d.getUTCHours()));
  const ersteAnpfiffe = firstKickoffsOf(echte);
  for (const f of echte) {
    const name = `Spieltag ${f.matchday}, ${f.homeTeam} - ${f.awayTeam}`;
    const anpfiff = parseKickoff(f.date).getTime();
    const abpfiff = new Date(anpfiff + MATCH_DURATION_HOURS * STUNDE);
    const { alarmFrom, nextMatchday, deadline } = alarmFor(f, ersteAnpfiffe, abpfiff);
    check(() => assert.ok(alarmFrom >= abpfiff, `${name}: Alarm vor dem Abpfiff`));

    const abend = new Date(anpfiff + 2 * STUNDE);
    check(() =>
      assert.ok(
        ergebnisse.days.includes(abend.getUTCDay()) && abend.getUTCHours() <= Math.max(...ergebnisse.hours),
        `${name}: kein Ergebnislauf am Spielabend (${abend.toISOString()})`
      )
    );

    if (deadline === null) continue;
    // Die erste volle Stunde mindestens eine Stunde nach Alarmbeginn, zu der ein Lauf geplant
    // ist. Den Lauf genau zum Alarmbeginn nicht mitzaehlen: GitHub ist selten puenktlich.
    let lauf = Math.ceil(alarmFrom.getTime() / STUNDE + 1) * STUNDE;
    while (!geplant(new Date(lauf))) lauf += STUNDE;
    check(() =>
      assert.ok(
        lauf + REACTION_HOURS * STUNDE <= deadline.getTime(),
        `${name}: Alarm ab ${alarmFrom.toISOString()}, gemeldet erst am ${new Date(lauf).toISOString()}, ` +
          `zu knapp vor der Recherche fuer Spieltag ${nextMatchday} (${deadline.toISOString()})`
      )
    );
  }

  // Die Reihenfolge in den Workflows: der Alarm prueft den Stand im Repo, also nach dem Commit;
  // und die Recherche rechnet mit dem frischesten Stand, also nach dem Abruf.
  const position = (yml: string, text: string) => {
    const i = yml.indexOf(text);
    assert.ok(i >= 0, `"${text}" fehlt im Workflow`);
    return i;
  };
  for (const name of ["ergebnisse", "nachbereitung"]) {
    check(() => {
      const yml = workflow(name);
      assert.ok(position(yml, "- name: Committen") < position(yml, "npm run datenstand-check"), name);
    });
  }
  check(() => {
    const yml = workflow("spielkontext");
    assert.ok(position(yml, "npm run refresh >") < position(yml, "npm run refresh-llm"));
    assert.ok(position(yml, "npm run refresh-llm") < position(yml, "npm run forward-log"));
  });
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

section("Vorhersage bei Anpfiff eingefroren", () => {
  // VERBESSERUNGEN.md, Punkt 12: was bei Anpfiff auf der Seite steht, wird nie wieder
  // veraendert. Geprueft wird die Kette: wann eingefroren wird, was danach angezeigt wird,
  // dass der Schnappschuss genau die Live-Zahlen traegt, und dass der Taktgeber das Fenster
  // ueberhaupt erreichen kann.
  const kickoff = new Date("2026-11-21T14:30:00Z");
  const before = (min: number) => new Date(kickoff.getTime() - min * 60000);
  check(() => assert.equal(snapshotDecision(kickoff, before(61), false), "zu_frueh"));
  check(() => assert.equal(snapshotDecision(kickoff, before(SNAPSHOT_EARLIEST_MINUTES), false), "faellig"));
  check(() => assert.equal(snapshotDecision(kickoff, before(SNAPSHOT_LATEST_MINUTES), false), "faellig"));
  check(() => assert.equal(snapshotDecision(kickoff, before(14.9), false), "zu_spaet"));
  check(() => assert.equal(snapshotDecision(kickoff, before(-5), false), "zu_spaet", "nach Anpfiff nie"));
  check(() => assert.equal(snapshotDecision(kickoff, before(30), true), "vorhanden", "nie eine zweite Zeile"));

  // Die Auswahlregel, synthetisch.
  const fixture = { homeTeam: "Bayern Munich", awayTeam: "FC Koln", date: "2026-11-21T15:30:00" };
  const fakeNumbers = { homeWinProb: 0.7 } as unknown as KickoffSnapshot["numbers"];
  const snap = (kickoffStr: string, frozenAt: string): KickoffSnapshot => ({
    frozenAt, season: "2026", matchday: 10, homeTeam: fixture.homeTeam, awayTeam: fixture.awayTeam,
    kickoff: kickoffStr, configHash: "x", numbers: fakeNumbers,
  });
  const logRow = { season: "2026", homeTeam: fixture.homeTeam, awayTeam: fixture.awayTeam, loggedAt: "2026-11-19T10:00:00Z" } as LoggedRow;
  const choose = (now: Date, snapshots: KickoffSnapshot[], logRows: LoggedRow[], date = fixture.date) =>
    chooseDisplaySource({ season: "2026", fixture: { ...fixture, date }, kickoff: parseKickoff(date), now, snapshots, logRows }).kind;
  const exact = snap(fixture.date, "2026-11-21T14:00:00Z");

  check(() => assert.equal(choose(before(120), [], [logRow]), "live", "vor dem Fenster: live, auch mit Logzeile"));
  check(() => assert.equal(choose(before(30), [exact], []), "anpfiff", "eingefroren schon vor Anpfiff"));
  check(() => assert.equal(choose(before(-90), [exact], [logRow]), "anpfiff", "nach Anpfiff der Schnappschuss, nicht das Log"));
  check(() => assert.equal(choose(before(-90), [], [logRow]), "vorwaertslog", "ohne Schnappschuss das Log"));
  check(() => assert.equal(choose(before(-90), [], []), "fehlt", "ohne beides nichts -- nie live nach Anpfiff"));
  check(() =>
    assert.equal(
      choose(before(-90), [snap("2026-11-21T18:30:00", "2026-11-21T17:00:00Z")], [], fixture.date),
      "anpfiff",
      "nachtraeglich korrigierte Anstosszeit gibt die eingefrorenen Zahlen nicht frei"
    )
  );
  check(() =>
    assert.equal(
      choose(before(30), [snap("2026-11-14T15:30:00", "2026-11-14T14:00:00Z")], [], fixture.date),
      "live",
      "verlegte Partie: der alte Schnappschuss gilt nicht fuer den neuen Termin"
    )
  );
  check(() =>
    assert.equal(
      choose(before(-90), [{ ...exact, season: "2025" }], [{ ...logRow, season: "2025" }]),
      "fehlt",
      "die Vorsaison zaehlt nicht"
    )
  );

  // Der Alarm. Ausdruecklich ohne Ausnahmen ([]): die Paarung oben steht seit dem 24.11.2026
  // in KNOWN_SNAPSHOT_GAPS und wuerde mit der Voreinstellung still entschuldigt.
  const fx = [{ ...fixture, matchday: 10 }, { homeTeam: "A", awayTeam: "B", date: "2026-11-14T15:30:00", matchday: 9 }];
  check(() =>
    assert.deepEqual(
      missingSnapshotsAfterKickoff(fx, [], "2026", before(-90), parseKickoff, []).map((m) => m.matchday),
      [10],
      "fehlender Schnappschuss nach Anpfiff schlaegt an, vor SNAPSHOTS_SINCE nicht"
    )
  );
  check(() => assert.deepEqual(missingSnapshotsAfterKickoff(fx, [exact], "2026", before(-90), parseKickoff, []), []));
  // Eine eingestandene Partie schweigt, aber nur in ihrer Saison.
  check(() => {
    const gap = { season: "2026", homeTeam: fixture.homeTeam, awayTeam: fixture.awayTeam };
    assert.deepEqual(missingSnapshotsAfterKickoff(fx, [], "2026", before(-90), parseKickoff, [gap]), []);
    assert.equal(
      missingSnapshotsAfterKickoff(fx, [], "2026", before(-90), parseKickoff, [{ ...gap, season: "2025" }]).length,
      1,
      "eine Ausnahme der Vorsaison zaehlt nicht"
    );
  });

  // Der echte Stand zur Nachbereitung am 23.11.2026: ohne Ausnahmen fehlen genau die acht
  // Partien von Spieltag 10 (eingefroren nur Bremen gegen Hamburg), mit KNOWN_SNAPSHOT_GAPS
  // keine. Die Datei ist append-only, die Aussage bleibt also wahr.
  check(() => {
    const echteFx = JSON.parse(readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8"));
    const echte = readKickoffSnapshots();
    const stichtag = new Date("2026-11-23T19:00:00Z");
    const ohne = missingSnapshotsAfterKickoff(echteFx, echte, "2026", stichtag, parseKickoff, []);
    assert.deepEqual([...new Set(ohne.map((m) => m.matchday))], [10]);
    assert.equal(ohne.length, 8);
    assert.equal(missingSnapshotsAfterKickoff(echteFx, echte, "2026", stichtag, parseKickoff).length, 0);
  });
  // Jeder Eintrag ist eine echte Partie seines Spieltags und hat wirklich keinen
  // Schnappschuss. Ein Eintrag fuer eine eingefrorene Partie waere kein Eingestaendnis mehr,
  // sondern ein Schalter.
  check(() => {
    const echteFx: { homeTeam: string; awayTeam: string; matchday: number }[] = JSON.parse(
      readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8")
    );
    const echte = readKickoffSnapshots();
    for (const g of KNOWN_SNAPSHOT_GAPS.filter((x) => x.season === FORWARD_SEASON)) {
      const name = `${g.homeTeam} vs ${g.awayTeam}`;
      assert.ok(
        echteFx.some((f) => f.matchday === g.matchday && f.homeTeam === g.homeTeam && f.awayTeam === g.awayTeam),
        `${name} steht nicht an Spieltag ${g.matchday} im Spielplan`
      );
      assert.ok(
        !echte.some((s) => s.season === g.season && s.homeTeam === g.homeTeam && s.awayTeam === g.awayTeam),
        `${name} hat einen Schnappschuss und gehoert nicht in KNOWN_SNAPSHOT_GAPS`
      );
    }
  });
  check(() =>
    assert.ok(KNOWN_SNAPSHOT_GAPS.every((g) => g.grund.length > 40), "jede Partie ohne Schnappschuss braucht einen Grund")
  );

  // Der Schnappschuss traegt exakt die Live-Zahlen: dieselbe Funktion, und nach dem Weg
  // durch JSON (so steht er in der Datei) bitgleich.
  const realFixtures: { homeTeam: string; awayTeam: string; date: string; matchday: number }[] = JSON.parse(
    readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8")
  );
  const sample = realFixtures[realFixtures.length - 1];
  const samplePipeline = livePipelineFor(sample.matchday);
  const live = liveDisplayNumbers(liveModelFor(samplePipeline), sample, null, samplePipeline.options);
  check(() => assert.deepEqual(JSON.parse(JSON.stringify(live)), live, "Schnappschuss uebersteht JSON bitgleich"));

  // Der Rueckfall aufs Log rechnet nichts neu: 1X2 und Torerwartung sind die geloggten
  // Werte, die Quoten exakt deren Kehrwert.
  const realRows = readFileSync(join(process.cwd(), "data", "forward_log.jsonl"), "utf-8")
    .split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as LoggedRow);
  const lastOf = <T,>(xs: T[]): T | undefined => xs[xs.length - 1];
  const withLlm = lastOf(realRows.filter((r) => r.llm != null));
  const withoutLlm = lastOf(realRows.filter((r) => r.llm == null));
  for (const row of [withLlm, withoutLlm]) {
    if (!row) continue;
    const v = row.llm ? row.variants.withLlm : row.variants.model;
    const n = displayNumbersFromLog(row);
    check(() => assert.equal(n.homeWinProb, v.probs.homeWinProb));
    check(() => assert.equal(n.expectedAwayGoals, v.expectedGoals[1]));
    check(() => assert.equal(n.prices.outcome.draw.fairOdds, 1 / v.probs.drawProb));
    check(() => assert.equal(n.prices.totals[0].over.prob, v.over25));
    check(() => assert.equal(n.mostLikelyScore, v.mostLikelyScore));
    check(() => assert.equal(n.scoreGrid.length, 0, "das Log fuehrt keine Matrix"));
    check(() => assert.equal(n.llmStatus === "nicht_recherchiert", row.llm == null));
  }

  // Erreicht der Taktgeber das Fenster? Er tickt viertelstuendlich von 8 bis 18 Uhr UTC
  // (SAISONBETRIEB.md, "Taktgeber"). Verlangt werden zwei Ticks je Anpfiff -- einer darf
  // ausfallen. Knapp ist es fuer 20:30 Uhr im Winter (19:30 UTC): 18:30 und 18:45.
  for (const f of realFixtures) {
    check(() => {
      const k = parseKickoff(f.date).getTime();
      let ticks = 0;
      for (let t = Math.ceil((k - SNAPSHOT_EARLIEST_MINUTES * 60000) / 900000) * 900000; t <= k - SNAPSHOT_LATEST_MINUTES * 60000; t += 900000) {
        const h = new Date(t).getUTCHours();
        if (h >= 8 && h <= 18) ticks++;
      }
      assert.ok(ticks >= 2, `${f.homeTeam} vs ${f.awayTeam} (${f.date}): nur ${ticks} Taktgeber-Tick(s) im Einfrierfenster`);
    });
  }

  // Der echte Bestand: je Partie und Anstosszeit hoechstens eine Zeile, und jede Zeile
  // im Fenster geschrieben -- eine von Hand nachgeschobene Zeile faellt hier auf.
  const realSnapshots = readKickoffSnapshots();
  check(() =>
    assert.equal(new Set(realSnapshots.map(snapshotKey)).size, realSnapshots.length, "doppelter Schnappschuss")
  );
  for (const s of realSnapshots) {
    check(() => {
      const minutes = (parseKickoff(s.kickoff).getTime() - new Date(s.frozenAt).getTime()) / 60000;
      assert.ok(
        minutes >= SNAPSHOT_LATEST_MINUTES && minutes <= SNAPSHOT_EARLIEST_MINUTES,
        `${s.homeTeam} vs ${s.awayTeam}: eingefroren ${minutes.toFixed(1)} min vor Anpfiff, ausserhalb des Fensters`
      );
    });
  }
});

section("CSV-Merge erhaelt Quotenspalten", () => {
  // Der wichtigste Test der Datei: refreshCsvResults hat die Saisondatei komplett mit
  // sieben Spalten ueberschrieben und dabei jedes Mal alle Quotenspalten der laufenden
  // Saison geloescht. Genau die Spalten braucht die markt-implizierte Torerwartung.
  const dir = mkdtempSync(join(tmpdir(), "tippki-check-"));
  const file = join(dir, "D1_test.csv");

  try {
    const header = "Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR,B365H,B365D,B365A,Avg>2.5,Avg<2.5,AHh";
    writeFileSync(
      file,
      `${header}\n` +
        `D1,28/08/2026,Bayern Munich,Stuttgart,,,,1.30,6.25,8.00,1.24,3.90,-1.75\n` +
        `D1,29/08/2026,RB Leipzig,M'gladbach,,,,1.55,4.20,5.50,1.40,2.90,-1.00\n`
    );

    writeCsvMerged(file, [
      { Div: "D1", Date: "28/08/2026", HomeTeam: "Bayern Munich", AwayTeam: "Stuttgart", FTHG: 3, FTAG: 1, FTR: "H" },
      { Div: "D1", Date: "30/08/2026", HomeTeam: "Dortmund", AwayTeam: "Hamburg", FTHG: 2, FTAG: 0, FTR: "H" },
    ]);

    const rows: Record<string, string>[] = parseCsv(readFileSync(file, "utf-8"), {
      columns: true,
      skip_empty_lines: true,
      bom: true,
    });

    check(() => assert.equal(rows.length, 3, "zwei bestehende plus eine neue Zeile"));
    check(() =>
      assert.deepEqual(Object.keys(rows[0]), header.split(","), "Spaltenreihenfolge unveraendert")
    );

    const bayern = rows.find((r) => r.HomeTeam === "Bayern Munich")!;
    check(() => assert.equal(bayern.FTHG, "3", "Ergebnis eingetragen"));
    check(() => assert.equal(bayern.FTR, "H"));
    check(() => assert.equal(bayern.B365H, "1.30", "1X2-Quote ueberlebt"));
    check(() => assert.equal(bayern["Avg>2.5"], "1.24", "Over/Under-Quote ueberlebt"));
    check(() => assert.equal(bayern.AHh, "-1.75", "Asian-Handicap-Linie ueberlebt"));

    const leipzig = rows.find((r) => r.HomeTeam === "RB Leipzig")!;
    check(() => assert.equal(leipzig.FTHG, "", "noch kein Ergebnis, bleibt leer"));
    check(() => assert.equal(leipzig["Avg<2.5"], "2.90", "Quoten unangetasteter Zeilen bleiben"));

    const dortmund = rows.find((r) => r.HomeTeam === "Dortmund")!;
    check(() => assert.equal(dortmund.FTHG, "2", "neue Zeile angehaengt"));
    check(() => assert.equal(dortmund.B365H, "", "neue Zeile hat keine Quoten, aber alle Spalten"));

    // Zweiter Durchlauf muss idempotent sein.
    writeCsvMerged(file, [
      { Div: "D1", Date: "28/08/2026", HomeTeam: "Bayern Munich", AwayTeam: "Stuttgart", FTHG: 3, FTAG: 1, FTR: "H" },
      { Div: "D1", Date: "30/08/2026", HomeTeam: "Dortmund", AwayTeam: "Hamburg", FTHG: 2, FTAG: 0, FTR: "H" },
    ]);
    const again: Record<string, string>[] = parseCsv(readFileSync(file, "utf-8"), {
      columns: true,
      skip_empty_lines: true,
      bom: true,
    });
    check(() => assert.equal(again.length, 3, "zweiter Lauf legt keine Duplikate an"));
    check(() => assert.deepEqual(again, rows, "zweiter Lauf aendert nichts"));

    // Frische Datei ohne Vorlage darf trotzdem funktionieren.
    const fresh = join(dir, "D1_neu.csv");
    writeCsvMerged(fresh, [
      { Div: "D1", Date: "01/09/2026", HomeTeam: "Mainz", AwayTeam: "Paderborn", FTHG: 1, FTAG: 1, FTR: "D" },
    ]);
    const freshRows: Record<string, string>[] = parseCsv(readFileSync(fresh, "utf-8"), {
      columns: true,
      skip_empty_lines: true,
    });
    check(() => assert.equal(freshRows.length, 1));
    check(() => assert.equal(freshRows[0].FTR, "D"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------

section("Quoten-Merge der laufenden Saison", () => {
  // Die Gegenrichtung zum Test darueber: dort kommen Ergebnisse zu einer Datei mit Quoten,
  // hier kommen Quoten zu einer Datei mit Ergebnissen. Der Merge schreibt die Saisondatei
  // vollstaendig neu und ist damit der einzige Schritt des Quotenabrufs, bei dem etwas
  // verloren gehen kann.
  const dir = mkdtempSync(join(tmpdir(), "tippki-market-"));
  const file = join(dir, "D1_2627.csv");

  try {
    // Ausgangslage wie nach einem OpenLigaDB-Refresh: sieben Spalten, keine Quote.
    writeFileSync(
      file,
      "Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR\n" +
        "D1,28/08/2026,Bayern Munich,Stuttgart,3,1,H\n" +
        "D1,29/08/2026,Dortmund,M'gladbach,0,0,D\n" +
        "D1,05/09/2026,Mainz,Augsburg,2,1,H\n"
    );

    // football-data fuehrt die ersten beiden Spiele, das dritte noch nicht.
    const result = mergeMarketRows(file, [
      {
        Div: "D1",
        Date: "28/08/2026",
        HomeTeam: "Bayern Munich",
        AwayTeam: "Stuttgart",
        FTHG: "3",
        FTAG: "1",
        FTR: "H",
        PSCH: "1.28",
        PSCD: "6.40",
        PSCA: "9.50",
        AvgCH: "1.27",
      },
      {
        Div: "D1",
        Date: "29/08/2026",
        HomeTeam: "Dortmund",
        AwayTeam: "M'gladbach",
        FTHG: "0",
        FTAG: "0",
        FTR: "D",
        // Leere Pinnacle-Spalte: kommt in den Dateien vor und darf nichts kaputt machen.
        PSCH: "",
        PSCD: "",
        PSCA: "",
        AvgCH: "1.85",
      },
    ]);

    const rows: Record<string, string>[] = parseCsv(readFileSync(file, "utf-8"), {
      columns: true,
      skip_empty_lines: true,
      bom: true,
    });

    check(() => assert.equal(rows.length, 3, "kein Spiel verloren, keines verdoppelt"));
    check(() => assert.equal(result.updatedRows, 2));
    check(() => assert.equal(result.addedRows, 0, "beide Paarungen waren schon da"));

    const bayern = rows.find((r) => r.HomeTeam === "Bayern Munich")!;
    check(() => assert.equal(bayern.PSCH, "1.28", "Schlussquote eingetragen"));
    check(() => assert.equal(bayern.FTHG, "3", "Ergebnis bleibt stehen"));

    const dortmund = rows.find((r) => r.HomeTeam === "Dortmund")!;
    check(() => assert.equal(dortmund.PSCH, "", "leere Fremdspalte bleibt leer"));
    check(() => assert.equal(dortmund.AvgCH, "1.85", "Marktmittel trotzdem da"));

    // Der eigentliche Zweck des Merges: was football-data noch nicht kennt, ueberlebt.
    const mainz = rows.find((r) => r.HomeTeam === "Mainz")!;
    check(() => assert.equal(mainz.FTHG, "2", "lokal bekanntes Spiel bleibt erhalten"));
    check(() => assert.equal(mainz.PSCH, "", "hat noch keine Quote, aber alle Spalten"));

    // Zweiter Lauf mit denselben Daten darf nichts veraendern.
    mergeMarketRows(file, [
      {
        Div: "D1",
        Date: "28/08/2026",
        HomeTeam: "Bayern Munich",
        AwayTeam: "Stuttgart",
        FTHG: "3",
        FTAG: "1",
        FTR: "H",
        PSCH: "1.28",
        PSCD: "6.40",
        PSCA: "9.50",
        AvgCH: "1.27",
      },
    ]);
    const again: Record<string, string>[] = parseCsv(readFileSync(file, "utf-8"), {
      columns: true,
      skip_empty_lines: true,
      bom: true,
    });
    check(() => assert.equal(again.length, 3, "zweiter Lauf legt keine Duplikate an"));

    // Die Heimrechte gehoeren zum Schluessel: dieselben zwei Teams sind das Rueckspiel,
    // nicht dieselbe Zeile.
    const back = mergeMarketRows(file, [
      {
        Div: "D1",
        Date: "20/01/2027",
        HomeTeam: "Stuttgart",
        AwayTeam: "Bayern Munich",
        FTHG: "1",
        FTAG: "1",
        FTR: "D",
        PSCH: "4.10",
      },
    ]);
    check(() => assert.equal(back.addedRows, 1, "Rueckspiel ist eine eigene Zeile"));

    // "npm run refresh-market" ergaenzt nur: ein neues Ergebnis kaeme hier ohne sein xG ins Repo.
    const vorher = readFileSync(file, "utf-8");
    const nurErgaenzt = mergeMarketRows(
      file,
      [
        { Div: "D1", Date: "05/09/2026", HomeTeam: "Mainz", AwayTeam: "Augsburg", FTHG: "2", FTAG: "1", FTR: "H", PSCH: "2.20" },
        { Div: "D1", Date: "12/09/2026", HomeTeam: "Augsburg", AwayTeam: "Dortmund", FTHG: "0", FTAG: "2", FTR: "A", PSCH: "3.90" },
      ],
      { addMissing: false }
    );
    check(() => assert.deepEqual([nurErgaenzt.updatedRows, nurErgaenzt.addedRows], [1, 0]));
    const nachher = readFileSync(file, "utf-8");
    check(() => assert.equal(nachher.split("\n").length, vorher.split("\n").length, "keine neue Zeile"));
    check(() => assert.ok(!nachher.includes("Augsburg,Dortmund"), "die unbekannte Partie bleibt draussen"));
    check(() => assert.ok(nachher.includes("2.20"), "die bekannte bekommt ihre Quote"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------

section("Konfigurations-Hash", () => {
  // Der Hash steht in jeder Zeile des Vorwaerts-Logs und entscheidet, welche Vorhersagen
  // spaeter miteinander verglichen werden duerfen. Faengt er eine Aenderung nicht, sammelt
  // das Log still zwei Populationen unter derselben Kennung -- und der gepaarte Test darauf
  // ist wertlos, ohne dass es jemandem auffaellt.

  // Die Nutzeranweisung wird mit festen Platzhaltern gerendert und danach ziffernmaskiert.
  // Bliebe eine Ziffer stehen, waere es das Tagesdatum, und der Fingerabdruck waere am
  // naechsten Morgen ein anderer -- 34 Populationen statt einer.
  const canonical = canonicalUserPrompt();
  check(() =>
    assert.ok(!/\d/.test(canonical), `Ziffer im kanonischen Prompt: ${canonical.match(/.{0,20}\d.{0,20}/)?.[0]}`)
  );
  check(() => assert.ok(canonical.length > 200, "der kanonische Prompt ist nicht leer"));
  check(() =>
    assert.equal(llmPromptFingerprint(), llmPromptFingerprint(), "Fingerabdruck ist deterministisch")
  );
  check(() =>
    assert.equal(
      llmMappingFingerprint(),
      llmMappingFingerprint(),
      "Fingerabdruck der Faktenzuordnung ist deterministisch"
    )
  );
  // Die Gegenprobe, dass der Abdruck das Verhalten wirklich abtastet: lieferte die
  // Zuordnung fuer jede Kombination dieselbe Zahl, waere der Abdruck konstant und wuerde
  // auch keine Aenderung mehr treffen. Torwart und Stuermer muessen sich unterscheiden.
  const withRole = (role: PlayerRole) =>
    toLlmAdjustment({
      homeTeam: "A",
      awayTeam: "B",
      foundAnything: true,
      summary: "",
      keyFactors: [
        {
          team: "home",
          category: FACT_CATEGORIES[0],
          subject: "X",
          role,
          importance: "key",
          direction: "weakens",
          certainty: "confirmed",
          note: "",
          source: "",
        },
      ],
    });
  check(() =>
    assert.notEqual(
      withRole("goalkeeper").homeLogAdj,
      withRole("forward").homeLogAdj,
      "die Zuordnung unterscheidet Positionen -- sonst taste der Abdruck nichts ab"
    )
  );

  check(() => assert.equal(configHash(DEFAULT_PIPELINE), configHash(DEFAULT_PIPELINE), "Hash ist stabil"));

  // Jede einzelne Stellschraube muss den Hash bewegen. Ohne diese Schleife faellt es nicht
  // auf, wenn ein neues Feld zwar in PipelineConfig steht, aber in configHash vergessen
  // wurde -- der haeufigste Weg, wie so ein Hash still nutzlos wird.
  const variations: [string, Partial<PipelineConfig>][] = [
    ["ridgePseudoMatches", { ridgePseudoMatches: DEFAULT_PIPELINE.ridgePseudoMatches + 1 }],
    ["halfLifeDays", { halfLifeDays: DEFAULT_PIPELINE.halfLifeDays + 1 }],
    ["xgFormWindow", { xgFormWindow: DEFAULT_PIPELINE.xgFormWindow + 1 }],
    ["xgFormWeight", { xgFormWeight: DEFAULT_PIPELINE.xgFormWeight + 0.01 }],
    ["maxGoals", { maxGoals: DEFAULT_PIPELINE.maxGoals + 1 }],
    ["rho", { rho: DEFAULT_PIPELINE.rho + 0.01 }],
    ["drawBoost", { drawBoost: DEFAULT_PIPELINE.drawBoost + 0.01 }],
    ["outcomeTemperature", { outcomeTemperature: DEFAULT_PIPELINE.outcomeTemperature + 0.05 }],
    ["llmGain", { llmGain: 0.8 }],
    ["llmMaxLogAdjustment", { llmMaxLogAdjustment: 0.2 }],
    ["llmPromptFingerprint", { llmPromptFingerprint: "anders01" }],
    ["llmMappingFingerprint", { llmMappingFingerprint: "anders02" }],
    ["llmModel", { llmModel: "claude-opus-5" }],
    ["modelLogicVersion", { modelLogicVersion: DEFAULT_PIPELINE.modelLogicVersion + 1 }],
    ["llmExtractionBlockSize", { llmExtractionBlockSize: DEFAULT_PIPELINE.llmExtractionBlockSize + 1 }],
    ["llmMaxSearches", { llmMaxSearches: DEFAULT_PIPELINE.llmMaxSearches + 1 }],
    ["llmMappingCoverageFingerprint", { llmMappingCoverageFingerprint: "anders03" }],
    ["fitGoalShare", { fitGoalShare: 0.5 }],
    ["formApplication", { formApplication: "ratio" }],
    ["temperatureReference", { temperatureReference: "baseRate" }],
  ];

  const base = configHash(DEFAULT_PIPELINE);
  for (const [name, override] of variations) {
    check(() =>
      assert.notEqual(
        configHash({ ...DEFAULT_PIPELINE, ...override }),
        base,
        `${name} veraendert den Hash nicht -- fehlt es in configHash?`
      )
    );
  }

  // Der Freeze, mechanisch. Bewegt sich irgendein Feld, das im Hash steht, schlaegt das hier
  // an -- auch dann, wenn die Aenderung gewollt war. Das ist Absicht: eine gewollte Aenderung
  // mitten in der Saison ist ein Schnitt im Vorwaerts-Log und soll eine bewusste Handlung
  // sein (FROZEN_CONFIG_HASH nachziehen, Grund in SAISONBETRIEB.md), kein Nebeneffekt.
  // Mit DEFAULT_MODEL statt der Umgebung, damit ein gesetztes LLM_MODEL hier nicht stoert.
  const frozenDefaults = { ...DEFAULT_PIPELINE, llmModel: DEFAULT_MODEL };
  check(() =>
    assert.deepEqual(
      hashAnchorDeviations(frozenDefaults),
      [],
      "ein verankertes Feld weicht vom Stand beim Einfrieren ab (HASH_ANCHOR in pipelineConfig.ts)"
    )
  );
  check(() =>
    assert.equal(
      configHash(frozenDefaults),
      FROZEN_CONFIG_HASH,
      "der configHash hat den eingefrorenen Stand verlassen -- gewollt? Dann SAISONBETRIEB.md, Sonderfall"
    )
  );

  // Der Kandidat ab Spieltag 11 hat seinen eigenen eingefrorenen Hash, und seine Pipeline
  // beschreibt genau das, was candidate.ts rechnet -- sonst beschriebe der Hash eine
  // Konfiguration, die so gar nicht laeuft.
  const kandidatDefaults = { ...KANDIDAT_PIPELINE, llmModel: DEFAULT_MODEL };
  check(() =>
    assert.equal(configHash(kandidatDefaults), KANDIDAT_CONFIG_HASH, "der Kandidaten-Hash hat den eingefrorenen Stand verlassen")
  );
  check(() => assert.equal(KANDIDAT_PIPELINE.rho, CANDIDATE_2027.rho));
  check(() => assert.equal(KANDIDAT_PIPELINE.outcomeTemperature, CANDIDATE_2027.outcomeTemperature));
  check(() => assert.equal(KANDIDAT_PIPELINE.xgFormWeight, CANDIDATE_2027.formWeight));
  check(() => assert.equal(KANDIDAT_PIPELINE.halfLifeDays, CANDIDATE_2027.halfLifeDays));
  check(() => assert.equal(KANDIDAT_PIPELINE.ridgePseudoMatches, CANDIDATE_2027.ridgePseudoMatches));
  check(() => assert.equal(KANDIDAT_PIPELINE.fitGoalShare, CANDIDATE_2027.xgBlendWeight));
  check(() =>
    assert.deepEqual(
      hashAnchorDeviations(kandidatDefaults).map(([k]) => k).sort(),
      ["fitGoalShare", "formApplication", "temperatureReference"],
      "der Kandidat weicht in anderen verankerten Feldern ab als beschlossen"
    )
  );

  // Die verankerten Felder muessen an den echten Konstanten haengen. Stuende hier eine
  // abgeschriebene Zahl, bliebe der Hash beim Drehen der Konstante stehen -- genau der
  // Fehler, den der Anker beheben soll.
  check(() => assert.equal(DEFAULT_PIPELINE.llmExtractionBlockSize, EXTRACTION_BLOCK_SIZE));
  check(() => assert.equal(DEFAULT_PIPELINE.llmMaxSearches, MAX_SEARCHES));
  check(() => assert.equal(DEFAULT_PIPELINE.modelLogicVersion, MODEL_LOGIC_VERSION));
  check(() =>
    assert.equal(DEFAULT_PIPELINE.llmMappingCoverageFingerprint, llmMappingCoverageFingerprint())
  );
  // Und der Anker muss aus Literalen bestehen, nicht aus denselben Konstanten -- sonst
  // wanderte er mit. Pruefbar daran, dass er eine Abweichung ueberhaupt sehen kann.
  check(() =>
    assert.equal(
      hashAnchorDeviations({ ...frozenDefaults, llmMaxSearches: HASH_ANCHOR.llmMaxSearches + 1 }).length,
      1,
      "der Anker sieht eine Abweichung nicht"
    )
  );

  // Gegenprobe fuer den breiteren Abdruck, nach dem Muster von withRole oben: die Kategorien
  // muessen sich in der Zuordnung unterscheiden, sonst tastete die Kategorie-Schleife
  // nichts ab. Nachgestellt am 2026-11-18: CATEGORY_SCALE.return 0,7 -> 0,71 liess
  // llmMappingFingerprint stehen (0c522175) und bewegte den breiten Abdruck; ebenso eine
  // umgedrehte Aufloesung von Gleichstaenden in aggregateFactors.
  const withCategory = (category: LlmKeyFactor["category"]) =>
    toLlmAdjustment({
      homeTeam: "A",
      awayTeam: "B",
      foundAnything: true,
      summary: "",
      keyFactors: [
        {
          team: "home",
          category,
          subject: "X",
          role: "forward",
          importance: "key",
          direction: "weakens",
          certainty: "confirmed",
          note: "",
          source: "",
        },
      ],
    });
  check(() =>
    assert.notEqual(
      withCategory("absence").homeLogAdj,
      withCategory("return").homeLogAdj,
      "die Zuordnung unterscheidet Kategorien -- sonst taste der breite Abdruck nichts ab"
    )
  );
  check(() =>
    assert.notEqual(
      llmMappingCoverageFingerprint(),
      llmMappingFingerprint(),
      "der breite Abdruck ist nicht bloss der alte"
    )
  );
});

// ---------------------------------------------------------------------------

section("Kandidat 2027/28 festgeschrieben", () => {
  // Der Kandidat (src/model/candidate.ts, MESSLAUF.md "Messplan 2") tritt im Sommer 2027 EINMAL
  // gegen die Produktion an, auf Spielen, die beim Festschreiben niemand gesehen hat. Das ist
  // nur etwas wert, wenn er bis dahin genau derselbe bleibt -- und wenn er nicht still in den
  // Vorhersageweg rutscht, solange der Freeze gilt.

  // 1. Der Abdruck. Schlaegt das an, wurde der Kandidat nach dem Festschreiben veraendert. Dann
  //    nicht den Abdruck nachziehen, sondern einen neuen Kandidaten mit neuem Messplan anlegen.
  check(() =>
    assert.equal(
      candidateFingerprint(),
      CANDIDATE_FINGERPRINT,
      "der Kandidat hat sich seit dem Festschreiben veraendert (candidate.ts, MESSLAUF.md Messplan 2)"
    )
  );
  // ... und er sieht jedes Feld. Sonst bliebe eine Aenderung an genau diesem Feld unbemerkt.
  const variations: [keyof CandidateConfig, Partial<CandidateConfig>][] = [
    ["firstEvaluatedKickoff", { firstEvaluatedKickoff: "2026-11-27T20:30:00+01:00" }],
    ["halfLifeDays", { halfLifeDays: CANDIDATE_2027.halfLifeDays + 1 }],
    ["ridgePseudoMatches", { ridgePseudoMatches: CANDIDATE_2027.ridgePseudoMatches + 1 }],
    ["xgBlendWeight", { xgBlendWeight: CANDIDATE_2027.xgBlendWeight + 0.1 }],
    ["formWeight", { formWeight: CANDIDATE_2027.formWeight + 0.01 }],
    ["rho", { rho: CANDIDATE_2027.rho + 0.01 }],
    ["outcomeTemperature", { outcomeTemperature: CANDIDATE_2027.outcomeTemperature + 0.05 }],
  ];
  for (const [name, override] of variations) {
    check(() =>
      assert.notEqual(
        candidateFingerprint({ ...CANDIDATE_2027, ...override }),
        CANDIDATE_FINGERPRINT,
        `${name} veraendert den Abdruck des Kandidaten nicht`
      )
    );
  }

  // 2. Der Kandidat rechnet live genau ab Spieltag 11 (src/model/livePipeline.ts,
  //    SAISONBETRIEB.md "Umstellung ab Spieltag 11"). Bis Spieltag 10 bleibt alles bei der
  //    eingefrorenen Pipeline 2026 -- dort steht das Basismodell von Spieltag 10 schon im Log.
  check(() => assert.equal(SWITCH_MATCHDAY, 11, "die Umstellung ist fuer Spieltag 11 beschlossen"));
  for (const md of [1, 9, 10]) {
    check(() => assert.equal(livePipelineFor(md).variant, "eingefroren-2026", `Spieltag ${md} rechnet nicht eingefroren`));
  }
  for (const md of [11, 12, 34]) {
    check(() => assert.equal(livePipelineFor(md).variant, "kandidat-2027", `Spieltag ${md} rechnet nicht mit dem Kandidaten`));
  }
  check(() => assert.equal(livePipelineFor(10).modelOptions, PRODUCTION_MODEL_OPTIONS, "Spieltag 10 fittet nicht wie eingefroren"));
  check(() => assert.deepEqual(livePipelineFor(10).options, {}, "Spieltag 10 bekommt Optionen ueber die Voreinstellung hinaus"));
  check(() =>
    assert.equal(configHash({ ...livePipelineFor(10).config, llmModel: DEFAULT_MODEL }), FROZEN_CONFIG_HASH, "Spieltag 10 nicht unter 3cc0ddad")
  );
  check(() =>
    assert.equal(configHash({ ...livePipelineFor(11).config, llmModel: DEFAULT_MODEL }), KANDIDAT_CONFIG_HASH, "Spieltag 11 nicht unter dem Kandidaten-Hash")
  );
  check(() => assert.notEqual(KANDIDAT_CONFIG_HASH, FROZEN_CONFIG_HASH, "beide Pipelines unter einem Hash"));

  // Jeder Live-Einstieg holt seine Pipeline aus livePipelineFor und baut keinen eigenen Fit
  // daran vorbei. Sonst rechnete etwa die Seite Spieltag 11 anders, als das Log ihn aufschreibt.
  const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  for (const file of [
    "src/scripts/forwardLog.ts",
    "src/scripts/predict.ts",
    "src/scripts/kickoffSnapshot.ts",
    "src/app/api/predictions/route.ts",
    "src/app/api/simulate/route.ts",
  ]) {
    const source = withoutComments(readFileSync(join(process.cwd(), file), "utf-8"));
    check(() => assert.ok(source.includes("livePipelineFor("), `${file} holt seine Pipeline nicht aus livePipelineFor`));
    check(() => assert.ok(!source.includes("PRODUCTION_MODEL_OPTIONS"), `${file} baut den Fit an livePipeline vorbei`));
  }

  // Live rechnet der Kandidat Zelle fuer Zelle wie candidateMatrix -- auf echten Daten, den
  // Partien von Spieltag 11, mit seinem Fit und der Grundrate vor der Saison.
  {
    const fixtures: { homeTeam: string; awayTeam: string; date: string; matchday: number }[] = JSON.parse(
      readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8")
    );
    const live = livePipelineFor(11);
    const model = liveModelFor(live);
    const baseRate = outcomeBaseRate(loadAllMatches().filter((m) => m.season < "2026"));
    check(() => assert.deepEqual(live.options.temperatureReference, baseRate, "Live-Grundrate ist nicht die Grundrate vor der Saison"));
    for (const f of fixtures.filter((x) => x.matchday === 11)) {
      const date = parseKickoff(f.date);
      const homeForm = computeXgForm(f.homeTeam, date);
      const awayForm = computeXgForm(f.awayTeam, date);
      const out = predictPipeline({ ...live.options, model, homeTeam: f.homeTeam, awayTeam: f.awayTeam, homeForm, awayForm });
      const base = baseLambdas(model, f.homeTeam, f.awayTeam);
      const direct = candidateMatrix(base.lambdaHome, base.lambdaAway, homeForm, awayForm, baseRate);
      let maxDev = 0;
      for (let i = 0; i < direct.cells.length; i++) maxDev = Math.max(maxDev, Math.abs(direct.cells[i] - out.matrix.cells[i]));
      check(() => assert.equal(maxDev, 0, `${f.homeTeam} vs ${f.awayTeam}: live und candidateMatrix rechnen verschieden (${maxDev})`));
      check(() =>
        closeTo(out.formLambdaHome + out.formLambdaAway, base.lambdaHome + base.lambdaAway, 1e-12, `${f.homeTeam} vs ${f.awayTeam}: Form veraendert die Torsumme`)
      );
    }
  }

  // 3. Die Temperatur zur Bezugsverteilung.
  const q: OutcomeProbs = { homeWinProb: 0.45, drawProb: 0.245, awayWinProb: 0.305 };
  const uniform: OutcomeProbs = { homeWinProb: 1 / 3, drawProb: 1 / 3, awayWinProb: 1 / 3 };
  const identity = buildDixonColesMatrix(1.7, 1.1);
  const identityCopy = Float64Array.from(identity.cells);
  applyOutcomeTemperatureTowards(identity, 1, q);
  check(() => assert.deepEqual(Array.from(identity.cells), Array.from(identityCopy), "T = 1 aendert nichts"));
  for (const [lh, la] of [
    [2.1, 0.9],
    [1.35, 1.35],
    [0.8, 2.2],
  ]) {
    // Mit Gleichverteilung als Bezug ist es die produktive Temperatur.
    const a = buildDixonColesMatrix(lh, la);
    const b = buildDixonColesMatrix(lh, la);
    applyOutcomeTemperature(a, 1.25);
    applyOutcomeTemperatureTowards(b, 1.25, uniform);
    let maxDev = 0;
    for (let i = 0; i < a.cells.length; i++) maxDev = Math.max(maxDev, Math.abs(a.cells[i] - b.cells[i]));
    check(() => assert.ok(maxDev < 1e-12, `gleichverteilter Bezug weicht um ${maxDev} von der alten Temperatur ab`));
    // Normiert, Form innerhalb der Tendenz unveraendert.
    const c = buildDixonColesMatrix(lh, la);
    const shape = scoreProb(c, 3, 1) / scoreProb(c, 2, 0);
    applyOutcomeTemperatureTowards(c, 1.25, q);
    let total = 0;
    for (let i = 0; i < c.cells.length; i++) total += c.cells[i];
    check(() => closeTo(total, 1, 1e-9, "Matrix bleibt normiert"));
    check(() => closeTo(scoreProb(c, 3, 1) / scoreProb(c, 2, 0), shape, 1e-9, "Form innerhalb der Tendenz"));
  }
  // Steht die Vorhersage schon auf der Grundrate, bleibt sie dort -- das ist der Fixpunkt, zu
  // dem gezogen wird, und genau darin unterscheidet sie sich von der alten Temperatur.
  const atBase = buildDixonColesMatrix(1.6, 1.2);
  const base = outcomeMasses(atBase);
  applyOutcomeTemperatureTowards(atBase, 1.5, base);
  const after = outcomeMasses(atBase);
  check(() => closeTo(after.homeWinProb, base.homeWinProb, 1e-12, "Fixpunkt Heim"));
  check(() => closeTo(after.drawProb, base.drawProb, 1e-12, "Fixpunkt Remis"));
  const pulled = buildDixonColesMatrix(1.6, 1.2);
  applyOutcomeTemperature(pulled, 1.5);
  check(() => assert.ok(Math.abs(outcomeMasses(pulled).homeWinProb - base.homeWinProb) > 1e-3, "die alte Temperatur hat diesen Fixpunkt nicht"));

  // 4. Die Form als Differenzsignal.
  for (const [lh, la, fh, fa] of [
    [1.7, 1.1, 0.8, -0.4],
    [3.61, 0.75, 2.55, 0.38],
    [0.9, 2.4, -1.4, 1.95],
    [1.4, 1.4, 0, 0],
  ]) {
    const [h, a] = ratioFormLambdas(lh, la, fh, fa, 0.2);
    check(() => closeTo(h + a, lh + la, 1e-12, "die Summe der Torerwartungen bleibt"));
    check(() => closeTo(Math.log(h / a) - Math.log(lh / la), 0.2 * (fh - fa), 1e-9, "das Verhaeltnis verschiebt sich wie produktiv"));
    // Dieselbe Verschiebung des Verhaeltnisses wie der produktive Faktor auf jede Seite.
    const ownRatio = Math.log((lh * Math.exp(0.2 * fh)) / (la * Math.exp(0.2 * fa)));
    check(() => closeTo(Math.log(h / a), ownRatio, 1e-9, "gleiches Verhaeltnis wie die produktive Form"));
    // Keine Torerwartung ueber der Basis-Summe: Bayern-Koeln (Punkt 20) bleibt weit unter 6,67.
    check(() => assert.ok(h < lh + la && a < lh + la, "Torerwartung ueber der Basis-Summe"));
  }
  const same = ratioFormLambdas(1.7, 1.1, 0.6, 0.6, 0.2);
  check(() => closeTo(same[0], 1.7, 1e-12, "gleiche Form aendert nichts (Heim)"));
  check(() => closeTo(same[1], 1.1, 1e-12, "gleiche Form aendert nichts (Gast)"));

  // 5. Der Backtest rechnet den Kandidaten genau wie candidateMatrix, und ohne die neuen Felder
  //    genau wie vorher.
  const ctxOf = (lh: number, la: number, fh: number, fa: number, h: number, a: number): PredictionContext => ({
    season: "2020",
    date: "01/09/2020",
    homeTeam: `H${lh}`,
    awayTeam: `A${la}`,
    actualHome: h,
    actualAway: a,
    actual: outcomeOf(h, a),
    actualTotal: h + a,
    baseLambdaHome: lh,
    baseLambdaAway: la,
    homeForm: fh,
    awayForm: fa,
    homeFormResidual: 0,
    awayFormResidual: 0,
    homeIsEstimated: false,
    awayIsEstimated: false,
    benchmark: null,
  });
  const synthetic: SeasonContexts[] = [
    {
      season: "2020",
      trainMatchCount: 0,
      baseRates: { outcome: q, overProb: 0.55, scoreProbs: [[1]], diffProbs: new Float64Array(21) },
      contexts: [ctxOf(2.1, 0.9, 1.2, -0.3, 2, 1), ctxOf(1.3, 1.5, -0.5, 0.9, 1, 1), ctxOf(3.6, 0.7, 2.5, 0.4, 0, 1)],
    },
  ];
  const viaBacktest = evaluateRun(synthetic, candidateRunSpec(), { requireBenchmark: false, keepMatrices: true });
  synthetic[0].contexts.forEach((c, i) => {
    const direct = candidateMatrix(c.baseLambdaHome, c.baseLambdaAway, c.homeForm, c.awayForm, q);
    let maxDev = 0;
    for (let k = 0; k < direct.cells.length; k++) maxDev = Math.max(maxDev, Math.abs(direct.cells[k] - viaBacktest[i].matrix!.cells[k]));
    check(() => assert.equal(maxDev, 0, `Backtest und candidateMatrix rechnen verschieden (${maxDev})`));
  });
  const plain = evaluateRun(synthetic, { name: "p", variant: "model" }, { requireBenchmark: false });
  const explicit = evaluateRun(
    synthetic,
    { name: "p", variant: "model", formApplication: "own", temperatureReference: "uniform" },
    { requireBenchmark: false }
  );
  check(() =>
    assert.deepEqual(plain.map((e) => e.probs), explicit.map((e) => e.probs), "die Voreinstellung ist nicht der produktive Weg")
  );
  const byHand = synthetic[0].contexts.map((c) => {
    const m = buildDixonColesMatrix(c.baseLambdaHome * Math.exp(0.2 * c.homeForm), c.baseLambdaAway * Math.exp(0.2 * c.awayForm));
    applyOutcomeTemperature(m, DEFAULT_OUTCOME_TEMPERATURE);
    return outcomeMasses(m);
  });
  check(() => assert.deepEqual(plain.map((e) => e.probs), byHand, "der produktive Backtest-Weg hat sich bewegt"));

  // 6. Die Grundrate des Kandidaten ist dieselbe, die der Backtest benutzt -- sonst rechnete
  //    der Echtbetrieb 2027/28 gegen einen anderen Bezug als die Bestaetigung.
  const all = loadAllMatches();
  const boundary = buildContexts(["2020"], PRODUCTION_MODEL_OPTIONS, all)[0];
  const own = outcomeBaseRate(all.filter((m) => m.season < "2020"));
  check(() => assert.deepEqual(own, boundary.baseRates.outcome, "outcomeBaseRate weicht von baseRatesOf ab"));
});

// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------

section("Matrixformen (Messplan 3)", () => {
  // Messplan 3 vergleicht Matrixformen auf der Pipeline des Kandidaten (src/eval/matrixForms.ts).
  // Gemessen wird nur dann die Matrixform, wenn F0 genau der Kandidat ist, wenn der schnelle Weg
  // der Schaetzung genau der volle ist und wenn nichts davon in eine Vorhersage gelangt.

  // 1. F0 ist bitgleich mit buildDixonColesMatrix ...
  for (const [lh, la] of [
    [0.3, 0.2],
    [1.35, 1.35],
    [2.1, 0.9],
    [0.8, 2.2],
    [3.6, 0.7],
    [4.8, 0.4],
    [6.0, 0.9],
  ]) {
    const ours = buildFormMatrix(lh, la, F0_PARAMS).cells;
    const production = buildDixonColesMatrix(lh, la, { rho: CANDIDATE_2027.rho }).cells;
    check(() => assert.deepStrictEqual(ours, production, `F0 bei ${lh}:${la} weicht von buildDixonColesMatrix ab`));
  }
  // ... und weicht nur dort ab, wo das Original negativ wird (VERBESSERUNGEN.md, Punkt 20).
  check(() => assert.ok(scoreProb(buildDixonColesMatrix(7, 0.9, { rho: -0.15 }), 0, 1) < 0, "das Original wird ab 6,67 negativ"));
  check(() => assert.equal(scoreProb(buildFormMatrix(7, 0.9, F0_PARAMS), 0, 1), 0, "die Matrixformen setzen die Korrektur dort auf 0"));

  // 2. Der ganze Weg mit F0 ist evaluateRun mit candidateRunSpec, Kennzahl fuer Kennzahl. Ein Fit an
  //    der Saisongrenze genuegt: geprueft wird die Rechnung nach dem Fit.
  const seasonContexts = buildContexts(["2021"], candidateModelOptions());
  const official = evaluateRun(seasonContexts, candidateRunSpec());
  const formCases = candidateFormCases(seasonContexts);
  check(() => assert.equal(formCases.length, official.length, "andere Spielmenge als evaluateRun"));
  check(() => assert.ok(formCases.length >= 300, `nur ${formCases.length} Spiele in der Bundesliga 2021`));
  const mismatch: Record<string, number> = { Reihenfolge: -1, "exaktes Ergebnis": -1, "1X2-LogLoss": -1, RPS: -1, "Über/Unter": -1 };
  formCases.forEach((c, i) => {
    const ours = formMetrics(formPipelineMatrix(c, F0_PARAMS), c.actualHome, c.actualAway);
    const theirs = official[i];
    const flag = (name: string, same: boolean) => {
      if (!same && mismatch[name] < 0) mismatch[name] = i;
    };
    flag("Reihenfolge", c.date === theirs.date && c.homeTeam === theirs.homeTeam);
    flag("exaktes Ergebnis", ours.score === theirs.metrics.scoreLogLoss);
    flag("1X2-LogLoss", ours.outcome === theirs.metrics.logLoss);
    flag("RPS", ours.rps === theirs.metrics.rps);
    flag("Über/Unter", ours.overUnder === theirs.metrics.totals?.logLoss);
  });
  for (const [name, index] of Object.entries(mismatch)) {
    check(() => assert.equal(index, -1, `F0 gegen evaluateRun(candidateRunSpec): ${name} weicht ab Spiel ${index} ab`));
  }

  // 3. Der schnelle Weg der Schaetzung ist der volle Weg, in allen Varianten, an den Raendern der
  //    Gitter, fuer jede der vier korrigierten Zellen und fuer ein Ergebnis ausserhalb der Matrix.
  const probes: MatrixFormParams[] = [
    F0_PARAMS,
    { rho: -0.3, rho00: -0.3, nu: 1 },
    { rho: 0.15, rho00: 0.15, nu: 1 },
    { rho: -0.15, rho00: 0, nu: 1 },
    { rho: -0.2, rho00: 0.3, nu: 1 },
    { rho: -0.05, rho00: -0.3, nu: 1 },
    { rho: -0.15, rho00: -0.15, nu: 0.7 },
    { rho: -0.1, rho00: -0.1, nu: 1.5 },
    { rho: 0.05, rho00: 0.05, nu: 1.12 },
  ];
  const synthetic: FormCase[] = [[0, 0], [0, 1], [1, 0], [1, 1], [2, 1], [0, 3], [11, 0]].map(([h, a]) => ({
    season: "2021",
    date: "01/01/2022",
    homeTeam: "Heim",
    awayTeam: "Gast",
    lambdaHome: 1.6,
    lambdaAway: 1.1,
    baseRate: { homeWinProb: 0.45, drawProb: 0.25, awayWinProb: 0.3 },
    temperature: 1.25,
    actualHome: h,
    actualAway: a,
  }));
  let worst = 0;
  let outsideOk = true;
  for (const p of probes) {
    for (const c of [...synthetic, ...formCases.slice(0, 60)]) {
      const full = scoreProb(formPipelineMatrix(c, p), c.actualHome, c.actualAway);
      const fast = fastScoreProb(fastCase(marginalFor(c.lambdaHome, p.nu), marginalFor(c.lambdaAway, p.nu), c), p.rho, p.rho00);
      if (full === 0) outsideOk &&= fast === 0;
      else worst = Math.max(worst, Math.abs(fast - full) / full);
    }
  }
  check(() => assert.ok(worst < 1e-12, `schneller Weg weicht relativ um ${worst} vom vollen ab`));
  check(() => assert.ok(outsideOk, "ein Ergebnis ausserhalb der Matrix hat im schnellen Weg Masse"));

  // 4. Conway-Maxwell-Poisson: ν = 1 ist Poisson, sonst trifft θ den Mittelwert, r ist P(1)/P(0),
  //    und ν > 1 streut enger als Poisson, ν < 1 weiter.
  for (const lambda of [0.15, 0.8, 1.4, 2.5, 4.2]) {
    const poisson = poissonMarginal(lambda);
    check(() => assert.deepStrictEqual(comPoissonMarginal(lambda, 1).pmf, poisson.pmf, `ν = 1 ist nicht Poisson bei λ ${lambda}`));
    for (const nu of [0.7, 0.9, 1.1, 1.5]) {
      const m = comPoissonMarginal(lambda, nu);
      check(() => closeTo(marginalMean(m.pmf), marginalMean(poisson.pmf), 1e-10, `Mittelwert bei λ ${lambda}, ν ${nu}`));
      check(() => closeTo(m.pmf.reduce((s, x) => s + x, 0), 1, 1e-12, `Summe bei λ ${lambda}, ν ${nu}`));
      check(() => closeTo(m.pmf[1] / m.pmf[0], m.rate, 1e-9 * m.rate, `r = P(1)/P(0) bei λ ${lambda}, ν ${nu}`));
    }
    check(() =>
      assert.ok(marginalVariance(comPoissonMarginal(lambda, 1.2).pmf) < marginalVariance(poisson.pmf), `ν = 1,2 streut nicht enger bei λ ${lambda}`)
    );
    check(() =>
      assert.ok(marginalVariance(comPoissonMarginal(lambda, 0.8).pmf) > marginalVariance(poisson.pmf), `ν = 0,8 streut nicht weiter bei λ ${lambda}`)
    );
  }

  // 5. Mit ρ₀ = ρ laesst die Korrektur beide Randverteilungen unveraendert, mit r statt λ auch bei
  //    Conway-Maxwell-Poisson. Mit eigenem ρ₀ gilt das nicht mehr; dann wird nur normiert.
  for (const nu of [1, 0.8, 1.3]) {
    const home = marginalFor(1.7, nu);
    const away = marginalFor(1.1, nu);
    const independent = buildMatrixFromMarginals(home, away, { rho: 0, rho00: 0, nu });
    const corrected = buildMatrixFromMarginals(home, away, { rho: -0.15, rho00: -0.15, nu });
    let shift = 0;
    for (let k = 0; k <= independent.maxGoals; k++) {
      let rowI = 0;
      let rowC = 0;
      let colI = 0;
      let colC = 0;
      for (let j = 0; j <= independent.maxGoals; j++) {
        rowI += scoreProb(independent, k, j);
        rowC += scoreProb(corrected, k, j);
        colI += scoreProb(independent, j, k);
        colC += scoreProb(corrected, j, k);
      }
      shift = Math.max(shift, Math.abs(rowI - rowC), Math.abs(colI - colC));
    }
    check(() => assert.ok(shift < 1e-14, `Randverteilung verschoben bei ν ${nu}: ${shift}`));
  }

  // 6. Die Gitter wie in MESSLAUF.md, und die Verschachtelung: F0 liegt in F1, F1 und F2a liegen
  //    in F2, F1 liegt in F3.
  check(() => assert.deepEqual([RHO_GRID.length, RHO_GRID[0], RHO_GRID[RHO_GRID.length - 1]], [46, -0.3, 0.15], "ρ-Gitter"));
  check(() => assert.deepEqual([RHO00_GRID.length, RHO00_GRID[0], RHO00_GRID[RHO00_GRID.length - 1]], [61, -0.3, 0.3], "ρ₀-Gitter"));
  check(() => assert.deepEqual([NU_GRID.length, NU_GRID[0], NU_GRID[NU_GRID.length - 1]], [81, 0.7, 1.5], "ν-Gitter"));
  const inGrid = (form: MatrixFormName, p: MatrixFormParams) =>
    gridFor(form).some((q) => q.rho === p.rho && q.rho00 === p.rho00 && q.nu === p.nu);
  check(() => assert.ok(inGrid("F1", F0_PARAMS), "F0 liegt nicht im Gitter von F1"));
  check(() => assert.ok(gridFor("F1").every((p) => inGrid("F2", p)), "F1 liegt nicht in F2"));
  check(() => assert.ok(gridFor("F2a").every((p) => inGrid("F2", p)), "F2a liegt nicht in F2"));
  check(() => assert.ok(gridFor("F1").every((p) => inGrid("F3", p)), "F1 liegt nicht in F3"));

  // 7. Nichts davon im Vorhersageweg oder im Kandidaten.
  for (const file of [
    "src/model/predictPipeline.ts",
    "src/model/livePipeline.ts",
    "src/model/candidate.ts",
    "src/scripts/forwardLog.ts",
    "src/scripts/predict.ts",
    "src/scripts/kickoffSnapshot.ts",
    "src/data/displayPredictions.ts",
    "src/app/api/predictions/route.ts",
  ]) {
    const source = readFileSync(join(process.cwd(), file), "utf-8");
    check(() => assert.ok(!/matrixForms/.test(source), `${file} benutzt die Matrixformen aus Messplan 3`));
  }

  // 8. Teil B: nur die vier anderen Ligen (die Bundesliga-Testsaisons gehoeren Messplan 2), mit den
  //    eingefrorenen ρ aus dem Gitter von F2a und dem Marktmittel als Messlatte. Teil A oeffnet
  //    keinen Holdout.
  check(() => assert.deepEqual([...MESSPLAN_3_HOLDOUT_LEAGUES], ["E0", "SP1", "I1", "F1"], "Teil B laeuft nur in den vier anderen Ligen"));
  for (const code of MESSPLAN_3_HOLDOUT_LEAGUES) {
    const p = f2aParams(MESSPLAN_3_FROZEN_RHO[code]);
    check(() => assert.ok(inGrid("F2a", p), `eingefrorenes ρ von ${code} liegt nicht im Gitter von F2a`));
  }
  check(() => assert.equal(MESSPLAN_3_HOLDOUT_BENCHMARK, "marketAverageClose", "Messlatte des Holdouts"));
  const teilA = readFileSync(join(process.cwd(), "src/scripts/matrixForm.ts"), "utf-8");
  check(() => assert.ok(!/holdoutPlan|LEAGUE_HOLDOUT_SEASONS/.test(teilA), "Teil A (npm run matrixform) oeffnet den Holdout"));
});

section("Torniveau (Messplan 4)", () => {
  // Messplan 4 aendert am Kandidaten nur die Torsumme (src/eval/goalLevel.ts). Gemessen wird nur
  // dann das Niveau, wenn N0 genau der Kandidat ist, wenn kein Faktor die Zukunft kennt und wenn
  // nichts davon in eine Vorhersage gelangt.
  const seasons = loadLeagueMatches("D1").filter((m) => m.season < "2017");
  const train = seasons.filter((m) => m.season < "2016");
  const english = loadLeagueMatches("E0").filter((m) => m.season < "2016");

  // 1. xG mal 1 ist bitgleich der Fit des Kandidaten, und ohne xG bewirkt der Faktor nichts.
  for (const [label, matches, scale] of [
    ["Bundesliga, Faktor 1", train, 1],
    ["Premier League, Faktor 1,2", english, 1.2],
  ] as [string, typeof train, number][]) {
    const candidate = buildLeagueModel(matches, candidateModelOptions());
    const own = fitWithScaledXg(matches, scale);
    check(() => assert.deepStrictEqual([...own.teams], [...candidate.teams], `${label}: andere Staerken als der Kandidat`));
    check(() =>
      assert.deepStrictEqual(
        [own.avgHomeGoals, own.avgAwayGoals, own.promotedTeamDefault],
        [candidate.avgHomeGoals, candidate.avgAwayGoals, candidate.promotedTeamDefault],
        `${label}: anderer Ligaschnitt oder Aufsteigerwert`
      )
    );
  }
  check(() => assert.equal(xgScale(english), 1, "ohne xG gibt es nichts umzurechnen"));

  // 2. Dieselben Zeitgewichte wie der Fit, und nach der Umrechnung gleich viel xG wie Tore.
  for (const h of LEVEL_HALF_LIVES) {
    check(() => assert.deepStrictEqual(levelWeights(train, h), exponentialTimeWeights(train, h), `Gewichte bei H = ${h}`));
  }
  // Auch wenn das juengste Spiel nicht hinten steht. Sonst bekaeme alles danach volles Gewicht.
  const backwards = [...train].reverse();
  check(() =>
    assert.deepStrictEqual(levelWeights(backwards, 500), exponentialTimeWeights(backwards, 500), "die Gewichte haengen an der Reihenfolge der Spiele")
  );
  const fitWeights = exponentialTimeWeights(train, 500);
  let weightedGoals = 0;
  let weightedXg = 0;
  train.forEach((m, i) => {
    const xg = lookupMatchXg(m.homeTeam, m.awayTeam, parseMatchDate(m.date))!;
    weightedGoals += fitWeights[i] * (m.homeGoals + m.awayGoals);
    weightedXg += fitWeights[i] * (xg.homeXG + xg.awayXG);
  });
  check(() => closeTo(xgScale(train) * weightedXg, weightedGoals, 1e-9 * weightedGoals, "N1 trifft die gewichtete Torsumme"));

  // 3. Ein Fit nur auf Tore und ohne Ridge trifft das Niveau von selbst. Was der Faktor aus N2
  //    ausgleicht, kommt also aus xG und Ridge, und danach ist nichts mehr uebrig.
  const pure = buildLeagueModel(train, { halfLifeDays: 500 });
  check(() => closeTo(levelFactors(pure, train, [500])[0], 1, 1e-9, "Tore ohne Ridge: Faktor 1"));
  const candidate = buildLeagueModel(train, candidateModelOptions());
  const [factor] = levelFactors(candidate, train, [FIT_HALF_LIFE]);
  check(() => assert.ok(Math.abs(factor - 1) > 1e-4, "beim Kandidaten ist etwas auszugleichen, sonst prueft das hier nichts"));
  const withFactor = (model: typeof candidate, f: number) => ({
    ...model,
    avgHomeGoals: model.avgHomeGoals * f,
    avgAwayGoals: model.avgAwayGoals * f,
  });
  check(() => closeTo(levelFactors(withFactor(candidate, factor), train, [FIT_HALF_LIFE])[0], 1, 1e-12, "geeicht heisst: Faktor 1"));

  // 4. Der kurze Weg (Faktor je Block merken, danach malnehmen) ist der lange (Faktor im Modell).
  const run = (matches: typeof train) => (buildModel: ModelBuilder) =>
    buildWalkForwardContexts(["2016"], candidateModelOptions(), matches, buildModel, "pinnacleClose");
  const measured = measurePerBlock(run(seasons), () => 9, buildLeagueModel, (model, before) => levelFactors(model, before));
  const h180 = LEVEL_HALF_LIVES.indexOf(180);
  const explicit = run(seasons)((before, options) => {
    const model = buildLeagueModel(before, options);
    return withFactor(model, levelFactors(model, before)[h180]);
  });
  let worst = 0;
  measured.contexts[0].contexts.forEach((ctx, i) => {
    const f = measured.measured[0][i][h180];
    const long = explicit[0].contexts[i];
    worst = Math.max(worst, Math.abs((ctx.baseLambdaHome * f) / long.baseLambdaHome - 1), Math.abs((ctx.baseLambdaAway * f) / long.baseLambdaAway - 1));
  });
  check(() => assert.equal(measured.contexts[0].contexts.length, 306, "eine ganze Saison"));
  check(() => assert.ok(worst < 1e-12, `Faktor je Block weicht relativ um ${worst} vom Modell mit Faktor ab`));
  check(() =>
    assert.throws(
      () => measurePerBlock(run(seasons), () => 10, buildLeagueModel, () => 0),
      /34 Fits, aber 31 Bloecke/,
      "falsche Blockgroesse muss auffallen"
    )
  );

  // 5. Kein Faktor kennt die Zukunft: ab Block 10 fallen drei Heimtore mehr, davor aendert sich nichts.
  const cut = parseMatchDate(measured.contexts[0].contexts[90].date).getTime();
  const tampered = seasons.map((m) => (parseMatchDate(m.date).getTime() >= cut ? { ...m, homeGoals: m.homeGoals + 3 } : m));
  const factorsOf = (matches: typeof train) =>
    measurePerBlock(run(matches), () => 9, buildLeagueModel, (model, before) => [xgScale(before), ...levelFactors(model, before)]).measured[0];
  const honest = factorsOf(seasons);
  const changed = factorsOf(tampered);
  check(() => assert.deepStrictEqual(changed.slice(0, 90), honest.slice(0, 90), "ein Faktor kennt spaetere Spiele"));
  check(() => assert.ok(changed[305].every((x, i) => x > honest[305][i]), "die Gegenprobe veraendert spaetere Faktoren nicht"));

  // 6. Die Gitter wie in MESSLAUF.md.
  check(() => assert.deepEqual([...LEVEL_HALF_LIVES], [90, 180, 365, 500, 730, 1095], "Halbwertszeiten"));
  check(() => assert.equal(FIT_HALF_LIFE, 500, "N2 benutzt die Halbwertszeit des Fits"));
  check(() => assert.deepEqual([CONSTANT_GRID.length, CONSTANT_GRID[0], CONSTANT_GRID[50]], [51, 0.9, 1.15], "Gitter von K"));
  check(() => assert.ok(CONSTANT_GRID.includes(1), "K muss auch nichts tun koennen"));

  // 7. Die Lagen: N0 ist der Kandidat, N2 ist N3 mit 500 Tagen, und alle lassen das Verhaeltnis.
  const base: FormCase = {
    season: "2016",
    date: "01/09/2016",
    homeTeam: "Heim",
    awayTeam: "Gast",
    lambdaHome: 1.6,
    lambdaAway: 1.2,
    baseRate: { homeWinProb: 0.45, drawProb: 0.25, awayWinProb: 0.3 },
    temperature: 1.25,
    actualHome: 2,
    actualAway: 1,
  };
  const example: LevelCase = { base, scaledXg: { ...base, lambdaHome: 1.7 }, xgScale: 1.05, factors: [1.1, 1.08, 1.05, 1.02, 1.01, 0.99], marketOver: null };
  check(() => assert.equal(levelCase(example, "N0"), base));
  check(() => assert.equal(levelCase(example, "N1"), example.scaledXg));
  check(() => assert.deepStrictEqual(levelCase(example, "N2"), levelCase(example, "N3", 3)));
  check(() => closeTo(levelCase(example, "N2").lambdaHome, 1.6 * 1.02, 1e-15, "N2 nimmt den Faktor bei 500 Tagen"));
  check(() => assert.equal(levelCase(example, "K", CONSTANT_GRID.indexOf(1)), base));
  for (const scaled of [levelCase(example, "N3", 0), levelCase(example, "K", 40)]) {
    check(() => closeTo(scaled.lambdaHome / scaled.lambdaAway, 1.6 / 1.2, 1e-14, "das Verhaeltnis bleibt"));
  }

  // 8. Die Schaetzung: eine Wahl fuer alle Ligen, das ρ je Liga, und die ausgelassene Saison zaehlt
  //    nicht. Zwei Ligen, zwei Werte zur Wahl, zwei Saisons, drei ρ.
  const ll = [
    [
      [Float64Array.of(-3, -1, -3), Float64Array.of(-9, -9, 0)],
      [Float64Array.of(-2, -2, -4), Float64Array.of(-9, -9, -9)],
    ],
    [
      [Float64Array.of(-5, -5, -5), Float64Array.of(-9, -9, -9)],
      [Float64Array.of(-5, -5, -1), Float64Array.of(-9, -9, -9)],
    ],
  ];
  check(() => assert.deepEqual(bestChoice(ll, 1), { choice: 1, rhoIndex: [0, 2] }, "ohne Saison 2: die gemeinsame Summe entscheidet, bei Gleichstand das erste ρ"));
  check(() => assert.deepEqual(bestChoice([ll[0]], 1), { choice: 0, rhoIndex: [1] }, "Liga 1 allein waehlt anders"));
  check(() => assert.deepEqual(bestChoice([ll[0]], null), { choice: 0, rhoIndex: [2] }, "mit beiden Saisons"));
  const withoutLast = ll.map((league) => league.map((choice) => [choice[0], Float64Array.of(-7e5, 3e5, 1e6)]));
  check(() => assert.deepEqual(bestChoice(withoutLast, 1), bestChoice(ll, 1), "die ausgelassene Saison hat Einfluss"));

  // 9. Die Entscheidungsregel, Punkt fuer Punkt. p ist zweiseitig wie im Bootstrap.
  const boot = (meanDiff: number, pValue: number) => ({ meanDiff, pValue, ciLow: 0, ciHigh: 0, iterations: 1, n: 1 });
  const good = (name: LevelVariant, gain: number): LevelEvidence => ({
    name,
    scoreBundesliga: boot(gain, 0.02),
    scoreOthers: boot(-0.0001, 0.6),
    outcomeBundesliga: boot(-0.0001, 0.6),
    outcomePooled: boot(0.0001, 0.6),
    rpsBundesliga: boot(-0.0001, 0.6),
    rpsPooled: boot(0, 1),
    levelError: 0.02,
  });
  const criteria = (change: Partial<LevelEvidence>) => levelCriteria({ ...good("N1", 0.001), ...change }, -0.06);
  check(() => assert.deepEqual(criteria({}), [true, true, true, true]));
  check(() => assert.deepEqual(criteria({ scoreBundesliga: boot(0.001, 0.08) }), [true, true, true, true], "einseitig 0,04"));
  check(() => assert.deepEqual(criteria({ scoreBundesliga: boot(0.001, 0.12) }), [false, true, true, true], "einseitig 0,06"));
  check(() => assert.deepEqual(criteria({ scoreBundesliga: boot(-0.001, 0.01) }), [false, true, true, true], "falsche Richtung"));
  check(() => assert.deepEqual(criteria({ scoreOthers: boot(-0.001, 0.04) }), [true, false, true, true]));
  check(() => assert.deepEqual(criteria({ scoreOthers: boot(0.001, 0.04) }), [true, true, true, true], "besser ist kein Ausschluss"));
  for (const key of ["outcomeBundesliga", "outcomePooled", "rpsBundesliga", "rpsPooled"] as const) {
    check(() => assert.deepEqual(criteria({ [key]: boot(-0.001, 0.04) }), [true, true, false, true], key));
  }
  check(() => assert.deepEqual(criteria({ levelError: 0.07 }), [true, true, true, false], "uebers Ziel hinaus und weiter weg"));

  const distances = (byName: Partial<Record<LevelVariant, PairedDistance>>) => (simple: LevelVariant) => byName[simple]!;
  const three = [good("N1", 0.001), good("N2", 0.0015), good("N3", 0.0016)];
  const far = { mean: 0.0006, standardError: 0.0005 };
  const near = { mean: 0.0001, standardError: 0.0005 };
  check(() => assert.equal(chooseLevel(three, -0.06, distances({ N1: far, N2: near })), "N2", "die einfachere, wenn der Abstand im Rauschen liegt"));
  check(() => assert.equal(chooseLevel(three, -0.06, distances({ N1: far, N2: far })), "N3", "sonst die beste"));
  check(() => assert.equal(chooseLevel(three, -0.06, distances({ N1: near, N2: near })), "N2", "unter gleich einfachen der groessere Gewinn"));
  check(() =>
    assert.equal(chooseLevel(three.slice(0, 2), -0.06, () => assert.fail("gleich viele freie Werte: kein Vorrang")), "N2")
  );
  check(() => assert.equal(chooseLevel([{ ...three[2], levelError: 0.09 }, three[0]], -0.06, distances({ N1: far })), "N1", "wer nicht in Frage kommt, zaehlt nicht"));
  check(() => assert.equal(chooseLevel(three.map((e) => ({ ...e, levelError: 0.09 })), -0.06, distances({})), null));

  // 10. Nichts davon im Vorhersageweg oder im Kandidaten, und kein Holdout.
  for (const file of [
    "src/model/predictPipeline.ts",
    "src/model/livePipeline.ts",
    "src/model/candidate.ts",
    "src/model/teamStrength.ts",
    "src/scripts/forwardLog.ts",
    "src/scripts/predict.ts",
    "src/scripts/kickoffSnapshot.ts",
    "src/data/displayPredictions.ts",
    "src/app/api/predictions/route.ts",
  ]) {
    const source = readFileSync(join(process.cwd(), file), "utf-8");
    check(() => assert.ok(!/goalLevel/.test(source), `${file} benutzt das Torniveau aus Messplan 4`));
  }
  for (const file of ["src/scripts/goalLevel.ts", "src/eval/goalLevel.ts"]) {
    const source = readFileSync(join(process.cwd(), file), "utf-8");
    check(() => assert.ok(!/holdoutPlan|LEAGUE_HOLDOUT_SEASONS/.test(source), `${file} oeffnet den Holdout`));
  }
});

// ---------------------------------------------------------------------------

section("Vorwaerts-Log: Nachtrag nach gescheiterter Recherche", () => {
  // Der Fall, der einen Spieltag gekostet haette: Recherche scheitert, protokolliert wird
  // trotzdem (llm: null), vor Anpfiff wird repariert. Derselbe Hash, derselbe Schluessel --
  // frueher uebersprungen, jetzt nachgetragen.
  check(() => assert.equal(logDecision([], false), "neu"));
  check(() => assert.equal(logDecision([], true), "neu"));
  check(() => assert.equal(logDecision([false], true), "nachtrag"));

  // Zweiter Lauf ohne Kontext: nichts gewonnen, also auch keine zweite Zeile.
  check(() => assert.equal(logDecision([false], false), "vorhanden"));

  // Eine Zeile MIT Kontext wird nie ersetzt, auch nicht durch einen neuen Kontext. Sonst
  // liesse sich neu recherchieren, bis der Befund gefaellt.
  check(() => assert.equal(logDecision([true], true), "vorhanden"));
  check(() => assert.equal(logDecision([true], false), "vorhanden"));
  check(() => assert.equal(logDecision([false, true], true), "vorhanden"));

  const row = (loggedAt: string | undefined, hash: string, marker: string) => ({
    loggedAt,
    season: "2026",
    matchday: 4,
    configHash: hash,
    homeTeam: "Bayern Munich",
    awayTeam: "Schalke 04",
    marker,
  });

  // Die spaetere Zeile gewinnt, unabhaengig von der Reihenfolge in der Datei.
  {
    const early = row("2026-09-18T15:30:00.000Z", "aaaa", "ohne");
    const late = row("2026-09-18T16:15:00.000Z", "aaaa", "mit");
    for (const order of [[early, late], [late, early]]) {
      const { kept, superseded } = latestPerKey(order);
      check(() => assert.equal(kept.length, 1));
      check(() => assert.equal(kept[0].marker, "mit"));
      check(() => assert.equal(superseded, 1));
    }
  }

  // Verschiedene Hashes sind verschiedene Pipelines und ersetzen einander nicht.
  {
    const { kept, superseded } = latestPerKey([
      row("2026-09-18T15:30:00.000Z", "aaaa", "a"),
      row("2026-09-18T16:15:00.000Z", "bbbb", "b"),
    ]);
    check(() => assert.equal(kept.length, 2));
    check(() => assert.equal(superseded, 0));
  }

  // Ohne loggedAt verliert eine Zeile gegen jede mit; untereinander gewinnt die spaetere.
  {
    const { kept } = latestPerKey([row(undefined, "aaaa", "alt"), row("2026-09-18T15:30:00.000Z", "aaaa", "neu")]);
    check(() => assert.equal(kept[0].marker, "neu"));
    const { kept: both } = latestPerKey([row(undefined, "aaaa", "erste"), row(undefined, "aaaa", "zweite")]);
    check(() => assert.equal(both[0].marker, "zweite"));
  }

  // Der Schluessel muss alle fuenf Felder tragen. Faellt eines weg, ersetzen sich Zeilen
  // verschiedener Spieltage oder Konfigurationen gegenseitig.
  {
    const base = row("2026-09-18T15:30:00.000Z", "aaaa", "x");
    const variants = [
      { ...base, season: "2027" },
      { ...base, matchday: 5 },
      { ...base, configHash: "bbbb" },
      { ...base, homeTeam: "Hamburg" },
      { ...base, awayTeam: "Hamburg" },
    ];
    for (const v of variants) check(() => assert.notEqual(logKey(v), logKey(base)));
  }
});

// ---------------------------------------------------------------------------

section("Vorwaerts-Log: Alarm und zu spaete Recherche", () => {
  const fx = [
    { homeTeam: "A", awayTeam: "B", date: "2026-09-18T20:30:00", matchday: 4 },
    { homeTeam: "C", awayTeam: "D", date: "2026-09-19T15:30:00", matchday: 4 },
    { homeTeam: "E", awayTeam: "F", date: "2026-09-11T20:30:00", matchday: 3 },
  ];
  const line = (matchday: number, homeTeam: string, awayTeam: string, season = "2026") => ({
    season,
    matchday,
    homeTeam,
    awayTeam,
  });
  const samstagAbend = new Date("2026-09-19T20:00:00Z");

  // Angepfiffen und nicht im Log -> Alarm. Nicht angepfiffen -> kein Alarm.
  check(() => {
    const miss = missingAfterKickoff(fx, [line(4, "C", "D")], "2026", samstagAbend, parseKickoff, []);
    assert.deepEqual(miss.map((m) => `${m.homeTeam}${m.awayTeam}`).sort(), ["AB", "EF"]);
  });
  check(() =>
    assert.equal(missingAfterKickoff(fx, [], "2026", new Date("2026-09-10T00:00:00Z"), parseKickoff, []).length, 0)
  );
  // Eine bekannte Luecke schweigt, aber nur fuer ihre Saison und ihren Spieltag.
  check(() => {
    const gaps = [{ season: "2026", matchday: 3 }];
    const miss = missingAfterKickoff(fx, [line(4, "A", "B"), line(4, "C", "D")], "2026", samstagAbend, parseKickoff, gaps);
    assert.equal(miss.length, 0);
    const andereSaison = missingAfterKickoff(fx, [line(4, "A", "B"), line(4, "C", "D")], "2026", samstagAbend, parseKickoff, [{ season: "2025", matchday: 3 }]);
    assert.equal(andereSaison.length, 1);
  });
  // Zeilen einer anderen Saison zaehlen nicht als Evidenz fuer diese.
  check(() =>
    assert.equal(
      missingAfterKickoff(fx, [line(4, "A", "B", "2025"), line(4, "C", "D"), line(3, "E", "F")], "2026", samstagAbend, parseKickoff, []).length,
      1
    )
  );

  // Der echte Stand am 16.09.2026: ohne Ausnahmen fehlt genau Spieltag 3, mit KNOWN_GAPS
  // nichts. Das Log ist append-only, die Aussage bleibt also wahr.
  check(() => {
    const echteFx = JSON.parse(readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8"));
    const log = readFileSync(join(process.cwd(), "data", "forward_log.jsonl"), "utf-8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l));
    const stichtag = new Date("2026-09-16T12:00:00Z");
    const ohne = missingAfterKickoff(echteFx, log, "2026", stichtag, parseKickoff, []);
    assert.deepEqual([...new Set(ohne.map((m) => m.matchday))], [3]);
    assert.equal(ohne.length, 9);
    assert.equal(missingAfterKickoff(echteFx, log, "2026", stichtag, parseKickoff, KNOWN_GAPS).length, 0);
  });
  check(() => assert.ok(KNOWN_GAPS.every((g) => g.grund.length > 40), "jede bekannte Luecke braucht einen Grund"));
  check(() =>
    assert.ok(KNOWN_RESEARCH_GAPS.every((g) => g.grund.length > 40), "jeder Spieltag ohne Recherche braucht einen Grund")
  );

  // Fehlende Recherche: eine Zeile ohne Kontext ist keine Recherche, eine mit schon.
  const mitKontext = (matchday: number, season = "2026") => ({ season, matchday, llm: { fetchedAt: "2026-09-18T15:30:00Z" } });
  const ohneKontext = (matchday: number) => ({ season: "2026", matchday, llm: null });
  check(() => {
    const miss = missingResearchAfterKickoff(fx, [ohneKontext(4), mitKontext(3)], "2026", samstagAbend, parseKickoff, []);
    assert.deepEqual(miss, [{ matchday: 4, firstKickoff: "2026-09-18T20:30:00" }], "nur llm: null zaehlt nicht");
  });
  check(() =>
    assert.equal(
      missingResearchAfterKickoff(fx, [ohneKontext(4), mitKontext(4), mitKontext(3)], "2026", samstagAbend, parseKickoff, []).length,
      0,
      "eine Zeile mit Kontext genuegt fuer den Spieltag"
    )
  );
  // Vor dem ersten Anpfiff kein Alarm, auch wenn noch nichts recherchiert ist.
  check(() =>
    assert.deepEqual(
      missingResearchAfterKickoff(fx, [], "2026", new Date("2026-09-18T18:00:00Z"), parseKickoff, []).map((m) => m.matchday),
      [3]
    )
  );
  // Eine Recherche aus einer anderen Saison zaehlt nicht.
  check(() =>
    assert.equal(missingResearchAfterKickoff(fx, [mitKontext(4, "2025"), mitKontext(3)], "2026", samstagAbend, parseKickoff, []).length, 1)
  );

  // Der echte Stand am 18.11.2026: ohne Ausnahmen fehlen Spieltag 3 (gar keine Zeile) und 5
  // bis 9 (nur Basismodell). Mit den bekannten Luecken schweigt der Alarm.
  check(() => {
    const echteFx = JSON.parse(readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8"));
    const log = readFileSync(join(process.cwd(), "data", "forward_log.jsonl"), "utf-8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l));
    const stichtag = new Date("2026-11-18T12:00:00Z");
    const ohne = missingResearchAfterKickoff(echteFx, log, "2026", stichtag, parseKickoff, []);
    assert.deepEqual(ohne.map((m) => m.matchday), [3, 5, 6, 7, 8, 9]);
    assert.equal(missingResearchAfterKickoff(echteFx, log, "2026", stichtag, parseKickoff).length, 0);
  });

  // Zu spaete Recherche, gemessen am Anpfiff der jeweiligen Partie.
  const anpfiff = new Date("2026-09-04T18:30:00Z");
  const vorher = (n: number) => new Date(anpfiff.getTime() - n * 60000).toISOString();
  check(() => assert.equal(researchTooLate(anpfiff, vorher(31), HARD_FLOOR_MINUTES), true));
  check(() => assert.equal(researchTooLate(anpfiff, vorher(89), HARD_FLOOR_MINUTES), true));
  check(() => assert.equal(researchTooLate(anpfiff, vorher(90), HARD_FLOOR_MINUTES), false));
  check(() => assert.equal(researchTooLate(anpfiff, "kein Datum", HARD_FLOOR_MINUTES), false));

  // Im echten Log genau diese Zeilen. Kommt eine dazu, hat die Untergrenze versagt -- das
  // soll hier auffallen.
  //
  // Spieltag 2: die Freitagspartie, von Hand nachgeholt.
  // Spieltag 4 (Bayern-Union, Anpfiff 18:30 UTC), aufgefallen am 18.11.2026: fetchedAt
  // 17:00:56 UTC, also 89,1 Minuten vor Anpfiff. Die Untergrenze hat trotzdem gegriffen:
  // decideResearch haette ab 17:00:00 abgelehnt, entschieden wurde also vorher. fetchedAt
  // stempelt erst NACH der Recherche, und die dauerte knapp eine Minute. Informationslage
  // unveraendert (Aufstellungen erscheinen 60 bis 75 Minuten vorher). Die Entscheidung mit
  // einem Puffer fuer die Recherchedauer zu treffen, waere eine Aenderung am eingefrorenen
  // Recherchefenster -- erst zur naechsten Saison.
  check(() => {
    const log = readFileSync(join(process.cwd(), "data", "forward_log.jsonl"), "utf-8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l));
    const zuSpaet = log.filter(
      (e) => e.llm?.fetchedAt && researchTooLate(parseKickoff(e.kickoff), e.llm.fetchedAt, HARD_FLOOR_MINUTES)
    );
    assert.deepEqual(
      zuSpaet.map((e) => `${e.matchday}|${e.kickoff}`),
      ["2|2026-09-04T20:30:00", "4|2026-09-18T20:30:00"]
    );
  });
});

// ---------------------------------------------------------------------------

// Lebt der Taktgeber? Die Pruefung sieht die Ursache statt des Schadens (src/data/taktgeber.ts).
// Geprueft wird, woran ein Taktgeber-Lauf erkannt wird, wann sie anschlaegt, und dass
// spielkontext.yml den Titel wirklich setzt -- fehlte er, waere die Pruefung fuer immer rot,
// obwohl der Taktgeber laeuft.
section("Taktgeber lebt", () => {
  const lauf = (event: string, grund: string, created_at: string): WorkflowRunSummary => ({
    event,
    display_title: `Spielkontext (${grund})`,
    created_at,
  });
  const jetzt = new Date("2026-11-26T12:00:00Z");
  const vor = (stunden: number) => new Date(jetzt.getTime() - stunden * 3600000).toISOString();

  check(() => assert.equal(isTaktgeberRun(lauf("workflow_dispatch", "taktgeber", vor(1))), true));
  check(() => assert.equal(isTaktgeberRun(lauf("workflow_dispatch", "manuell", vor(1))), false, "der Knopf auf der Seite"));
  check(() => assert.equal(isTaktgeberRun(lauf("schedule", "planmaessig", vor(1))), false, "GitHubs Zeitplan"));
  check(() => assert.equal(isTaktgeberRun(lauf("schedule", "taktgeber", vor(1))), false, "nur workflow_dispatch zaehlt"));
  check(() =>
    assert.equal(
      isTaktgeberRun({ event: "workflow_dispatch", display_title: "Spielkontext", created_at: vor(1) }),
      false,
      "Laeufe von vor dem run-name tragen keinen Grund im Titel"
    )
  );
  check(() => assert.equal(TAKTGEBER_TICKS_PRO_TAG, 44, "viertelstuendlich von 8 bis 18 Uhr UTC"));

  // Der Stand vom 24.11.2026: nur GitHubs Zeitplan und ein Knopfdruck, kein Taktgeber.
  check(() => {
    const b = taktgeberBefund(
      [
        lauf("schedule", "planmaessig", vor(3)),
        lauf("schedule", "planmaessig", vor(9)),
        lauf("workflow_dispatch", "manuell", vor(5)),
      ],
      jetzt
    );
    assert.equal(b.status, "stumm");
    assert.equal(b.taktgeber, 0);
    assert.equal(b.andereDispatch, 1);
    assert.equal(b.juengster, null);
  });
  check(() => assert.equal(taktgeberBefund([], jetzt).status, "stumm"));

  // Ein voller Tag lebt; die Grenze zu "duenn" liegt bei der Haelfte der erwarteten Ticks.
  const ticks = (n: number) =>
    Array.from({ length: n }, (_, i) => lauf("workflow_dispatch", "taktgeber", vor(0.25 + i * 0.25)));
  check(() => assert.equal(taktgeberBefund(ticks(44), jetzt).status, "lebt"));
  check(() => assert.equal(taktgeberBefund(ticks(22), jetzt).status, "lebt"));
  check(() => assert.equal(taktgeberBefund(ticks(21), jetzt).status, "duenn"));
  check(() => assert.equal(taktgeberBefund(ticks(1), jetzt).status, "duenn", "ein Lauf ist kein Alarm"));
  check(() => assert.equal(taktgeberBefund(ticks(3), jetzt).juengster, vor(0.25)));

  // Aelter als 24 Stunden zaehlt nicht, auch nicht knapp.
  check(() =>
    assert.equal(taktgeberBefund([lauf("workflow_dispatch", "taktgeber", vor(24.01))], jetzt).status, "stumm")
  );
  check(() =>
    assert.equal(taktgeberBefund([lauf("workflow_dispatch", "taktgeber", vor(23.99))], jetzt).status, "duenn")
  );

  // Der Titel in spielkontext.yml: mit grund=taktgeber wird er als Taktgeber-Lauf erkannt,
  // mit jedem anderen Grund nicht.
  check(() => {
    const yml = readFileSync(join(process.cwd(), ".github", "workflows", "spielkontext.yml"), "utf-8");
    const m = yml.match(/^run-name:\s*(.+)$/m);
    assert.ok(m, "spielkontext.yml setzt keinen run-name -- die Taktgeber-Pruefung waere fuer immer rot");
    const ausdruck = "${{ inputs.grund || 'planmaessig' }}";
    assert.ok(m[1].includes(ausdruck), `run-name ohne ${ausdruck}`);
    const titel = (grund: string) => m[1].replace(ausdruck, grund).trim();
    assert.equal(isTaktgeberRun({ event: "workflow_dispatch", display_title: titel("taktgeber"), created_at: vor(1) }), true);
    assert.equal(isTaktgeberRun({ event: "workflow_dispatch", display_title: titel("manuell"), created_at: vor(1) }), false);
  });
});

// ---------------------------------------------------------------------------

section("Admin-Token verraet das Passwort nicht", () => {
  const saved = {
    password: process.env.ADMIN_PASSWORD,
    secret: process.env.ADMIN_TOKEN_SECRET,
  };
  const setEnv = (password: string | undefined, secret: string | undefined) => {
    if (password === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = password;
    if (secret === undefined) delete process.env.ADMIN_TOKEN_SECRET;
    else process.env.ADMIN_TOKEN_SECRET = secret;
  };

  const PASSWORT = "ein-langes-testpasswort-2026";
  const GEHEIMNIS = "a".repeat(MIN_TOKEN_SECRET_LENGTH) + "-geheimnis";
  const jetzt = new Date("2026-09-16T12:00:00Z");

  try {
    // Konfiguration: ohne Geheimnis, mit zu kurzem Passwort oder mit dem Passwort als
    // Geheimnis gibt es keinen Admin-Modus -- und jedes Mal einen benannten Grund.
    setEnv(undefined, undefined);
    check(() => assert.equal(isAdminConfigured(), false));
    setEnv(PASSWORT, undefined);
    check(() => assert.ok(adminConfigProblem()!.includes("ADMIN_TOKEN_SECRET")));
    setEnv("x".repeat(MIN_PASSWORD_LENGTH - 1), GEHEIMNIS);
    check(() => assert.ok(adminConfigProblem()!.includes("kuerzer")));
    setEnv("x".repeat(MIN_PASSWORD_LENGTH), "y".repeat(MIN_TOKEN_SECRET_LENGTH - 1));
    check(() => assert.ok(adminConfigProblem()!.includes("ADMIN_TOKEN_SECRET")));
    setEnv(GEHEIMNIS, GEHEIMNIS);
    check(() => assert.ok(adminConfigProblem()!.includes("nicht dasselbe")));
    setEnv(PASSWORT, GEHEIMNIS);
    check(() => assert.equal(adminConfigProblem(), null));

    // Der Normalweg.
    check(() => assert.equal(checkPassword(PASSWORT), true));
    check(() => assert.equal(checkPassword(PASSWORT + "x"), false));
    check(() => assert.equal(checkPassword(undefined), false));
    const token = issueToken(jetzt);
    check(() => assert.equal(verifyToken(token, jetzt), true));

    // Ablaufzeit laesst sich ohne Geheimnis nicht verlaengern.
    const [payload, signature] = [token.slice(0, token.lastIndexOf(".")), token.slice(token.lastIndexOf(".") + 1)];
    check(() => assert.equal(verifyToken(`${Number(payload) + 86400}.${signature}`, jetzt), false));
    check(() => assert.equal(verifyToken(token, new Date((Number(payload) + 1) * 1000)), false));

    // Der Angriff aus der Fragerunde: mit dem Token und dem RICHTIGEN Passwort die Signatur
    // nachrechnen. Frueher traf das -- es war exakt die Signatur. Ohne Geheimnis darf es
    // nicht treffen, sonst liesse sich jeder Kandidat offline pruefen.
    check(() => {
      const alterWeg = createHmac("sha256", PASSWORT).update(`tippki-admin-v1|${payload}`).digest("hex");
      assert.notEqual(alterWeg, signature, "Token laesst sich mit dem Passwort allein nachrechnen");
    });

    // Neues Passwort oder neues Geheimnis entwertet alle ausgegebenen Token.
    setEnv(PASSWORT + "-neu", GEHEIMNIS);
    check(() => assert.equal(verifyToken(token, jetzt), false, "neues Passwort, altes Token gilt noch"));
    setEnv(PASSWORT, GEHEIMNIS + "-neu");
    check(() => assert.equal(verifyToken(token, jetzt), false, "neues Geheimnis, altes Token gilt noch"));
  } finally {
    setEnv(saved.password, saved.secret);
  }
});

// ---------------------------------------------------------------------------

console.log(`\n${checkCount} Checks in ${sectionCount} Abschnitten bestanden.\n`);
