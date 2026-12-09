import { parse } from "csv-parse/sync";
import { readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import { OPENLIGADB_TO_OUR_NAME } from "./openligaTeamNames";
import { clearMatchCache, loadAllMatches, seasonToFilenameSuffix } from "./loadMatches";
import { refreshMarketOdds } from "./refreshMarketOdds";
import { fetchFotmobXgGaps, mergeFallbackXg, type XgMatch } from "./fotmobXg";
import { describeXgGaps, xgCoverageGaps, xgDuplicatePairings } from "./xgCoverage";
import {
  XG_NACHTRAG_FILE,
  fillFromNachtrag,
  missingXgMatches,
  nachtragTemplate,
  readXgNachtrag,
  unknownNachtragPairings,
  type FixtureRow,
  type MissingXg,
  type XgNachtragEntry,
} from "./xgNachtrag";

const DATA_DIR = join(process.cwd(), "data");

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

async function refreshCsvResults(season: string): Promise<number> {
  const res = await fetch(`https://api.openligadb.de/getmatchdata/bl1/${season}`);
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

  const filePath = join(DATA_DIR, `D1_${seasonToFilenameSuffix(season)}.csv`);
  writeCsvMerged(filePath, rows);
  return rows.length;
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

// "understat": der Abruf hat die Saison geliefert. "bestand": Understat war nicht zu
// erreichen; der bisherige Feed blieb stehen, und nur echte Luecken wurden aufgefuellt.
export type XgSource = "understat" | "bestand";

// Partien, deren xG nach dem Abruf noch fehlte und aufgefuellt wurde, nach Herkunft.
export interface XgFilled {
  nachtrag: number;
  fotmob: number;
}

// Understat beantwortet Wartung und Sperren mit Status 200 und einer HTML-Seite. res.json()
// meldet dann nur "Unexpected token '<'", und niemand sieht, dass die Quelle schlicht weg
// ist. Deshalb erst als Text lesen und den Grund benennen.
async function fetchUnderstatLeague(season: string): Promise<any> {
  const res = await fetch(`https://understat.com/getLeagueData/Bundesliga/${season}`, {
    headers: { "X-Requested-With": "XMLHttpRequest", "User-Agent": "Mozilla/5.0" },
  });
  if (!res.ok) throw new Error(`Understat-Abruf fehlgeschlagen: ${res.status}`);
  const body = await res.text();
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(
      /come back soon|maintenance/i.test(body)
        ? "Understat ist im Wartungsmodus (HTML statt JSON)"
        : `Understat liefert kein JSON (Content-Type ${res.headers.get("content-type") ?? "unbekannt"})`
    );
  }
}

function readXgFile(xgPath: string): XgMatch[] {
  return existsSync(xgPath) ? JSON.parse(readFileSync(xgPath, "utf-8")) : [];
}

async function refreshXgResults(season: string): Promise<{ source: XgSource; understatError?: string }> {
  const xgPath = join(DATA_DIR, "xg_bundesliga.json");

  let data: any;
  try {
    data = await fetchUnderstatLeague(season);
  } catch (err) {
    // Nichts holen, nichts schreiben: der bisherige Feed bleibt stehen, und ensureXgCoverage
    // fuellt danach genau die Partien auf, die wirklich fehlen. Bis zum 09.12.2026 ging von
    // hier aus bei jedem Ausfall ein FotMob-Abruf der ganzen Liga raus, auch wenn nichts
    // fehlte. Seit FotMob dafuer eine Signatur verlangt, scheiterte damit jeder Lauf --
    // selbst einer, in dem es gar keine Luecke gab.
    return { source: "bestand", understatError: err instanceof Error ? err.message : String(err) };
  }

  const newMatches: XgMatch[] = (data.dates as any[])
    .filter((m) => m.isResult)
    .map((m) => ({
      season,
      date: m.datetime,
      homeTeam: m.h.title,
      awayTeam: m.a.title,
      homeGoals: Number(m.goals.h),
      awayGoals: Number(m.goals.a),
      homeXG: Number(m.xG.h),
      awayXG: Number(m.xG.a),
    }));

  // Ersetzt die ganze Saison -- und raeumt damit auch FotMob-Lueckenfueller aus einem
  // frueheren Lauf wieder ab, sobald Understat zurueck ist.
  const existing = readXgFile(xgPath);
  const withoutThisSeason = existing.filter((m) => m.season !== season);
  const merged = [...withoutThisSeason, ...newMatches].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );

  writeFileSync(xgPath, JSON.stringify(merged));

  return { source: "understat" };
}

