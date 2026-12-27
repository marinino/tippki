// Von Hand nachgetragenes xG: data/xg_nachtrag.json.
//
// Anlass: ab dem 02.12.2026 lieferte keine automatische Quelle mehr xG. Understat zeigte
// seit Anfang November eine Wartungsseite, und FotMob beantwortet seine Daten-API seit Ende
// November nur noch mit signierter Kopfzeile (401, x-mas-rejected). Diese Signatur wird
// nicht nachgebaut. Ergebnisse ohne xG committet der Ergebnislauf aber absichtlich nicht
// (VERBESSERUNGEN.md, Punkt 2) -- also stand die ganze Datenaktualisierung still, und
// Spieltag 12 kam nie ins Repo.
//
// Die Datei ist der Weg fuer diese Zeit: je Partie zwei Zahlen, abgelesen von einer
// oeffentlichen Spielseite. FotMob zeigt dort Opta-xG, also dieselben Werte wie die
// bisherigen FotMob-Lueckenfueller. Der Ergebnislauf uebernimmt sie in xg_bundesliga.json,
// mit source: "nachtrag" und nur fuer Partien, die dort fehlen. Kommt Understat zurueck,
// ersetzt der naechste Abruf sie durch dessen Werte, und die Nachtraege sind von selbst
// wieder weg. Die Datei darf dann stehen bleiben: sie greift nur bei Luecken.
//
// Seit dem 27.12.2026 ist sie der Notweg, nicht mehr der Normalfall: football-data liefert xG
// automatisch, nur ein bis zwei Tage spaeter (footballDataXg.ts). Gebraucht wird die Datei,
// wenn das fuer die naechste Recherche zu spaet kommt, etwa nach einer Donnerstagspartie vor
// einem Freitagsspieltag. datenstand.ts meldet sich dann von selbst.
//
// Bewusst in unseren Teamnamen (wie in fixtures.json und der Ergebnis-CSV): wer die Datei
// von Hand pflegt, sieht genau diese Namen. Anstosszeit und Tore stehen nicht in der Datei,
// sie kommen aus dem Spielplan und der Ergebnis-CSV -- zwei Felder weniger, in denen sich ein
// Tippfehler verstecken kann.
//
// Pure Funktionen bis auf readXgNachtrag, damit selfCheck sie ohne Netz pruefen kann.

import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { toUnderstatDate, type XgMatch } from "./fotmobXg";
import { parseKickoff } from "./kickoff";
import { OUR_NAME_TO_UNDERSTAT } from "./understatTeamNames";
import { MAX_XG } from "./xgCoverage";

export const XG_NACHTRAG_FILE = "xg_nachtrag.json";

export interface XgNachtragEntry {
  season: string;
  // Nur zur Orientierung beim Ausfuellen. Zugeordnet wird ueber Saison und Paarung, die es
  // in der Bundesliga je Saison genau einmal gibt.
  matchday?: number;
  homeTeam: string;
  awayTeam: string;
  // null = noch nicht eingetragen; die Partie bleibt dann eine Luecke.
  homeXG: number | null;
  awayXG: number | null;
  // Woher die Zahlen stammen, am besten die Adresse der Spielseite. Wird nicht ausgewertet.
  quelle?: string;
}

export interface FixtureRow {
  homeTeam: string;
  awayTeam: string;
  date: string;
  matchday: number;
}

interface ResultRow {
  season: string;
  homeTeam: string;
  awayTeam: string;
  homeGoals: number;
  awayGoals: number;
}

// Eine Partie, deren Ergebnis in der CSV steht, deren xG aber im Feed fehlt.
export interface MissingXg {
  homeTeam: string;
  awayTeam: string;
  homeGoals: number;
  awayGoals: number;
}

const pairKey = (home: string, away: string) => `${home}|${away}`;

// Je Partie statt je Team wie xgCoverageGaps: zum Auffuellen muss feststehen, WELCHES Spiel
// fehlt. Verglichen wird ueber die Paarung, nicht ueber das Datum -- die CSV fuehrt nur den
// Tag, der Feed die Anstosszeit in UTC.
export function missingXgMatches(
  season: string,
  results: readonly ResultRow[],
  xg: readonly Pick<XgMatch, "season" | "homeTeam" | "awayTeam">[]
): MissingXg[] {
  const have = new Set(
    xg.filter((m) => m.season === season).map((m) => pairKey(m.homeTeam, m.awayTeam))
  );
  const missing: MissingXg[] = [];
  for (const r of results) {
    if (r.season !== season) continue;
    const home = OUR_NAME_TO_UNDERSTAT[r.homeTeam];
    const away = OUR_NAME_TO_UNDERSTAT[r.awayTeam];
    // Ohne Zuordnung keine Luecke im Sinne des Formfensters, wie in xgCoverageGaps.
    if (!home || !away) continue;
    if (!have.has(pairKey(home, away))) {
      missing.push({
        homeTeam: r.homeTeam,
        awayTeam: r.awayTeam,
        homeGoals: r.homeGoals,
        awayGoals: r.awayGoals,
      });
    }
  }
  return missing;
}

