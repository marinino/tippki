// Was eingefroren ist: Konfigurations-Hash und Kandidat 2027/28.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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
import { loadAllMatches } from "../data/loadMatches";
import {
  buildContexts,
  candidateRunSpec,
  evaluateRun,
  type PredictionContext,
  type SeasonContexts,
} from "../eval/backtestCore";
import {
  CANDIDATE_2027,
  CANDIDATE_FINGERPRINT,
  candidateFingerprint,
  candidateMatrix,
  outcomeBaseRate,
  ratioFormLambdas,
  type CandidateConfig,
} from "../model/candidate";
import { parseKickoff } from "../data/kickoff";
import { computeXgForm } from "../model/xgForm";
import { PRODUCTION_MODEL_OPTIONS } from "../model/teamStrength";
import { predictPipeline } from "../model/predictPipeline";
import { toLlmAdjustment } from "../llm/llmAdjustment";
import {
  EXTRACTION_BLOCK_SIZE,
  FACT_CATEGORIES,
  type LlmKeyFactor,
  type PlayerRole,
} from "../llm/matchContext";
import {
  DEFAULT_OUTCOME_TEMPERATURE,
  applyOutcomeTemperature,
  applyOutcomeTemperatureTowards,
  buildDixonColesMatrix,
  outcomeMasses,
  scoreProb,
} from "../model/scoreMatrix";
import { outcomeOf, type OutcomeProbs } from "../eval/metrics";
import { check, closeTo, section } from "./harness";
import { inputFingerprint, modelLogicFingerprint } from "./logikAbdruck";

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

// Verhaltensabdruck je Stand der beiden Live-Hashes. Eine bestehende Zeile nie aendern: eine
// neue Logik braucht MODEL_LOGIC_VERSION + 1, damit neue Hashes und hier eine neue Zeile
// (SAISONBETRIEB.md, "Sonderfall: ein echter Fehler").
const LOGIC_FINGERPRINTS: Record<string, string> = {
  "3cc0ddad|59ddd123": "7fd35542",
};
// Die Spiele, auf denen der Abdruck rechnet (abgeschlossene Saisons bis 2025/26).
const LOGIC_INPUT_FINGERPRINT = "15d343b9";

section("Modelllogik: Verhaltensabdruck", () => {
  // Zuerst die Eingaben. Schlaegt nur das an, wurden alte Ergebnisse oder xG-Werte geaendert,
  // nicht die Logik. War das Absicht, beide Abdruecke neu aufnehmen, ohne Zaehler.
  check(() =>
    assert.equal(
      inputFingerprint(),
      LOGIC_INPUT_FINGERPRINT,
      "Daten einer abgeschlossenen Saison haben sich geaendert (data/D1_*.csv oder xg_bundesliga.json)"
    )
  );
  check(() =>
    assert.equal(
      modelLogicFingerprint(),
      LOGIC_FINGERPRINTS[`${FROZEN_CONFIG_HASH}|${KANDIDAT_CONFIG_HASH}`],
      "die Modelllogik rechnet anders als unter diesen configHashes festgehalten. Versehen: " +
        "zuruecknehmen. Reparatur: MODEL_LOGIC_VERSION erhoehen (SAISONBETRIEB.md, Sonderfall)"
    )
  );
});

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
