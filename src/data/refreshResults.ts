import { parse } from "csv-parse/sync";
import { readFileSync, rmSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import { OPENLIGADB_TO_OUR_NAME } from "./openligaTeamNames";
import { clearMatchCache, parseCsvFile, seasonToFilenameSuffix, type Match } from "./loadMatches";
import { refreshMarketOdds } from "./refreshMarketOdds";
import { pairOf } from "./datenstand";
import { fillFromFootballData } from "./footballDataXg";
import { fetchFotmobXgGaps, mergeFallbackXg, type XgMatch } from "./fotmobXg";
import { describeXgGaps, xgCoverageGaps, xgDuplicatePairings, xgPairOf } from "./xgCoverage";
import {
  fillFromNachtrag,
  missingXgMatches,
  nachtragAnleitung,
  readXgNachtrag,
  type FixtureRow,
  type MissingXg,
  type XgNachtragEntry,
} from "./xgNachtrag";

const DATA_DIR = join(process.cwd(), "data");
const XG_PATH = join(DATA_DIR, "xg_bundesliga.json");
// Ohne Grenze wartet fetch bis zu fuenf Minuten. Der Abruf laeuft auch direkt vor der
// Recherche (spielkontext.yml), und deren Fenster soll an keiner Quelle haengen.
const FETCH_TIMEOUT_MS = 30_000;

function seasonCsvPath(season: string): string {
  return join(DATA_DIR, `D1_${seasonToFilenameSuffix(season)}.csv`);
}

interface OpenLigaMatchResult {
  matchDateTime: string;
  team1: { teamName: string };
  team2: { teamName: string };
  matchIsFinished: boolean;
  matchResults: { resultTypeID: number; pointsTeam1: number; pointsTeam2: number }[];
}

function formatDateForCsv(iso: string): string {
  const d = new Date(iso);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()}`;
}

async function refreshCsvResults(season: string): Promise<void> {
  const res = await fetch(`https://api.openligadb.de/getmatchdata/bl1/${season}`, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`OpenLigaDB-Abruf fehlgeschlagen: ${res.status}`);
  const matches: OpenLigaMatchResult[] = await res.json();

  const rows = matches
    .filter((m) => m.matchIsFinished)
    .map((m) => {
      const finalResult = m.matchResults.find((r) => r.resultTypeID === 2);
      const homeTeam = OPENLIGADB_TO_OUR_NAME[m.team1.teamName] ?? m.team1.teamName;
      const awayTeam = OPENLIGADB_TO_OUR_NAME[m.team2.teamName] ?? m.team2.teamName;
      return {
        Div: "D1",
        Date: formatDateForCsv(m.matchDateTime),
        HomeTeam: homeTeam,
        AwayTeam: awayTeam,
        FTHG: finalResult?.pointsTeam1 ?? "",
        FTAG: finalResult?.pointsTeam2 ?? "",
        FTR:
          finalResult == null
            ? ""
            : finalResult.pointsTeam1 > finalResult.pointsTeam2
              ? "H"
              : finalResult.pointsTeam1 === finalResult.pointsTeam2
                ? "D"
                : "A",
      };
    })
    .filter((r) => r.FTHG !== "" && r.FTAG !== "");

  writeCsvMerged(seasonCsvPath(season), rows);
}

const MINIMAL_HEADER = ["Div", "Date", "HomeTeam", "AwayTeam", "FTHG", "FTAG", "FTR"];

export interface ResultRow {
  Div: string;
  Date: string;
  HomeTeam: string;
  AwayTeam: string;
  FTHG: number | string;
  FTAG: number | string;
  FTR: string;
}

