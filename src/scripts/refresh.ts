// Holt Ergebnisse (OpenLigaDB) und xG (Understat) der laufenden Saison.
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

// Die Meldung ohne Stacktrace: sie landet im Bericht des Ergebnislaufs und nennt dort die
// fehlenden Partien samt Vorlage fuer data/xg_nachtrag.json. Ein Stacktrace darunter
// verdeckte genau das.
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

// Kein Fehler, aber sichtbar: die Form dieser Teams rechnet bis zum naechsten vollstaendigen
// Understat-Abruf mit Ersatzwerten.
if (summary.xgFilled.nachtrag > 0) {
  console.log(
    `xG: ${summary.xgFilled.nachtrag} Partie(n) aus data/xg_nachtrag.json (von Hand); ` +
      "der naechste vollstaendige Understat-Abruf ersetzt sie."
  );
}
if (summary.xgFilled.fotmob > 0) {
  console.log(
    `xG: ${summary.xgFilled.fotmob} Partie(n) aus FotMob; ` +
      "der naechste vollstaendige Understat-Abruf ersetzt sie."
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