// Liest den Inhalt der Datei und prueft ihn. Die Meldungen nennen Eintrag und Feld: die
// Datei wird von Hand bearbeitet, meist im GitHub-Editor, und "Unexpected token" hilft dort
// niemandem.
export function parseXgNachtrag(raw: string): XgNachtragEntry[] {
  const file = `data/${XG_NACHTRAG_FILE}`;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `${file} ist kein gueltiges JSON (${err instanceof Error ? err.message : String(err)}). ` +
        `Haeufigste Ursache: ein fehlendes oder ueberzaehliges Komma zwischen zwei Eintraegen.`
    );
  }
  const list = (parsed as { eintraege?: unknown } | null)?.eintraege;
  if (!Array.isArray(list)) {
    throw new Error(`${file}: erwartet ein Objekt mit der Liste "eintraege".`);
  }

  const seen = new Set<string>();
  return list.map((e: any, i: number): XgNachtragEntry => {
    const where = `${file}, Eintrag ${i + 1}`;
    if (e === null || typeof e !== "object" || Array.isArray(e)) {
      throw new Error(`${where}: kein Objekt.`);
    }
    const season = String(e.season ?? "");
    if (!/^\d{4}$/.test(season)) {
      throw new Error(`${where}: "season" fehlt oder ist kein Startjahr wie "2026".`);
    }
    for (const side of ["homeTeam", "awayTeam"] as const) {
      if (typeof e[side] !== "string" || !OUR_NAME_TO_UNDERSTAT[e[side]]) {
        throw new Error(
          `${where}: ${side} ${JSON.stringify(e[side])} ist kein bekannter Teamname. ` +
            `Die Namen muessen so geschrieben sein wie in data/fixtures.json.`
        );
      }
    }
    const label = `${where} (${e.homeTeam} - ${e.awayTeam})`;
    const present = [e.homeXG, e.awayXG].filter((v) => v !== null && v !== undefined).length;
    if (present === 1) {
      throw new Error(`${label}: nur einer der beiden xG-Werte ist eingetragen. Beide Zahlen oder beide null.`);
    }
    for (const side of ["homeXG", "awayXG"] as const) {
      const v = e[side];
      if (v === null || v === undefined) continue;
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > MAX_XG) {
        throw new Error(
          `${label}: ${side} ${JSON.stringify(v)} ist kein xG-Wert. Erwartet eine Zahl ` +
            `zwischen 0 und ${MAX_XG} mit Dezimalpunkt und ohne Anfuehrungszeichen, etwa 1.23.`
        );
      }
    }
    const key = `${season}|${pairKey(e.homeTeam, e.awayTeam)}`;
    if (seen.has(key)) throw new Error(`${label}: dieselbe Partie steht zweimal in der Datei.`);
    seen.add(key);

    return {
      season,
      ...(typeof e.matchday === "number" ? { matchday: e.matchday } : {}),
      homeTeam: e.homeTeam,
      awayTeam: e.awayTeam,
      homeXG: e.homeXG ?? null,
      awayXG: e.awayXG ?? null,
      ...(typeof e.quelle === "string" && e.quelle !== "" ? { quelle: e.quelle } : {}),
    };
  });
}

export function readXgNachtrag(dataDir: string): XgNachtragEntry[] {
  const path = join(dataDir, XG_NACHTRAG_FILE);
  return existsSync(path) ? parseXgNachtrag(readFileSync(path, "utf-8")) : [];
}

// Baut aus zwei xG-Werten einen Eintrag fuer xg_bundesliga.json, im Format von Understat.
// Gemeinsam fuer die Quellen, die nur die zwei Zahlen liefern (von Hand, football-data):
// Anstosszeit und Tore kommen in beiden Faellen aus Spielplan und Ergebnis-CSV.
export function toFeedEntry(
  season: string,
  m: MissingXg,
  homeXG: number,
  awayXG: number,
  fixtures: readonly FixtureRow[],
  source: NonNullable<XgMatch["source"]>
): XgMatch {
  const fixture = fixtures.find((f) => f.homeTeam === m.homeTeam && f.awayTeam === m.awayTeam);
  if (!fixture) {
    throw new Error(
      `${m.homeTeam} - ${m.awayTeam} steht nicht in data/fixtures.json. Ohne Anstosszeit ` +
        `laesst sich ihr xG nicht einsortieren, und die Formkurve zaehlt chronologisch.`
    );
  }
  return {
    season,
    // Wie bei FotMob: Anstosszeit in UTC, im Format von Understat.
    date: toUnderstatDate(parseKickoff(fixture.date).toISOString()),
    homeTeam: OUR_NAME_TO_UNDERSTAT[m.homeTeam],
    awayTeam: OUR_NAME_TO_UNDERSTAT[m.awayTeam],
    // Die Tore aus der Ergebnis-CSV, nicht aus der Quelle: dort steht das amtliche Ergebnis.
    homeGoals: m.homeGoals,
    awayGoals: m.awayGoals,
    homeXG,
    awayXG,
    source,
  };
}

