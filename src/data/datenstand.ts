// Fehlt im Repo ein Ergebnis, das laengst da sein muesste?
//
// Anlass (27.12.2026): Spieltag 14 wurde protokolliert, recherchiert und eingefroren, ohne
// dass die Ergebnisse von Spieltag 13 im Repo waren. Die Ergebnislaeufe waren zwar rot, aber
// das waren sie seit Wochen und an jedem Spielabend. Ein Alarm, der immer anschlaegt, sagt
// nichts mehr. Die Vorhersagen lagen dadurch im Mittel 3,9 Prozentpunkte neben dem, was mit
// vollstaendigen Daten herausgekommen waere, bei einer Partie fast 11.
//
// Seitdem ist beides getrennt. Der Ergebnislauf uebernimmt nur Partien mit xG und bleibt
// gruen, solange er auf die uebrigen wartet (refreshResults.ts). Hier steht, wie lange Warten
// genuegt. Danach schlaegt `npm run datenstand-check` Alarm, und der heisst immer dasselbe:
// jetzt muss jemand etwas tun, von selbst kommt es nicht mehr rechtzeitig.
//
// Gemessen wird am Repo, nicht an den Quellen: steht fuer jede gespielte Partie ein Ergebnis
// MIT xG in data/? Damit faellt auch auf, wenn der Ergebnislauf gar nicht erst startet.
//
// Pure Funktionen ohne Uhr und Dateisystem, damit selfCheck sie gegen feste Zeitpunkte und den
// ganzen Spielplan pruefen kann.

import { parseKickoff } from "./kickoff";
import { LEAD_MINUTES, TOLERANCE_MINUTES } from "./researchWindow";
import type { FixtureRow } from "./xgNachtrag";

const HOUR = 3600000;
const DAY = 24 * HOUR;

// So lange nach Anpfiff gilt eine Partie als noch nicht gespielt. Abgepfiffen ist nach knapp
// zwei Stunden; die dritte laesst OpenLigaDB Zeit, sie als beendet zu melden.
export const MATCH_DURATION_HOURS = 3;

// Wann football-data seine Dateien erneuert (UTC, 0 = Sonntag). Die Seite nennt zwei Termine
// je Woche, "Sunday nights and Wednesday nights". Beobachtet wurden sie einen knappen Tag
// spaeter: Mo 14.12. 22:47, Mo 21.12. 23:18 und Do 24.12.2026 10:51. Der erste bringt das
// Wochenende, der zweite die Spiele vom Dienstag und Mittwoch.
const PUBLICATION_SLOTS_UTC = [
  { weekday: 1, hour: 23.5 },
  { weekday: 4, hour: 11 },
];

// Zuschlag auf den Termin, bis das Ausbleiben zaehlt. Vier Stunden, damit donnerstags der
// erste Ergebnislauf (15:00 UTC) schon Bescheid weiss.
const PUBLICATION_GRACE_HOURS = 4;

// So viel Zeit muss zwischen Alarm und Recherche bleiben, um die Werte von Hand einzutragen.
// Ein Termin, der weniger uebrig liesse, zaehlt nicht als Chance.
export const REACTION_HOURS = 6;

// Und spaetestens so lange nach Anpfiff, auch wenn der naechste Spieltag weit weg ist: ein
// Ausfall soll nicht erst am Ende einer Laenderspiel- oder Winterpause auffallen. Sechs Tage,
// weil dann nach einem Wochenende beide Termine verstrichen sind; mit fuenf kaeme der Alarm
// fuer eine Freitagspartie am Donnerstagmorgen, Stunden vor dem zweiten.
export const ALARM_LATEST_DAYS = 6;

export const pairOf = (m: { homeTeam: string; awayTeam: string }): string => `${m.homeTeam}|${m.awayTeam}`;

// Der letzte Termin von football-data im Zeitraum, oder null.
function lastPublicationBetween(from: number, to: number): number | null {
  let last: number | null = null;
  const start = new Date(from);
  const midnight = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  for (let day = midnight; day <= to; day += DAY) {
    for (const slot of PUBLICATION_SLOTS_UTC) {
      if (new Date(day).getUTCDay() !== slot.weekday) continue;
      const time = day + slot.hour * HOUR;
      if (time >= from && time <= to && (last === null || time > last)) last = time;
    }
  }
  return last;
}