export interface RefreshSummary {
  season: string;
  resultsCount: number;
  xgCount: number;
  // "bestand", wenn Understat nicht antwortete; understatError nennt dann den Grund.
  xgSource: XgSource;
  understatError?: string;
  // Partien, die nach dem Abruf noch fehlten und aufgefuellt wurden: von Hand aus
  // data/xg_nachtrag.json oder aus FotMob. Fehlen kann eine Partie, weil Understat nach
  // Abpfiff hinterherhaengt oder gar nicht antwortet. 0 und 0 im Normalfall.
  xgFilled: XgFilled;
  // Spiele der laufenden Saison, die nach dem Abruf eine Buchmacher-Schlussquote tragen.
  // null = football-data fuehrt die Saison noch nicht oder war nicht erreichbar.
  oddsCount: number | null;
  // true = football-data hat nicht geantwortet; oddsCount ist dann null, ohne dass die
  // Saison fehlen muss.
  oddsUnreachable: boolean;
}

export async function refreshSeasonData(season: string): Promise<RefreshSummary> {
  const [resultsCount, xg] = await Promise.all([refreshCsvResults(season), refreshXgResults(season)]);
  const { source: xgSource, understatError } = xg;
  const { xgCount, xgFilled } = await ensureXgCoverage(season, understatError);

  // Bewusst NACH den Ergebnissen und bewusst nicht-fatal: die Quoten sind Massstab, nicht
  // Betriebsgrundlage. Faellt football-data aus, laeuft die App vollstaendig weiter, nur der
  // Vergleich mit dem Buchmacher fehlt fuer die betroffenen Spieltage.
  let oddsCount: number | null = null;
  let oddsUnreachable = false;
  try {
    const market = await refreshMarketOdds(season);
    oddsUnreachable = !market.reachable;
    if (market.published) {
      oddsCount = Math.max(market.withPinnacleClose, market.withAverageClose);
    }
  } catch {
    oddsCount = null;
  }

  return { season, resultsCount, xgCount, xgSource, understatError, xgFilled, oddsCount, oddsUnreachable };
}