// Macht aus den eingetragenen Werten Feed-Eintraege, und zwar nur fuer Partien, die fehlen.
// Eine Partie ohne Eintrag oder mit null bleibt offen.
export function fillFromNachtrag(
  season: string,
  entries: readonly XgNachtragEntry[],
  missing: readonly MissingXg[],
  fixtures: readonly FixtureRow[]
): { filled: XgMatch[]; open: MissingXg[] } {
  const byPair = new Map(
    entries.filter((e) => e.season === season).map((e) => [pairKey(e.homeTeam, e.awayTeam), e])
  );
  const filled: XgMatch[] = [];
  const open: MissingXg[] = [];

  for (const m of missing) {
    const entry = byPair.get(pairKey(m.homeTeam, m.awayTeam));
    if (!entry || entry.homeXG === null || entry.awayXG === null) {
      open.push(m);
      continue;
    }
    filled.push(toFeedEntry(season, m, entry.homeXG, entry.awayXG, fixtures, "nachtrag"));
  }
  return { filled, open };
}

// Eintraege der Saison, deren Paarung es laut Spielplan nicht gibt -- meist Heim und Gast
// vertauscht. Sie greifen nie; die richtige Partie bliebe offen.
export function unknownNachtragPairings(
  season: string,
  entries: readonly XgNachtragEntry[],
  fixtures: readonly FixtureRow[]
): XgNachtragEntry[] {
  const pairs = new Set(fixtures.map((f) => pairKey(f.homeTeam, f.awayTeam)));
  return entries.filter((e) => e.season === season && !pairs.has(pairKey(e.homeTeam, e.awayTeam)));
}

// Fertige Eintraege fuer offene Partien: nur noch null durch die abgelesenen Zahlen ersetzen.
// Eine Zeile je Partie, damit die Vorlage im Bericht des Laufs lesbar bleibt.
export function nachtragTemplate(
  season: string,
  open: readonly Pick<MissingXg, "homeTeam" | "awayTeam">[],
  fixtures: readonly FixtureRow[]
): string {
  return open
    .map((m) => {
      const matchday = fixtures.find(
        (f) => f.homeTeam === m.homeTeam && f.awayTeam === m.awayTeam
      )?.matchday;
      const entry: XgNachtragEntry = {
        season,
        ...(matchday !== undefined ? { matchday } : {}),
        homeTeam: m.homeTeam,
        awayTeam: m.awayTeam,
        homeXG: null,
        awayXG: null,
        quelle: "",
      };
      return `    ${JSON.stringify(entry)}`;
    })
    .join(",\n");
}

// Was fuer offene Partien von Hand zu tun ist, Zeile fuer Zeile. Steht im Bericht eines roten
// Laufs und muss dort ohne Code lesbar sein. Zwei Stellen brauchen denselben Text: der Alarm
// (datenstandCheck.ts) und der Abbruch in refreshResults.ts.
export function nachtragAnleitung(
  season: string,
  open: readonly Pick<MissingXg, "homeTeam" | "awayTeam">[],
  entries: readonly XgNachtragEntry[],
  fixtures: readonly FixtureRow[]
): string[] {
  const file = `data/${XG_NACHTRAG_FILE}`;
  const pair = (m: { homeTeam: string; awayTeam: string }) => `${m.homeTeam} - ${m.awayTeam}`;
  const listed = new Set(
    entries.filter((e) => e.season === season).map((e) => pairKey(e.homeTeam, e.awayTeam))
  );
  const toFill = open.filter((m) => listed.has(pairKey(m.homeTeam, m.awayTeam)));
  const toAdd = open.filter((m) => !listed.has(pairKey(m.homeTeam, m.awayTeam)));
  const unknown = unknownNachtragPairings(season, entries, fixtures);

  const lines = [
    `Nachtragen: je Partie die beiden xG-Werte von der Spielseite ablesen (fotmob.com, ` +
      `"Erwartete Tore (xG)", englisch "Expected goals (xG)") und in ${file} eintragen. ` +
      `Ablauf: SAISONBETRIEB.md, "xG von Hand nachtragen".`,
  ];
  if (toFill.length > 0) {
    lines.push(`Schon in ${file}, dort nur noch null durch die Zahlen ersetzen: ${toFill.map(pair).join("; ")}.`);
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
  return lines;
}