export interface Alarm {
  alarmFrom: Date;
  // Der Spieltag, der sonst ohne diese Partie gerechnet wird, und der Beginn seines
  // Recherchefensters. Mit der Recherche entstehen die Vorhersagen, die zaehlen; danach hilft
  // ein Nachtrag diesem Spieltag nicht mehr. null = es kommt keiner.
  nextMatchday: number | null;
  deadline: Date | null;
}

// Ab wann das Fehlen dieser Partie ein Alarm ist, von `now` aus gesehen.
//
// Nur ein SPAETERER Spieltag zaehlt als der naechste. Am Samstagabend fehlt die
// Freitagspartie desselben Spieltags fuer keine Vorhersage: protokolliert und recherchiert
// ist da laengst.
export function alarmFor(
  fixture: FixtureRow,
  firstKickoffs: ReadonlyMap<number, number>,
  now: Date
): Alarm {
  const kickoff = parseKickoff(fixture.date).getTime();
  const whistle = kickoff + MATCH_DURATION_HOURS * HOUR;
  const latest = kickoff + ALARM_LATEST_DAYS * DAY;

  let nextMatchday: number | null = null;
  let deadline: number | null = null;
  for (const [matchday, time] of firstKickoffs) {
    if (matchday === fixture.matchday || time <= kickoff) continue;
    const research = time - (LEAD_MINUTES + TOLERANCE_MINUTES) * 60000;
    if (research <= now.getTime()) continue;
    if (deadline === null || research < deadline) {
      deadline = research;
      nextMatchday = matchday;
    }
  }
  if (deadline === null) return { alarmFrom: new Date(latest), nextMatchday, deadline: null };

  // Kommt vor der Recherche noch ein Termin, der rechtzeitig genug liegt, wird er abgewartet.
  // Sonst gibt es nichts abzuwarten, und der Alarm gilt ab dem Abpfiff: so nach einer
  // Donnerstagspartie vor einem Freitagsspieltag.
  const slack = (PUBLICATION_GRACE_HOURS + REACTION_HOURS) * HOUR;
  const publication = lastPublicationBetween(whistle, deadline - slack);
  const waited = publication === null ? whistle : publication + PUBLICATION_GRACE_HOURS * HOUR;
  return { alarmFrom: new Date(Math.min(latest, waited)), nextMatchday, deadline: new Date(deadline) };
}

export function firstKickoffsOf(fixtures: readonly FixtureRow[]): Map<number, number> {
  const first = new Map<number, number>();
  for (const f of fixtures) {
    const time = parseKickoff(f.date).getTime();
    const current = first.get(f.matchday);
    if (current === undefined || time < current) first.set(f.matchday, time);
  }
  return first;
}

export interface OpenResult extends Alarm {
  matchday: number;
  homeTeam: string;
  awayTeam: string;
  kickoff: Date;
  overdue: boolean;
}

// Gespielte Partien, die im Repo noch fehlen, chronologisch. `complete` sind die Paarungen
// dieser Saison, fuer die Ergebnis UND xG vorliegen (pairOf).
export function openResults(
  fixtures: readonly FixtureRow[],
  complete: ReadonlySet<string>,
  now: Date
): OpenResult[] {
  const firstKickoffs = firstKickoffsOf(fixtures);
  return fixtures
    .filter((f) => !complete.has(pairOf(f)))
    .map((fixture) => ({ fixture, kickoff: parseKickoff(fixture.date) }))
    .filter(({ kickoff }) => kickoff.getTime() + MATCH_DURATION_HOURS * HOUR <= now.getTime())
    .sort((a, b) => a.kickoff.getTime() - b.kickoff.getTime())
    .map(({ fixture, kickoff }) => {
      const alarm = alarmFor(fixture, firstKickoffs, now);
      return {
        ...alarm,
        matchday: fixture.matchday,
        homeTeam: fixture.homeTeam,
        awayTeam: fixture.awayTeam,
        kickoff,
        overdue: now >= alarm.alarmFrom,
      };
    });
}