function readFixtures(): FixtureRow[] {
  const path = join(DATA_DIR, "fixtures.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : [];
}

const HALF_STATE =
  "data/ steht damit in einem halben Stand: nicht committen, den Lauf spaeter wiederholen.";

// Nach dem Abruf: fuehrt der xG-Feed jedes Spiel, das in der Ergebnis-CSV steht?
// (VERBESSERUNGEN.md, Punkt 2; die Begruendung steht in xgCoverage.ts.)
//
// Fehlt etwas -- weil Understat nach Abpfiff hinterherhaengt oder gar nicht antwortet --,
// wird genau das aufgefuellt, in dieser Reihenfolge:
//   1. aus data/xg_nachtrag.json, von Hand eingetragen (src/data/xgNachtrag.ts). Zuerst,
//      weil es kein Netz braucht und weil es jemand ausdruecklich so eingetragen hat;
//   2. aus FotMob, und nur, wenn danach noch etwas fehlt. Scheitert der Abruf, ist das fuer
//      sich kein Abbruch; abgebrochen wird erst, wenn eine Luecke bleibt.
// Fuer beide gilt: bestehende Eintraege bleiben, die neuen tragen source, und der naechste
// vollstaendige Understat-Abruf ersetzt sie.
//
// Bleibt eine Luecke oder entsteht eine doppelte Paarung, bricht der Lauf ab. Im Workflow
// heisst das: nichts wird committet, und der naechste Lauf versucht es erneut. Die Meldung
// nennt die fehlenden Partien samt einer Vorlage fuer die Nachtragsdatei. Lokal stehen CSV
// und xG dann in einem halben Stand auf der Platte -- die Meldung sagt auch das.
async function ensureXgCoverage(
  season: string,
  understatError: string | undefined
): Promise<{ xgCount: number; xgFilled: XgFilled }> {
  const xgPath = join(DATA_DIR, "xg_bundesliga.json");
  const results = () => {
    // Die CSV wurde gerade neu geschrieben; ein im Prozess zwischengespeicherter Stand
    // (Next-Server) waere der alte.
    clearMatchCache();
    return loadAllMatches();
  };
  const missingNow = () => missingXgMatches(season, results(), readXgFile(xgPath));
  const addToFeed = (rows: XgMatch[]) =>
    writeFileSync(xgPath, JSON.stringify(mergeFallbackXg(readXgFile(xgPath), rows)));

  const xgFilled: XgFilled = { nachtrag: 0, fotmob: 0 };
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

  let fotmobError: string | undefined;
  if (missing.length > 0) {
    try {
      const existing = readXgFile(xgPath);
      const fill = await fetchFotmobXgGaps(
        season,
        existing.filter((m) => m.season === season)
      );
      addToFeed(fill);
      xgFilled.fotmob = fill.length;
      missing = missingNow();
    } catch (err) {
      fotmobError = err instanceof Error ? err.message : String(err);
    }
  }

  if (missing.length > 0) {
    throw new Error(describeOpenXg(season, missing, nachtrag, fixtures, understatError, fotmobError));
  }

  // Die Zaehlung je Team bleibt als zweites Netz stehen. Sie schlaegt auch an, wenn eine
  // Paarung zwar im Feed steht, die CSV sie aber doppelt fuehrt.
  const gaps = xgCoverageGaps(season, results(), readXgFile(xgPath));
  if (gaps.length > 0) {
    throw new Error(
      `xG-Feed fuehrt nicht alle Spiele der Ergebnis-CSV (${describeXgGaps(gaps)}). ` +
        `Die Formkurve zoege dafuer Spiele der Vorsaison ins Fenster ` +
        `(VERBESSERUNGEN.md, Punkt 2). ${HALF_STATE}`
    );
  }
  const duplicates = xgDuplicatePairings(season, readXgFile(xgPath));
  if (duplicates.length > 0) {
    throw new Error(
      `xG-Feed fuehrt Paarungen doppelt (${duplicates.join("; ")}), vermutlich ein ` +
        `Lueckenfueller mit abweichender Anstosszeit. Sie zaehlten im Formfenster doppelt. ${HALF_STATE}`
    );
  }
  const xgCount = readXgFile(xgPath).filter((m) => m.season === season).length;
  return { xgCount, xgFilled };
}

// Die Meldung, wenn nach allen Quellen noch Partien ohne xG dastehen. Sie steht im Bericht
// des Ergebnislaufs und muss dort ohne Code lesbar sein: was fehlt, warum, und was genau in
// die Nachtragsdatei gehoert.
function describeOpenXg(
  season: string,
  missing: readonly MissingXg[],
  nachtrag: readonly XgNachtragEntry[],
  fixtures: readonly FixtureRow[],
  understatError: string | undefined,
  fotmobError: string | undefined
): string {
  const file = `data/${XG_NACHTRAG_FILE}`;
  const listed = new Set(
    nachtrag.filter((e) => e.season === season).map((e) => `${e.homeTeam}|${e.awayTeam}`)
  );
  const toFill = missing.filter((m) => listed.has(`${m.homeTeam}|${m.awayTeam}`));
  const toAdd = missing.filter((m) => !listed.has(`${m.homeTeam}|${m.awayTeam}`));
  const unknown = unknownNachtragPairings(season, nachtrag, fixtures);
  const pair = (m: { homeTeam: string; awayTeam: string }) => `${m.homeTeam} - ${m.awayTeam}`;

  const lines = [
    `xG fehlt fuer ${missing.length} Partie(n) der Saison ${season}, deren Ergebnis schon feststeht:`,
    ...missing.map((m) => `  ${pair(m)} ${m.homeGoals}:${m.awayGoals}`),
    `Understat: ${understatError ?? "erreichbar, fuehrt diese Partien aber noch nicht"}.`,
    `FotMob: ${fotmobError ?? "erreichbar, lieferte diese Partien aber nicht"}.`,
    `Ohne xG zoege die Formkurve fuer diese Teams Spiele der Vorsaison ins Fenster ` +
      `(VERBESSERUNGEN.md, Punkt 2), deshalb wird nichts committet.`,
    "",
    `Nachtragen: je Partie die beiden xG-Werte von der Spielseite ablesen (fotmob.com, ` +
      `"Erwartete Tore (xG)", englisch "Expected goals (xG)") und in ${file} eintragen. ` +
      `Ablauf: SAISONBETRIEB.md, "xG von Hand nachtragen".`,
  ];
  if (toFill.length > 0) {
    lines.push(`Schon in ${file}, aber noch ohne Zahlen: ${toFill.map(pair).join("; ")}.`);
  }
  if (toAdd.length > 0) {
    lines.push(
      `Noch nicht in ${file}. Diese Zeilen in die Liste "eintraege" einfuegen (Komma zwischen ` +
        `zwei Eintraegen) und null durch die Zahlen ersetzen, mit Dezimalpunkt:`,
      "",
      nachtragTemplate(season, toAdd, fixtures),
      ""
    );
  }
  if (unknown.length > 0) {
    lines.push(
      `In ${file} ohne passende Partie im Spielplan, vermutlich Heim und Gast vertauscht: ` +
        `${unknown.map(pair).join("; ")}.`
    );
  }
  lines.push(HALF_STATE);
  return lines.join("\n");
}
