// Holt Ergebnisse (OpenLigaDB), xG (Understat, ersatzweise football-data) und Schlussquoten
// (football-data) der laufenden Saison.
//
//   npm run refresh
//   npm run refresh -- --season=2026
//
// SAISONBETRIEB.md nennt diesen Aufruf seit jeher fuer nach dem Spielwochenende, es gab ihn
// aber nur als Knopf in der Oberflaeche. Solange alles von Hand lief, war das ein
// Schoenheitsfehler; fuer einen automatischen Lauf braucht es den Weg ueber die
// Kommandozeile, und derselbe Weg ist auch von Hand der verlaesslichere.
//
// Ruft dieselbe Funktion auf wie POST /api/refresh -- eine zweite Kopie der Logik waere
// genau die Sorte Abweichung, die spaeter niemand mehr findet.

import { deriveSeasonFromDate } from "../data/loadMatches";
import { refreshSeasonData } from "../data/refreshResults";

function flag(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

const season = flag("season") ?? deriveSeasonFromDate(new Date());

// Die Meldung ohne Stacktrace: sie landet im Bericht des Ergebnislaufs und nennt dort, was
// fehlt und was zu tun ist. Ein Stacktrace darunter verdeckte genau das.
let summary: Awaited<ReturnType<typeof refreshSeasonData>>;
try {
  summary = await refreshSeasonData(season);
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

console.log(
  `Saison ${summary.season}: ${summary.resultsCount} abgeschlossene Spiele, ` +
    `${summary.xgCount} davon mit xG.`
);

// Laut, nicht still: ein Lauf ohne Understat ist gewollt, aber kein Normalfall.
if (summary.xgSource === "bestand") {
  console.log(
    `xG: Understat nicht erreichbar (${summary.understatError ?? "ohne Angabe"}). ` +
      "Der bisherige Feed blieb unveraendert; ergaenzt wurden nur fehlende Partien."
  );
}

// Kein Fehler, aber sichtbar: die Form dieser Teams rechnet mit Ersatzwerten, bis Understat
// die Partien fuehrt.
if (summary.xgFilled.nachtrag > 0) {
  console.log(
    `xG: ${summary.xgFilled.nachtrag} Partie(n) aus data/xg_nachtrag.json (von Hand), bis Understat sie fuehrt.`
  );
}
if (summary.xgFilled.footballData > 0) {
  console.log(
    `xG: ${summary.xgFilled.footballData} Partie(n) von football-data, bis Understat sie fuehrt.`
  );
}
if (summary.xgFilled.fotmob > 0) {
  console.log(`xG: ${summary.xgFilled.fotmob} Partie(n) aus FotMob, bis Understat sie fuehrt.`);
}

// Gespielt, aber noch nicht uebernommen. Kein Fehler, deshalb kein roter Lauf: am Spielabend
// ist das der Normalfall, solange Understat fehlt. Ab wann es draengt, prueft datenstand-check.
if (summary.held.length > 0) {
  console.log(
    `\n${summary.held.length} gespielte Partie(n) warten noch auf xG und bleiben bis dahin draussen:\n` +
      summary.held
        .map((m) => `  ${m.homeTeam} - ${m.awayTeam} ${m.homeGoals}:${m.awayGoals}\n`)
        .join("") +
      (summary.footballDataError
        ? `football-data: ${summary.footballDataError}. Der naechste Lauf versucht es wieder.\n`
        : "football-data liefert xG in der Nacht zum Dienstag und am Donnerstagmittag nach, dann holt\n" +
          "sie ein Lauf von selbst.\n")
  );
}

// oddsCount ist null, wenn football-data die Saison noch nicht fuehrt. Vor dem ersten
// Spieltag ist das der Normalfall und kein Fehler -- refreshSeasonData behandelt die
// Quoten bewusst als nicht-fatal, weil sie Massstab sind und nicht Betriebsgrundlage.
console.log(
  summary.oddsUnreachable
    ? "Buchmacher-Schlussquoten: football-data nicht erreichbar, nicht aktualisiert."
    : summary.oddsCount === null
      ? "Buchmacher-Schlussquoten: noch keine (football-data fuehrt die Saison nicht)."
      : `Buchmacher-Schlussquoten: ${summary.oddsCount} Spiele.`
);
