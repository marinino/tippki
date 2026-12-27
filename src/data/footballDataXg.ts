// xG aus football-data.co.uk: die Spalten HxG und AxG.
//
// football-data fuehrt seit der Saison 2026/27 xG in derselben Datei, aus der auch die
// Schlussquoten kommen. Die Werte standen damit seit dem 01.09.2026 in data/D1_2627.csv, ohne
// dass sie jemand las. Aufgefallen ist das erst am 27.12.2026: Understat war in Wartung,
// FotMob gesperrt, und Spieltag 13 und 14 kamen nicht ins Repo, weil ihr xG fehlte. Dabei stand
// es ein bis drei Tage nach den Spielen hier, in der Datei mit den Schlussquoten.
//
// Gemessen an den 126 Spielen bis Spieltag 14 (alle belegt): gegen die von Hand abgelesenen
// Opta-Werte 8 von 9 identisch, gegen die FotMob-Lueckenfueller Summenverhaeltnis 0,995 und
// Streuung der xG-Differenz 0,15. Es ist also dieselbe Quelle wie bei FotMob, mit demselben
// kleinen Abstand zu Understat (fotmobXg.ts). Deshalb auch hier: nur Lueckenfueller, keine
// Umrechnung, bestehende Eintraege bleiben, und sobald Understat die Partie fuehrt, gilt
// dessen Wert.
//
// Der Haken ist der Zeitpunkt. Die Datei erscheint nicht am Spielabend, sondern meist in der
// Nacht zum Dienstag, nach Wochenspieltagen am Donnerstagmittag. Bis dahin bleiben die
// Ergebnisse draussen (refreshResults.ts), und ab wann das draengt, sagt datenstand.ts.
//
// xG ist keine Quote: hier wird keine einzige Marktspalte gelesen.

import type { XgMatch } from "./fotmobXg";
import { xgPairOf } from "./xgCoverage";
import { toFeedEntry, type MissingXg } from "./xgNachtrag";
import type { Fixture } from "./fixtures";

export function footballDataXgOf(row: Record<string, string>): [number, number] | null {
  return xgPairOf(row.HxG, row.AxG);
}

// Fuellt fehlende Partien aus den Zeilen der Saisondatei. Gegenstueck zu fillFromNachtrag:
// gleiche Eingabe, gleiche Ausgabe, und was hier nichts findet, bleibt offen.
export function fillFromFootballData(
  season: string,
  rows: readonly Record<string, string>[],
  missing: readonly MissingXg[],
  fixtures: readonly Fixture[]
): { filled: XgMatch[]; open: MissingXg[] } {
  // Ueber die Paarung, nicht ueber das Datum, wie in refreshMarketOdds.ts: football-data und
  // OpenLigaDB melden verlegte Partien nicht immer taggleich.
  const byPair = new Map(rows.map((r) => [`${(r.HomeTeam ?? "").trim()}|${(r.AwayTeam ?? "").trim()}`, r]));
  const filled: XgMatch[] = [];
  const open: MissingXg[] = [];

  for (const m of missing) {
    const row = byPair.get(`${m.homeTeam}|${m.awayTeam}`);
    const xg = row ? footballDataXgOf(row) : null;
    if (xg === null) open.push(m);
    else filled.push(toFeedEntry(season, m, xg[0], xg[1], fixtures, "football-data"));
  }
  return { filled, open };
}
