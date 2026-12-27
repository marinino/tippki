// Nur fuer selfCheck: spielt refreshSeasonData in einem Wegwerf-Verzeichnis gegen nachgestellte
// Quellen durch, ohne Netz.
//
// Eigener Prozess, weil die Datenmodule ihr Verzeichnis beim Laden aus process.cwd() ableiten;
// im selfCheck-Prozess waere das echte data/ dran. Aus demselben Grund die Sperre unten: von
// Hand im Projektordner gestartet, ueberschriebe das Skript die echten Daten.
//
// Die Szenarien kommen als JSON ueber stdin, das Ergebnis geht als JSON nach stdout.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RefreshSummary } from "../data/refreshResults";
import type { XgMatch } from "../data/fotmobXg";
import type { FixtureRow } from "../data/xgNachtrag";

export interface ProbeMatch {
  homeTeam: string;
  awayTeam: string;
  // Anpfiff in UTC, wie OpenLigaDB ihn meldet.
  kickoff: string;
  goals: [number, number];
}

export interface ProbeScenario {
  // Stand auf der Platte vor dem Lauf.
  csv: string;
  xg: XgMatch[];
  fixtures: FixtureRow[];
  nachtrag: unknown[];
  // Was die Quellen antworten. null = nicht erreichbar bzw. Wartungsseite, "ohneListe" = JSON,
  // in dem die Spielliste fehlt.
  openLiga: ProbeMatch[] | null;
  understat:
    | { homeTeam: string; awayTeam: string; date: string; goals: [number, number]; xg: [number, number] | null }[]
    | "ohneListe"
    | null;
  footballData: string | null;
}

export interface ProbeResult {
  summary?: RefreshSummary;
  error?: string;
  csv: string;
  xg: XgMatch[];
  // Wurde FotMob ueberhaupt gefragt? Nur dann, wenn danach noch etwas fehlt.
  askedFotmob: boolean;
}

const SEASON = "2026";

async function main(): Promise<void> {
  if (existsSync(join(process.cwd(), "package.json"))) {
    throw new Error("refreshProbe laeuft nur in einem Wegwerf-Verzeichnis, nie im Projekt.");
  }
  const scenarios: ProbeScenario[] = JSON.parse(readFileSync(0, "utf-8"));
  const dataDir = join(process.cwd(), "data");
  mkdirSync(dataDir, { recursive: true });
  const csvPath = join(dataDir, "D1_2627.csv");
  const xgPath = join(dataDir, "xg_bundesliga.json");

  let current: ProbeScenario = scenarios[0];
  let askedFotmob = false;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("openligadb.de")) {
      if (!current.openLiga) return new Response("Wartung", { status: 503 });
      return Response.json(
        current.openLiga.map((m) => ({
          matchDateTime: m.kickoff,
          team1: { teamName: m.homeTeam },
          team2: { teamName: m.awayTeam },
          matchIsFinished: true,
          matchResults: [{ resultTypeID: 2, pointsTeam1: m.goals[0], pointsTeam2: m.goals[1] }],
        }))
      );
    }
    if (url.includes("understat.com")) {
      if (current.understat === null) return new Response("<html>We will come back soon</html>");
      if (current.understat === "ohneListe") return Response.json({ error: "season not found" });
      return Response.json({
        dates: current.understat.map((m) => ({
          isResult: true,
          datetime: m.date,
          h: { title: m.homeTeam },
          a: { title: m.awayTeam },
          goals: { h: String(m.goals[0]), a: String(m.goals[1]) },
          xG: { h: m.xg && String(m.xg[0]), a: m.xg && String(m.xg[1]) },
        })),
      });
    }
    if (url.includes("football-data.co.uk")) {
      if (current.footballData === null) throw new TypeError("fetch failed");
      return new Response(current.footballData);
    }
    if (url.includes("fotmob.com")) {
      askedFotmob = true;
      return new Response("Unauthorized", { status: 401 });
    }
    throw new Error(`Unerwarteter Abruf: ${url}`);
  };

  // Erst jetzt laden: die Module lesen process.cwd() beim Import.
  const { refreshSeasonData } = await import("../data/refreshResults");

  const results: ProbeResult[] = [];
  for (const scenario of scenarios) {
    current = scenario;
    askedFotmob = false;
    writeFileSync(csvPath, scenario.csv);
    writeFileSync(xgPath, JSON.stringify(scenario.xg));
    writeFileSync(join(dataDir, "fixtures.json"), JSON.stringify(scenario.fixtures));
    writeFileSync(join(dataDir, "xg_nachtrag.json"), JSON.stringify({ eintraege: scenario.nachtrag }));

    const outcome: Pick<ProbeResult, "summary" | "error"> = {};
    try {
      outcome.summary = await refreshSeasonData(SEASON);
    } catch (err) {
      outcome.error = err instanceof Error ? err.message : String(err);
    }
    results.push({
      ...outcome,
      csv: readFileSync(csvPath, "utf-8"),
      xg: JSON.parse(readFileSync(xgPath, "utf-8")),
      askedFotmob,
    });
  }
  process.stdout.write(JSON.stringify(results));
}

await main();
