// Verhaltensabdruck der Modelllogik (VERBESSERUNGEN.md, Punkt 8, Stufe 2).
//
// Der configHash sieht Zahlen, aber keine Logik. Dafuer gibt es MODEL_LOGIC_VERSION, einen
// Handzaehler -- und der haelt nur, solange jemand daran denkt. Hier wird deshalb der ganze
// Vorhersageweg auf festen Eingaben gerechnet (Fit, Formkurve, Matrix, Temperatur,
// Spielkontext, beide Live-Pipelines) und das Ergebnis gehasht. Bewegt sich der Abdruck bei
// gleichem configHash, hat jemand die Logik geaendert, ohne den Zaehler zu erhoehen.
//
// Der Abdruck steht NICHT im configHash. Er ist nur eine Pruefung, das Vorwaerts-Log bleibt
// ungeschnitten.
//
// Eingaben sind echte Spiele aus abgeschlossenen Saisons. Neue Ergebnisse bewegen also
// nichts. Korrigiert jemand alte Daten, faellt das ueber inputFingerprint getrennt auf und
// sieht nicht wie eine Logikaenderung aus.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadAllMatches, parseMatchDate, type Match } from "../data/loadMatches";
import type { LlmMatchContext } from "../llm/matchContext";
import { outcomeBaseRate } from "../model/candidate";
import { fnv1a } from "../model/fnv1a";
import { SWITCH_MATCHDAY, livePipelineFor } from "../model/livePipeline";
import { predictPipeline } from "../model/predictPipeline";
import { buildLeagueModel } from "../model/teamStrength";
import { computeXgForm } from "../model/xgForm";

// Ab dieser Saison zaehlt nichts mehr hinein. Literal, damit der Abdruck nicht mitwandert,
// wenn FORWARD_SEASON zur naechsten Saison weiterrueckt.
const CLOSED_BEFORE = "2026";
const SAMPLE_SEASON = "2025";
const SAMPLE_STRIDE = 9;

const closedMatches = (): Match[] => loadAllMatches().filter((m) => m.season < CLOSED_BEFORE);

// Fuer den Fit nur Spiele von Dezember bis Februar. Die Zeitgewichte rechnen in Ortszeit; ueber
// eine Zeitumstellung hinweg waere ein Spiel in Berlin eine Stunde aelter als auf dem
// UTC-Rechner in GitHub Actions, und der Abdruck hinge an der Zeitzone.
const fitMatches = (): Match[] =>
  closedMatches().filter((m) => [11, 0, 1].includes(parseMatchDate(m.date).getMonth()));

export function inputFingerprint(): string {
  const xg: { season: string }[] = JSON.parse(
    readFileSync(join(process.cwd(), "data", "xg_bundesliga.json"), "utf-8")
  );
  return fnv1a(
    JSON.stringify([
      closedMatches().map((m) => [m.season, m.date, m.homeTeam, m.awayTeam, m.homeGoals, m.awayGoals]),
      xg.filter((m) => m.season < CLOSED_BEFORE),
    ])
  );
}

const CONTEXT: LlmMatchContext = {
  homeTeam: "A",
  awayTeam: "B",
  foundAnything: true,
  summary: "",
  keyFactors: [
    {
      team: "home",
      category: "absence",
      subject: "X",
      role: "forward",
      importance: "key",
      direction: "weakens",
      certainty: "confirmed",
      note: "",
      source: "",
    },
  ],
};

// Auf 8 Nachkommastellen gerundet, damit Rundungsrauschen der letzten Stellen nicht zaehlt.
export function modelLogicFingerprint(): string {
  const samples: string[] = [];
  const push = (...values: number[]) => samples.push(values.map((x) => x.toFixed(8)).join("|"));

  const season = closedMatches().filter((m) => m.season === SAMPLE_SEASON);
  const sampled = season.filter((_, i) => i % SAMPLE_STRIDE === 0);

  for (const matchday of [SWITCH_MATCHDAY - 1, SWITCH_MATCHDAY]) {
    const pipeline = livePipelineFor(matchday);
    const model = buildLeagueModel(fitMatches(), pipeline.modelOptions);
    // Bezug der Temperatur aus denselben festen Spielen; livePipelineFor nimmt alle vor
    // FORWARD_SEASON, das wanderte zur naechsten Saison mit.
    const options = pipeline.options.temperatureReference
      ? { ...pipeline.options, temperatureReference: outcomeBaseRate(closedMatches()) }
      : pipeline.options;

    const sample = (homeTeam: string, awayTeam: string, date: Date, llmContext: LlmMatchContext | null) => {
      const homeForm = computeXgForm(homeTeam, date);
      const awayForm = computeXgForm(awayTeam, date);
      const out = predictPipeline({ model, homeTeam, awayTeam, homeForm, awayForm, llmContext, ...options });
      push(homeForm, awayForm, out.formLambdaHome, out.formLambdaAway, out.lambdaHome, out.lambdaAway, ...out.matrix.cells);
    };

    for (const m of sampled) {
      const date = parseMatchDate(m.date);
      sample(m.homeTeam, m.awayTeam, date, null);
      sample(m.homeTeam, m.awayTeam, date, CONTEXT);
    }
    // Ein Team ohne Historie, fuer den Aufsteiger-Ersatzwert.
    const last = season[season.length - 1];
    sample("Unbekannter Aufsteiger", last.awayTeam, parseMatchDate(last.date), null);
  }
  return fnv1a(samples.join(","));
}
