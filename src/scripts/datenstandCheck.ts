// Schlaegt Alarm, wenn im Repo ein Ergebnis fehlt, das vor der naechsten Recherche da sein muss.
//
//   npm run datenstand-check
//
// Exit 1, sobald eine gespielte Partie ueberfaellig ist -- der Workflow wird dann rot, und
// GitHub meldet es. Vorher steht sie nur im Bericht: dass xG erst ein, zwei Tage nach dem
// Spiel kommt, ist normal. Regel und Anlass: src/data/datenstand.ts.
//
// Laeuft nach jedem Ergebnislauf und in der Nachbereitung, jeweils NACH dem Commit. Geprueft
// wird damit, was im Repo steht, und nicht, was der Abruf gemeldet hat.

import { readFileSync } from "fs";
import { join } from "path";
import { openResults, pairOf, type OpenResult } from "../data/datenstand";
import { FIXTURE_TIMEZONE, parseKickoff } from "../data/kickoff";
import { deriveSeasonFromDate, loadAllMatches } from "../data/loadMatches";
import {
  missingXgMatches,
  nachtragAnleitung,
  readXgNachtrag,
  type FixtureRow,
  type XgNachtragEntry,
} from "../data/xgNachtrag";

const DATA_DIR = join(process.cwd(), "data");

const ORTSZEIT = new Intl.DateTimeFormat("de-DE", {
  timeZone: FIXTURE_TIMEZONE,
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
const zeit = (d: Date): string => `${ORTSZEIT.format(d)} Uhr`;

const fixtures: FixtureRow[] = JSON.parse(readFileSync(join(DATA_DIR, "fixtures.json"), "utf-8"));
if (fixtures.length === 0) {
  console.log("data/fixtures.json ist leer, es gibt nichts zu pruefen.");
  process.exit(0);
}

// Die Saison aus dem Spielplan, nicht aus dem heutigen Datum: im Juli steht dort noch die
// alte, und an der neuen gemessen fehlten alle 306 Partien.
const firstKickoff = Math.min(...fixtures.map((f) => parseKickoff(f.date).getTime()));
const season = deriveSeasonFromDate(new Date(firstKickoff));

const results = loadAllMatches().filter((m) => m.season === season);
const xg = JSON.parse(readFileSync(join(DATA_DIR, "xg_bundesliga.json"), "utf-8"));
const withoutXg = new Set(missingXgMatches(season, results, xg).map(pairOf));
const complete = new Set(results.map(pairOf).filter((pair) => !withoutXg.has(pair)));

const open = openResults(fixtures, complete, new Date());
const waiting = open.filter((o) => !o.overdue);
const overdue = open.filter((o) => o.overdue);

const line = (o: OpenResult): string =>
  `  Spieltag ${o.matchday}: ${o.homeTeam} - ${o.awayTeam} (${zeit(o.kickoff)})`;

console.log(
  `Saison ${season}: ${complete.size} Partien mit Ergebnis und xG im Repo, ${open.length} gespielte fehlen.`
);

if (waiting.length > 0) {
  console.log(
    "\nNoch offen, nichts zu tun: football-data erneuert seine Daten in der Nacht zum Dienstag und\n" +
      "am Donnerstagmittag, danach holt sie ein Lauf von selbst.\n"
  );
  for (const o of waiting) console.log(`${line(o)}, Alarm ab ${zeit(o.alarmFrom)}`);
}

if (overdue.length === 0) process.exit(0);

console.log(`\nALARM: ${overdue.length} gespielte Partie(n) fehlen, obwohl sie laengst im Repo stehen muessten:\n`);
for (const o of overdue) console.log(line(o));

const next = overdue
  .filter((o) => o.deadline !== null)
  .sort((a, b) => a.deadline!.getTime() - b.deadline!.getTime())[0];
if (next) {
  console.log(
    `\nFrist: ${zeit(next.deadline!)}. Dann beginnt die Recherche fuer Spieltag ${next.nextMatchday}, und ohne\n` +
      `diese Ergebnisse rechnet das Modell ihn mit einer veralteten Formkurve.`
  );
}

console.log(
  `\nWas zu tun ist:\n\n` +
    `1. Unter Actions -> Ergebnisse nachsehen. Ist der letzte Lauf rot oder gar nicht gestartet,\n` +
    `   liegt es daran und nicht am xG.\n` +
    `2. Sonst die Werte von Hand nachtragen, siehe unten. Warten genuegt nicht mehr: football-data\n` +
    `   haette sie schon liefern muessen oder tut es vor der Recherche nicht mehr. Der Commit auf\n` +
    `   main startet den Ergebnislauf, der den Rest erledigt.\n` +
    `\nWurde eine Partie abgesagt, fuehrt der Spielplan noch den alten Termin. Dann ist nichts\n` +
    `nachzutragen, und der Alarm endet mit der neuen Ansetzung.\n`
);

// Ein Tippfehler in der Nachtragsdatei darf den Alarm nicht verschlucken -- er gehoert hinein.
let entries: XgNachtragEntry[] = [];
try {
  entries = readXgNachtrag(DATA_DIR);
} catch (err) {
  console.log(`Achtung: ${err instanceof Error ? err.message : String(err)}\n`);
}
console.log(nachtragAnleitung(season, overdue, entries, fixtures).join("\n"));

process.exit(1);