function csvEscape(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function matchKey(date: string, homeTeam: string, awayTeam: string): string {
  return `${date}|${homeTeam}|${awayTeam}`;
}

// Bis hierher wurde die Saisondatei komplett mit sieben Spalten ueberschrieben. Damit hat
// jeder Klick auf "Ergebnisse aktualisieren" saemtliche Quotenspalten der LAUFENDEN Saison
// geloescht -- also genau die Daten, aus denen die markt-implizierten Torerwartungen kommen,
// und genau fuer die Saison, um die es geht. Deshalb jetzt ein Merge: bestehende Zeilen
// behalten alle ihre Spalten, aktualisiert werden nur FTHG/FTAG/FTR.
export function writeCsvMerged(filePath: string, rows: ResultRow[]): void {
  if (!existsSync(filePath)) {
    writeFileSync(filePath, `${MINIMAL_HEADER.join(",")}\n${rows.map(minimalLine).join("\n")}\n`);
    return;
  }

  const existing: Record<string, string>[] = parse(readFileSync(filePath, "utf-8"), {
    columns: true,
    skip_empty_lines: true,
    bom: true,
  });

  // csv-parse liefert die Spaltennamen in Dateireihenfolge; ueber die erste Zeile bleibt die
  // Originalreihenfolge (und damit die Datei-Struktur) erhalten.
  const header = existing.length > 0 ? Object.keys(existing[0]) : [...MINIMAL_HEADER];
  for (const column of MINIMAL_HEADER) {
    if (!header.includes(column)) header.push(column);
  }

  const byKey = new Map(rows.map((r) => [matchKey(r.Date, r.HomeTeam, r.AwayTeam), r]));
  const seen = new Set<string>();

  const merged = existing.map((row) => {
    const key = matchKey(row.Date, row.HomeTeam, row.AwayTeam);
    const update = byKey.get(key);
    if (!update) return row;
    seen.add(key);
    return { ...row, FTHG: String(update.FTHG), FTAG: String(update.FTAG), FTR: update.FTR };
  });

  // Spiele, die noch gar nicht in der Datei stehen (z.B. neu angesetzte Partien), anhaengen.
  for (const [key, row] of byKey) {
    if (seen.has(key)) continue;
    const fresh: Record<string, string> = Object.fromEntries(header.map((c) => [c, ""]));
    fresh.Div = row.Div;
    fresh.Date = row.Date;
    fresh.HomeTeam = row.HomeTeam;
    fresh.AwayTeam = row.AwayTeam;
    fresh.FTHG = String(row.FTHG);
    fresh.FTAG = String(row.FTAG);
    fresh.FTR = row.FTR;
    merged.push(fresh);
  }

  const body = merged
    .map((row) => header.map((column) => csvEscape(row[column] ?? "")).join(","))
    .join("\n");

  writeFileSync(filePath, `${header.join(",")}\n${body}\n`);
}

function minimalLine(r: ResultRow): string {
  return [r.Div, r.Date, r.HomeTeam, r.AwayTeam, r.FTHG, r.FTAG, r.FTR].join(",");
}

function readSeasonRows(filePath: string): Record<string, string>[] {
  if (!existsSync(filePath)) return [];
  return parse(readFileSync(filePath, "utf-8"), { columns: true, skip_empty_lines: true, bom: true });
}

// Nimmt Partien wieder aus der Saisondatei (Schluessel wie pairOf). Alle uebrigen Zeilen und
// alle Spalten bleiben, wie sie sind. Verloren geht dabei nichts: Ergebnis und Quoten kommen
// beim naechsten Lauf aus denselben Quellen wieder, dann mit xG.
export function withholdResults(filePath: string, pairs: ReadonlySet<string>): number {
  const rows = pairs.size === 0 ? [] : readSeasonRows(filePath);
  const kept = rows.filter((r) => !pairs.has(pairOf({ homeTeam: r.HomeTeam, awayTeam: r.AwayTeam })));
  if (kept.length === rows.length) return 0;
  const header = Object.keys(rows[0]);
  const body = kept.map((row) => `${header.map((c) => csvEscape(row[c] ?? "")).join(",")}\n`).join("");
  writeFileSync(filePath, `${header.join(",")}\n${body}`);
  return rows.length - kept.length;
}

// "understat": der Abruf hat die Saison geliefert. "bestand": Understat war nicht zu
// erreichen; der bisherige Feed blieb stehen, und nur echte Luecken wurden aufgefuellt.
export type XgSource = "understat" | "bestand";

// Partien, deren xG nach dem Abruf noch fehlte und aufgefuellt wurde, nach Herkunft.
export interface XgFilled {
  nachtrag: number;
  footballData: number;
  fotmob: number;
}

// Die Spielliste der Saison von Understat.
//
// Understat beantwortet Wartung und Sperren mit Status 200 und einer HTML-Seite. res.json()
// meldet dann nur "Unexpected token '<'", und niemand sieht, dass die Quelle schlicht weg
// ist. Deshalb erst als Text lesen und den Grund benennen. Dasselbe, wenn nach der Wartung
// zwar JSON kommt, aber keine Spielliste darin steht.
async function fetchUnderstatMatches(season: string): Promise<any[]> {
  const res = await fetch(`https://understat.com/getLeagueData/Bundesliga/${season}`, {
    headers: { "X-Requested-With": "XMLHttpRequest", "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Understat-Abruf fehlgeschlagen: ${res.status}`);
  const body = await res.text();
  let data: any;
  try {
    data = JSON.parse(body);
  } catch {
    throw new Error(
      /come back soon|maintenance/i.test(body)
        ? "Understat ist im Wartungsmodus (HTML statt JSON)"
        : `Understat liefert kein JSON (Content-Type ${res.headers.get("content-type") ?? "unbekannt"})`
    );
  }
  if (!Array.isArray(data?.dates)) throw new Error("Understat liefert JSON ohne Spielliste");
  return data.dates;
}

function readXgFile(): XgMatch[] {
  return existsSync(XG_PATH) ? JSON.parse(readFileSync(XG_PATH, "utf-8")) : [];
}

async function refreshXgResults(season: string): Promise<{ source: XgSource; understatError?: string }> {
  let dates: any[];
  try {
    dates = await fetchUnderstatMatches(season);
  } catch (err) {
    // Nichts holen, nichts schreiben: der bisherige Feed bleibt stehen, und ensureXgCoverage
    // fuellt danach genau die Partien auf, die wirklich fehlen. Bis zum 09.12.2026 ging von
    // hier aus bei jedem Ausfall ein FotMob-Abruf der ganzen Liga raus, auch wenn nichts
    // fehlte. Seit FotMob dafuer eine Signatur verlangt, scheiterte damit jeder Lauf --
    // selbst einer, in dem es gar keine Luecke gab.
    return { source: "bestand", understatError: err instanceof Error ? err.message : String(err) };
  }

  const newMatches = dates
    .filter((m) => m.isResult)
    .flatMap((m): XgMatch[] => {
      // Beendet, aber ohne xG: fehlt also noch, und die Quellen unten sind dran. Bis zum
      // 27.12.2026 waere daraus eine 0 geworden.
      const xg = xgPairOf(m.xG?.h, m.xG?.a);
      if (xg === null) return [];
      return [
        {
          season,
          date: m.datetime,
          homeTeam: m.h.title,
          awayTeam: m.a.title,
          homeGoals: Number(m.goals.h),
          awayGoals: Number(m.goals.a),
          homeXG: xg[0],
          awayXG: xg[1],
        },
      ];
    });

  // Understat geht vor: seine Werte ersetzen die bisherigen, auch die Lueckenfueller aus
  // frueheren Laeufen. Was es nicht fuehrt, bleibt stehen. Bis zum 27.12.2026 flog zuerst die
  // ganze Saison heraus; kommt Understat aus der Wartung nur mit einem Teil der Spiele zurueck,
  // waeren damit Werte verloren gegangen, die wir laengst hatten.
  const fresh = new Set(newMatches.map(pairOf));
  const kept = readXgFile().filter((m) => m.season !== season || !fresh.has(pairOf(m)));
  const merged = [...kept, ...newMatches].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );

  writeFileSync(XG_PATH, JSON.stringify(merged));

  return { source: "understat" };
}

export interface RefreshSummary {
  season: string;
  // Ergebnisse der Saison, die nach dem Lauf in der CSV stehen. Zurueckgehaltene zaehlen nicht.
  resultsCount: number;
  xgCount: number;
  // "bestand", wenn Understat nicht antwortete; understatError nennt dann den Grund.
  xgSource: XgSource;
  understatError?: string;
  // Partien, die nach dem Abruf noch fehlten und aufgefuellt wurden: von Hand aus
  // data/xg_nachtrag.json, aus football-data oder aus FotMob. Fehlen kann eine Partie, weil
  // Understat nach Abpfiff hinterherhaengt oder gar nicht antwortet. Alles 0 im Normalfall.
  xgFilled: XgFilled;
  // Gespielte Partien, die noch auf ihr xG warten und deshalb NICHT uebernommen wurden. Kein
  // Fehler: am Spielabend ist das normal, solange Understat fehlt. Ab wann es draengt, sagt
  // npm run datenstand-check.
  held: MissingXg[];
  // Spiele der laufenden Saison, die nach dem Abruf eine Buchmacher-Schlussquote tragen.
  // null = football-data fuehrt die Saison noch nicht oder war nicht erreichbar.
  oddsCount: number | null;
  // true = football-data hat nicht geantwortet; oddsCount ist dann null, ohne dass die
  // Saison fehlen muss.
  oddsUnreachable: boolean;
  // Gesetzt, wenn football-data nichts Verwertbares geliefert hat: der Grund, fuer die Ausgabe.
  footballDataError?: string;
}

// Die beiden Dateien werden unten einzeln gemerkt und nicht ueber eine Liste von Pfaden. Ueber
// eine Liste erkennt der Bau der App nicht mehr, was gelesen wird, und packt vorsichtshalber das
// ganze Projekt in die Route /api/refresh.
function contentOf(path: string): Buffer | null {
  return existsSync(path) ? readFileSync(path) : null;
}

function restore(path: string, content: Buffer | null): void {
  if (content === null) rmSync(path, { force: true });
  else writeFileSync(path, content);
}

// Holt Ergebnisse, xG und Schlussquoten der Saison.
//
// Hinterlaesst nie einen halben Stand: bricht der Lauf ab, stehen CSV und xG wieder so da wie
// vorher. Bis zum 27.12.2026 blieben sie halb geschrieben liegen, und jeder Aufrufer musste
// selbst daran denken, das nicht zu committen.
export async function refreshSeasonData(season: string): Promise<RefreshSummary> {
  const csvPath = seasonCsvPath(season);
  const csvBefore = contentOf(csvPath);
  const xgBefore = contentOf(XG_PATH);
  try {
    return await refreshFiles(season);
  } catch (err) {
    restore(csvPath, csvBefore);
    restore(XG_PATH, xgBefore);
    clearMatchCache();
    throw err;
  }
}

async function refreshFiles(season: string): Promise<RefreshSummary> {
  // Was schon vor diesem Lauf in der CSV stand, bleibt drin.
  const known = new Set(resultsOf(season).map(pairOf));

  // allSettled statt all: scheitert einer der beiden, schriebe der andere sonst noch, waehrend
  // refreshSeasonData die Dateien schon zuruecksetzt.
  const [csv, understat] = await Promise.allSettled([refreshCsvResults(season), refreshXgResults(season)]);
  if (csv.status === "rejected") throw csv.reason;
  if (understat.status === "rejected") throw understat.reason;
  const { source: xgSource, understatError } = understat.value;

  // Bewusst NACH den Ergebnissen und bewusst nicht-fatal: ohne football-data laeuft alles
  // weiter, es fehlt nur der Vergleich mit dem Buchmacher -- und, solange Understat weg ist,
  // das xG der juengsten Partien. Bewusst VOR der xG-Pruefung: dieselbe Datei traegt HxG und
  // AxG (footballDataXg.ts). Bis zum 27.12.2026 stand der Abruf dahinter, und ein Lauf mit
  // fehlendem xG brach ab, bevor er die Quelle erreichte, die es hatte.
  let oddsUnreachable = false;
  let footballDataError: string | undefined;
  try {
    const market = await refreshMarketOdds(season);
    oddsUnreachable = !market.reachable;
    if (!market.reachable) footballDataError = `nicht erreichbar (${market.error ?? "ohne Angabe"})`;
    else if (!market.published) footballDataError = "fuehrt die Saison noch nicht";
  } catch (err) {
    footballDataError = `Datei nicht lesbar (${err instanceof Error ? err.message : String(err)})`;
  }

  const { xgFilled, held } = await ensureXgCoverage(season, known, understatError, footballDataError);

  // Erst jetzt gezaehlt: zurueckgehaltene Partien sind samt ihrer Quote wieder draussen.
  const rows = readSeasonRows(seasonCsvPath(season));
  const withOdds = (column: string) => rows.filter((r) => (r[column] ?? "") !== "").length;
  const oddsCount = footballDataError ? null : Math.max(withOdds("PSCH"), withOdds("AvgCH"));

  return {
    season,
    resultsCount: resultsOf(season).length,
    xgCount: readXgFile().filter((m) => m.season === season).length,
    xgSource,
    understatError,
    xgFilled,
    held,
    oddsCount,
    oddsUnreachable,
    footballDataError,
  };
}

// Die Ergebnisse der Saison, wie sie gerade auf der Platte stehen. Direkt aus der Saisondatei
// und nicht ueber loadAllMatches: das haelt einen Zwischenspeicher, und im Next-Server laege
// dort noch der Stand von vor dem Abruf.
function resultsOf(season: string): Match[] {
  const path = seasonCsvPath(season);
  return existsSync(path) ? parseCsvFile(path, season) : [];
}

function readFixtures(): FixtureRow[] {
  const path = join(DATA_DIR, "fixtures.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : [];
}

const NOTHING_CHANGED = "data/ steht wieder auf dem Stand vor dem Lauf, uebernommen wurde nichts.";

// Nach dem Abruf: fuehrt der xG-Feed jedes Spiel, das in der Ergebnis-CSV steht?
// (VERBESSERUNGEN.md, Punkt 2; die Begruendung steht in xgCoverage.ts.)
//
// Fehlt etwas -- weil Understat nach Abpfiff hinterherhaengt oder gar nicht antwortet --,
// wird genau das aufgefuellt, in dieser Reihenfolge:
//   1. aus data/xg_nachtrag.json, von Hand eingetragen (src/data/xgNachtrag.ts). Zuerst,
//      weil es jemand ausdruecklich so eingetragen hat;
//   2. aus football-data, Spalten HxG und AxG der eben abgerufenen Saisondatei
//      (src/data/footballDataXg.ts). Kommt ein bis zwei Tage nach dem Spiel;
//   3. aus FotMob, und nur, wenn danach noch etwas fehlt. Scheitert der Abruf, ist das fuer
//      sich kein Abbruch.
// Fuer alle gilt: bestehende Eintraege bleiben, die neuen tragen source, und sobald Understat
// die Partie fuehrt, gilt dessen Wert.
//
// Bleibt danach etwas offen, kommt es darauf an, ob die Partie neu ist:
//   - NEU: sie bleibt draussen, bis ihr xG da ist, je Partie und nicht je Lauf. CSV und Feed
//     passen damit immer zusammen, und eine einzelne spaete Partie haelt die uebrigen nicht
//     auf. Bis zum 27.12.2026 brach der Lauf hier ab: vom 12. bis zum 26.12. war jeder rot,
//     und kein Ergebnis kam ins Repo.
//   - SCHON IM BESTAND: Abbruch. Ein Ergebnis ohne xG duerfte dort gar nicht stehen; jemand
//     hat einen halben Stand von Hand committet. Es stillschweigend wieder zu loeschen waere
//     die falsche Reparatur.
async function ensureXgCoverage(
  season: string,
  known: ReadonlySet<string>,
  understatError: string | undefined,
  footballDataError: string | undefined
): Promise<{ xgFilled: XgFilled; held: MissingXg[] }> {
  const missingNow = () => missingXgMatches(season, resultsOf(season), readXgFile());
  const addToFeed = (rows: XgMatch[]) =>
    writeFileSync(XG_PATH, JSON.stringify(mergeFallbackXg(readXgFile(), rows)));

  const xgFilled: XgFilled = { nachtrag: 0, footballData: 0, fotmob: 0 };
  let missing = missingNow();
  // Spielplan und Nachtragsdatei erst lesen, wenn etwas fehlt: ein Tippfehler in der Datei
  // soll keinen Lauf aufhalten, der sie gar nicht braucht. Sichtbar wird er trotzdem, denn
  // selfCheck prueft die Datei bei jedem npm test.
  let fixtures: FixtureRow[] = [];
  let nachtrag: XgNachtragEntry[] = [];

  if (missing.length > 0) {
    fixtures = readFixtures();
    nachtrag = readXgNachtrag(DATA_DIR);
    const { filled } = fillFromNachtrag(season, nachtrag, missing, fixtures);
    if (filled.length > 0) {
      addToFeed(filled);
      xgFilled.nachtrag = filled.length;
      missing = missingNow();
    }
  }

  if (missing.length > 0) {
    const rows = readSeasonRows(seasonCsvPath(season));
    const { filled } = fillFromFootballData(season, rows, missing, fixtures);
    if (filled.length > 0) {
      addToFeed(filled);
      xgFilled.footballData = filled.length;
      missing = missingNow();
    }
  }

  let fotmobError: string | undefined;
  if (missing.length > 0) {
    try {
      const fill = await fetchFotmobXgGaps(
        season,
        readXgFile().filter((m) => m.season === season)
      );
      addToFeed(fill);
      xgFilled.fotmob = fill.length;
      missing = missingNow();
    } catch (err) {
      fotmobError = err instanceof Error ? err.message : String(err);
    }
  }

  const lost = missing.filter((m) => known.has(pairOf(m)));
  if (lost.length > 0) {
    throw new Error(
      [
        `Im Bestand stehen ${lost.length} Ergebnis(se) der Saison ${season} ohne xG:`,
        ...lost.map((m) => `  ${m.homeTeam} - ${m.awayTeam} ${m.homeGoals}:${m.awayGoals}`),
        `Understat: ${understatError ?? "erreichbar, fuehrt diese Partien aber nicht"}.`,
        `football-data: ${footballDataError ?? "erreichbar, fuehrt fuer diese Partien aber kein xG"}.`,
        `FotMob: ${fotmobError ?? "erreichbar, lieferte diese Partien aber nicht"}.`,
        `Ohne xG zoege die Formkurve fuer diese Teams Spiele der Vorsaison ins Fenster ` +
          `(VERBESSERUNGEN.md, Punkt 2).`,
        "",
        ...nachtragAnleitung(season, lost, nachtrag, fixtures),
        NOTHING_CHANGED,
      ].join("\n")
    );
  }

  const held = missing;
  withholdResults(seasonCsvPath(season), new Set(held.map(pairOf)));

  // Die Zaehlung je Team bleibt als zweites Netz stehen. Sie schlaegt auch an, wenn eine
  // Paarung zwar im Feed steht, die CSV sie aber doppelt fuehrt.
  const gaps = xgCoverageGaps(season, resultsOf(season), readXgFile());
  if (gaps.length > 0) {
    throw new Error(
      `xG-Feed fuehrt nicht alle Spiele der Ergebnis-CSV (${describeXgGaps(gaps)}). ` +
        `Die Formkurve zoege dafuer Spiele der Vorsaison ins Fenster ` +
        `(VERBESSERUNGEN.md, Punkt 2). ${NOTHING_CHANGED}`
    );
  }
  const duplicates = xgDuplicatePairings(season, readXgFile());
  if (duplicates.length > 0) {
    throw new Error(
      `xG-Feed fuehrt Paarungen doppelt (${duplicates.join("; ")}), vermutlich ein ` +
        `Lueckenfueller mit abweichender Anstosszeit. Sie zaehlten im Formfenster doppelt. ${NOTHING_CHANGED}`
    );
  }
  return { xgFilled, held };
}
