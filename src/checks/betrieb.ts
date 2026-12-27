// Die Automatik: Anstosszeiten, Recherchefenster, Schnappschuss, Vorwaerts-Log, Taktgeber.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  KNOWN_SNAPSHOT_GAPS,
  SNAPSHOT_EARLIEST_MINUTES,
  SNAPSHOT_LATEST_MINUTES,
  chooseDisplaySource,
  missingSnapshotsAfterKickoff,
  readKickoffSnapshots,
  snapshotDecision,
  snapshotKey,
  type KickoffSnapshot,
} from "../data/kickoffSnapshots";
import { displayNumbersFromLog, liveDisplayNumbers, type LoggedRow } from "../data/displayPredictions";
import { livePipelineFor, liveModelFor } from "../model/livePipeline";
import {
  FIXTURE_TIMEZONE,
  firstKickoffOf,
  nextMatchdayOf,
  parseKickoff,
} from "../data/kickoff";
import {
  HARD_FLOOR_MINUTES,
  LEAD_MINUTES,
  TOLERANCE_MINUTES,
  decideBaseLog,
  decideResearch,
} from "../data/researchWindow";
import { FORWARD_SEASON } from "../eval/splits";
import {
  KNOWN_GAPS,
  KNOWN_RESEARCH_GAPS,
  latestPerKey,
  logDecision,
  logKey,
  missingAfterKickoff,
  missingResearchAfterKickoff,
  researchTooLate,
} from "../eval/forwardLogRules";
import {
  TAKTGEBER_TICKS_PRO_TAG,
  isTaktgeberRun,
  taktgeberBefund,
  type WorkflowRunSummary,
} from "../data/taktgeber";
import { check, section } from "./harness";

// Diese Sektion ist maschinenunabhaengig formuliert: verglichen wird gegen absolute
// UTC-Zeitpunkte, von Hand ausgerechnet. Genau daran scheitert `new Date(naiverString)` --
// dessen Ergebnis haengt davon ab, wo der Rechner steht. Laeuft der Abschnitt auf einem
// UTC-Runner genauso durch wie auf einem deutschen Laptop, ist die Frage erledigt.
section("Anstosszeiten sind zeitzonenfest", () => {
  const utc = (s: string) => parseKickoff(s).toISOString();

  // Sommerzeit, +02:00. Der erste Anpfiff der Saison 2026/27.
  check(() => assert.equal(utc("2026-08-28T20:30:00"), "2026-08-28T18:30:00.000Z"));
  // Winterzeit, +01:00.
  check(() => assert.equal(utc("2026-12-05T15:30:00"), "2026-12-05T14:30:00.000Z"));

  // Die Zeitumstellung im Herbst 2026 faellt auf Sonntag, den 25. Oktober. Ein Samstagsspiel
  // davor und ein Sonntagsspiel danach haben dieselbe Wandzeit und liegen trotzdem eine
  // Stunde auseinander -- der Fall, den ein fester Offset falsch macht.
  check(() => assert.equal(utc("2026-10-24T15:30:00"), "2026-10-24T13:30:00.000Z"));
  check(() => assert.equal(utc("2026-10-25T15:30:00"), "2026-10-25T14:30:00.000Z"));
  // Und die Umstellung im Fruehjahr, Sonntag der 29. Maerz.
  check(() => assert.equal(utc("2026-03-28T15:30:00"), "2026-03-28T14:30:00.000Z"));
  check(() => assert.equal(utc("2026-03-29T15:30:00"), "2026-03-29T13:30:00.000Z"));

  // Traegt der String eine Zone, wird nicht geraten.
  check(() => assert.equal(utc("2026-08-28T20:30:00+02:00"), "2026-08-28T18:30:00.000Z"));
  check(() => assert.equal(utc("2026-08-28T18:30:00Z"), "2026-08-28T18:30:00.000Z"));
  check(() => assert.equal(utc("2026-12-05T15:30:00+01:00"), "2026-12-05T14:30:00.000Z"));

  // Sekunden sind optional, Muell ist es nicht.
  check(() => assert.equal(utc("2026-08-28T20:30:45"), "2026-08-28T18:30:45.000Z"));
  check(() => assert.throws(() => parseKickoff("28.08.2026 20:30")));
  check(() => assert.throws(() => parseKickoff("")));

  // Der komplette Spielplan muss lesbar sein -- eine einzige unlesbare Zeile wuerde die
  // Automatik an einem Spieltag stumm ausfallen lassen.
  const fixtures: { date: string; matchday: number }[] = JSON.parse(
    readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8")
  );
  check(() => assert.ok(fixtures.length > 0, "fixtures.json ist leer"));
  for (const f of fixtures) {
    check(() => assert.ok(!Number.isNaN(parseKickoff(f.date).getTime()), `unlesbar: ${f.date}`));
  }

  // Anpfiffe liegen zwischen 12:00 und 23:00 deutscher Zeit. Der Check faengt genau den
  // Fehler, um den es hier geht: haette parseKickoff die Zone verschluckt, laege ein
  // 20:30-Spiel auf einem UTC-Runner bei 22:30 Ortszeit und fiele aus dem Fenster.
  const stunde = new Intl.DateTimeFormat("en-US", {
    timeZone: FIXTURE_TIMEZONE,
    hourCycle: "h23",
    hour: "2-digit",
  });
  for (const f of fixtures) {
    check(() => {
      const h = Number(stunde.format(parseKickoff(f.date)));
      assert.ok(h >= 12 && h <= 23, `unplausible Anstosszeit ${f.date} -> ${h} Uhr in Berlin`);
    });
  }

  // firstKickoffOf liefert den fruehesten Anpfiff, nicht den ersten in der Dateireihenfolge.
  const spieltag1 = fixtures.filter((f) => f.matchday === 1);
  check(() => {
    const first = firstKickoffOf(fixtures, 1);
    assert.ok(first !== null);
    const min = Math.min(...spieltag1.map((f) => parseKickoff(f.date).getTime()));
    assert.equal(first!.getTime(), min);
  });
  check(() => assert.equal(firstKickoffOf(fixtures, 999), null));

  // nextMatchdayOf richtet sich nach dem Zeitpunkt, nicht nach dem Kalendertag.
  const vorSaison = new Date("2026-08-01T00:00:00Z");
  check(() => assert.equal(nextMatchdayOf(fixtures, vorSaison), 1));
  const nachAllem = new Date("2027-12-31T00:00:00Z");
  check(() => assert.equal(nextMatchdayOf(fixtures, nachAllem), null));

  // Absetzung: eine Partie des 5. Spieltags wird auf Dezember verlegt. Der naechste
  // Spieltag muss trotzdem der 6. sein -- sonst berechnete die Automatik ihr Fenster aus
  // dem Dezembertermin und liesse alles dazwischen unrecherchiert durchlaufen.
  const mitAbsetzung = [
    { date: "2026-09-18T20:30:00", matchday: 5 },
    { date: "2026-09-19T15:30:00", matchday: 5 },
    { date: "2026-12-16T18:30:00", matchday: 5 }, // verlegt
    { date: "2026-09-25T20:30:00", matchday: 6 },
    { date: "2026-10-02T20:30:00", matchday: 7 },
  ];
  const nachSpieltag5 = new Date("2026-09-20T12:00:00Z");
  check(() => assert.equal(nextMatchdayOf(mitAbsetzung, nachSpieltag5), 6));
  check(() =>
    assert.equal(
      decideResearch({
        fixtures: mitAbsetzung,
        now: new Date("2026-09-25T15:30:00Z"), // drei Stunden vor 20:30 Berlin
        cachedMatchday: 5,
      }).due,
      true
    )
  );
  // Und wenn wirklich nur noch die verlegte Partie aussteht, ist sie der naechste Anpfiff.
  check(() =>
    assert.equal(nextMatchdayOf(mitAbsetzung, new Date("2026-12-01T12:00:00Z")), 5)
  );

  // Gleicher Anpfiff, zwei Spieltagsnummern: das Ergebnis darf nicht an der Reihenfolge
  // in der Datei haengen.
  const gleichzeitig = [
    { date: "2026-09-25T20:30:00", matchday: 7 },
    { date: "2026-09-25T20:30:00", matchday: 6 },
  ];
  check(() => assert.equal(nextMatchdayOf(gleichzeitig, vorSaison), 6));
  check(() => assert.equal(nextMatchdayOf([...gleichzeitig].reverse(), vorSaison), 6));
  // Eine Minute nach dem ersten Anpfiff ist Spieltag 1 noch aktuell -- es laufen ja noch
  // acht Partien. Erst wenn die letzte angepfiffen ist, rueckt der Zaehler weiter.
  const nachErstemAnpfiff = new Date(firstKickoffOf(fixtures, 1)!.getTime() + 60_000);
  check(() => assert.equal(nextMatchdayOf(fixtures, nachErstemAnpfiff), 1));
  const letzterAnpfiffSt1 = Math.max(...spieltag1.map((f) => parseKickoff(f.date).getTime()));
  check(() => assert.equal(nextMatchdayOf(fixtures, new Date(letzterAnpfiffSt1 + 60_000)), 2));
});

// Die Regel, nach der die Automatik recherchiert. Geprueft wird gegen feste Zeitpunkte,
// nicht gegen "jetzt" -- ein Test, der von der Uhr abhaengt, ist an 364 Tagen im Jahr
// gruen und genau dann rot, wenn niemand hinschaut.
section("Recherchefenster", () => {
  const fixtures = [
    { date: "2026-08-28T20:30:00", matchday: 1 }, // Fr, erster Anpfiff
    { date: "2026-08-29T15:30:00", matchday: 1 },
    { date: "2026-08-30T17:30:00", matchday: 1 }, // So, letzter Anpfiff
    { date: "2026-09-04T20:30:00", matchday: 2 },
  ];
  // Anpfiff 18:30 UTC (20:30 Berlin), Soll also 15:30 UTC.
  const soll = new Date("2026-08-28T15:30:00Z");
  const min = (n: number) => new Date(soll.getTime() + n * 60000);
  const decide = (now: Date, extra: Partial<Parameters<typeof decideResearch>[0]> = {}) =>
    decideResearch({ fixtures, now, cachedMatchday: null, ...extra });

  // Das Fenster reicht vom Sollzeitpunkt minus Toleranz bis zur Untergrenze. Bis zum
  // 16.09.2026 endete es 20 Minuten NACH dem Sollzeitpunkt -- und kein geplanter Lauf hat es
  // in drei Spieltagen je getroffen.
  check(() => assert.equal(decide(soll).due, true));
  check(() => assert.equal(decide(min(-20)).due, true));
  check(() => assert.equal(decide(min(-21)).due, false));
  check(() => assert.ok(decide(min(-21)).reason.includes("zu früh")));
  check(() => assert.equal(decide(min(21)).due, true));
  check(() => assert.equal(decide(min(90)).due, true)); // genau 90 Minuten vor Anpfiff
  check(() => assert.equal(decide(min(91)).due, false)); // 89 Minuten vor Anpfiff
  // Weit davor und nach der Untergrenze.
  check(() => assert.equal(decide(new Date("2026-08-25T15:30:00Z")).due, false));
  check(() => assert.equal(decide(new Date("2026-08-28T17:30:00Z")).due, false));

  // Der Fall, der das alte Fenster zu Fall gebracht hat: Spieltag 3, erster Anpfiff Fr
  // 11.09. 20:30 (18:30 UTC). GitHub startete nur zwei geplante Laeufe, um 12:42 und 16:46
  // UTC. Der erste ist zu frueh und bleibt es, der zweite muss faellig sein.
  {
    const st3 = [{ date: "2026-09-11T20:30:00", matchday: 3 }];
    const at = (iso: string) => decideResearch({ fixtures: st3, now: new Date(iso), cachedMatchday: null });
    check(() => assert.equal(at("2026-09-11T12:42:00Z").due, false));
    check(() => assert.equal(at("2026-09-11T16:46:00Z").due, true));
  }

  // Der Sollzeitpunkt bemisst sich am FRUEHESTEN Anpfiff des Spieltags, nicht am ersten
  // Eintrag in der Datei -- sonst haenge die Recherche an der Sortierung von fixtures.json.
  check(() => assert.equal(decide(soll).target!.toISOString(), "2026-08-28T15:30:00.000Z"));
  check(() =>
    assert.equal(decide(soll).firstKickoff!.toISOString(), "2026-08-28T18:30:00.000Z")
  );
  const gedreht = [...fixtures].reverse();
  check(() =>
    assert.equal(
      decideResearch({ fixtures: gedreht, now: soll, cachedMatchday: null }).target!.getTime(),
      soll.getTime()
    )
  );

  // Idempotenz: ist der Spieltag schon recherchiert, passiert nichts mehr. Ohne diese
  // Sperre wuerde jeder Tick im Fenster erneut Geld ausgeben und einen zum richtigen
  // Zeitpunkt entstandenen Befund durch einen spaeteren ersetzen.
  check(() => assert.equal(decide(soll, { cachedMatchday: 1 }).due, false));
  check(() => assert.equal(decide(soll, { cachedMatchday: 2 }).due, true));
  // ... ausser von Hand. Genau dafuer ist der Admin-Knopf da.
  check(() => assert.equal(decide(soll, { cachedMatchday: 1, force: true }).due, true));

  // Die Untergrenze: naeher als 90 Minuten an den Anpfiff geht die Automatik nie, weil
  // dann die Aufstellungen stehen.
  const kickoff = new Date("2026-08-28T18:30:00Z");
  const vorAnpfiff = (n: number) => new Date(kickoff.getTime() - n * 60000);
  check(() => assert.equal(decide(vorAnpfiff(89)).due, false));
  check(() => assert.ok(decide(vorAnpfiff(89)).reason.includes("Untergrenze")));
  check(() => assert.equal(decide(vorAnpfiff(100)).due, true));

  // Von Hand wird das Fenster uebergangen, die Untergrenze nicht. Bis zum 16.09.2026 stand
  // hier das Gegenteil, im Widerspruch zu Kommentar und SAISONBETRIEB.md -- und seit dem
  // Nachtrag im Vorwaerts-Log kaeme ein Befund mit bekannten Aufstellungen sonst in den
  // gepaarten Test.
  check(() => assert.equal(decide(vorAnpfiff(100), { force: true }).due, true));
  check(() => assert.equal(decide(vorAnpfiff(90), { force: true }).due, true));
  check(() => assert.equal(decide(vorAnpfiff(89), { force: true }).due, false));
  check(() => assert.equal(decide(vorAnpfiff(30), { force: true }).due, false));
  check(() => assert.ok(decide(vorAnpfiff(30), { force: true }).reason.includes("auch von Hand")));
  check(() => assert.equal(decide(vorAnpfiff(-1), { force: true }).due, false));
  check(() => assert.ok(decide(vorAnpfiff(-1), { force: true }).reason.includes("begonnen")));

  // Nach dem letzten Anpfiff von Spieltag 1 richtet sich alles auf Spieltag 2 aus.
  const nachSpieltag1 = new Date("2026-08-30T16:00:00Z");
  check(() => assert.equal(decide(nachSpieltag1).matchday, 2));
  check(() =>
    assert.equal(decide(nachSpieltag1).target!.toISOString(), "2026-09-04T15:30:00.000Z")
  );

  // Winterzeit: derselbe Wandkalender-Anpfiff liegt eine Stunde spaeter in UTC, das
  // Fenster wandert mit. Ein fest verdrahteter Offset waere hier falsch.
  const winter = [{ date: "2026-12-04T20:30:00", matchday: 14 }];
  check(() =>
    assert.equal(
      decideResearch({ fixtures: winter, now: new Date("2026-12-04T16:30:00Z"), cachedMatchday: null })
        .target!
        .toISOString(),
      "2026-12-04T16:30:00.000Z"
    )
  );
  check(() =>
    assert.equal(
      decideResearch({ fixtures: winter, now: new Date("2026-12-04T16:30:00Z"), cachedMatchday: null })
        .due,
      true
    )
  );

  // Saisonende: kein kommender Spieltag, kein Lauf, kein Absturz.
  check(() => assert.equal(decide(new Date("2027-07-01T12:00:00Z")).due, false));
  check(() => assert.equal(decide(new Date("2027-07-01T12:00:00Z")).matchday, null));

  // Und der echte Spielplan: das GANZE Fenster jedes Spieltags muss im Stundenbereich des
  // Cron-Ausdrucks in .github/workflows/spielkontext.yml liegen (jeden Tag, 8-18 UTC). Nicht
  // nur sein Anfang -- GitHub startet nur einen Bruchteil der Ticks, und jede Minute des
  // Fensters, die kein Tick erreichen kann, ist verschenkt. Ob GitHub die Ticks auch
  // ausfuehrt, prueft kein Test; dafuer gibt es npm run forward-log-check.
  const echte: { date: string; matchday: number }[] = JSON.parse(
    readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8")
  );
  const CRON_STUNDEN = { von: 8, bis: 18 };
  const spieltage = [...new Set(echte.map((f) => f.matchday))];
  for (const md of spieltage) {
    check(() => {
      const anpfiff = firstKickoffOf(echte, md)!;
      const anfang = new Date(anpfiff.getTime() - (LEAD_MINUTES + TOLERANCE_MINUTES) * 60000);
      const ende = new Date(anpfiff.getTime() - HARD_FLOOR_MINUTES * 60000);
      assert.ok(
        anfang.getUTCHours() >= CRON_STUNDEN.von &&
          ende.getUTCHours() <= CRON_STUNDEN.bis &&
          anfang.getUTCDate() === ende.getUTCDate(),
        `Spieltag ${md}: Fenster ${anfang.toISOString()} bis ${ende.toISOString()} liegt nicht ` +
          `ganz im Zeitplan (${CRON_STUNDEN.von}-${CRON_STUNDEN.bis} Uhr UTC)`
      );
    });
  }

  // Das Basis-Log: ab 48 Stunden vor dem ersten Anpfiff, auch waehrend der Spieltag laeuft.
  {
    const fx = [
      { date: "2026-09-18T20:30:00", matchday: 4 }, // 18:30 UTC
      { date: "2026-09-19T15:30:00", matchday: 4 },
      { date: "2026-09-25T20:30:00", matchday: 5 },
    ];
    const at = (iso: string) => decideBaseLog(fx, new Date(iso));
    check(() => assert.equal(at("2026-09-16T18:29:00Z").due, false)); // 48 h + 1 min
    check(() => assert.equal(at("2026-09-16T18:31:00Z").due, true));
    check(() => assert.equal(at("2026-09-17T09:00:00Z").matchday, 4)); // Donnerstag
    // Freitagspartie laeuft, Samstagspartie noch nicht: weiter Spieltag 4.
    check(() => assert.equal(at("2026-09-18T19:00:00Z").due, true));
    check(() => assert.equal(at("2026-09-18T19:00:00Z").matchday, 4));
    // Nach dem letzten Anpfiff: Spieltag 5, eine Woche entfernt, noch nicht faellig.
    check(() => assert.equal(at("2026-09-19T14:00:00Z").due, false));
    check(() => assert.equal(at("2026-09-19T14:00:00Z").matchday, 5));
    check(() => assert.equal(at("2027-07-01T12:00:00Z").due, false));
  }
});

section("Vorhersage bei Anpfiff eingefroren", () => {
  // VERBESSERUNGEN.md, Punkt 12: was bei Anpfiff auf der Seite steht, wird nie wieder
  // veraendert. Geprueft wird die Kette: wann eingefroren wird, was danach angezeigt wird,
  // dass der Schnappschuss genau die Live-Zahlen traegt, und dass der Taktgeber das Fenster
  // ueberhaupt erreichen kann.
  const kickoff = new Date("2026-11-21T14:30:00Z");
  const before = (min: number) => new Date(kickoff.getTime() - min * 60000);
  check(() => assert.equal(snapshotDecision(kickoff, before(61), false), "zu_frueh"));
  check(() => assert.equal(snapshotDecision(kickoff, before(SNAPSHOT_EARLIEST_MINUTES), false), "faellig"));
  check(() => assert.equal(snapshotDecision(kickoff, before(SNAPSHOT_LATEST_MINUTES), false), "faellig"));
  check(() => assert.equal(snapshotDecision(kickoff, before(14.9), false), "zu_spaet"));
  check(() => assert.equal(snapshotDecision(kickoff, before(-5), false), "zu_spaet", "nach Anpfiff nie"));
  check(() => assert.equal(snapshotDecision(kickoff, before(30), true), "vorhanden", "nie eine zweite Zeile"));

  // Die Auswahlregel, synthetisch.
  const fixture = { homeTeam: "Bayern Munich", awayTeam: "FC Koln", date: "2026-11-21T15:30:00" };
  const fakeNumbers = { homeWinProb: 0.7 } as unknown as KickoffSnapshot["numbers"];
  const snap = (kickoffStr: string, frozenAt: string): KickoffSnapshot => ({
    frozenAt, season: "2026", matchday: 10, homeTeam: fixture.homeTeam, awayTeam: fixture.awayTeam,
    kickoff: kickoffStr, configHash: "x", numbers: fakeNumbers,
  });
  const logRow = { season: "2026", homeTeam: fixture.homeTeam, awayTeam: fixture.awayTeam, loggedAt: "2026-11-19T10:00:00Z" } as LoggedRow;
  const choose = (now: Date, snapshots: KickoffSnapshot[], logRows: LoggedRow[], date = fixture.date) =>
    chooseDisplaySource({ season: "2026", fixture: { ...fixture, date }, kickoff: parseKickoff(date), now, snapshots, logRows }).kind;
  const exact = snap(fixture.date, "2026-11-21T14:00:00Z");

  check(() => assert.equal(choose(before(120), [], [logRow]), "live", "vor dem Fenster: live, auch mit Logzeile"));
  check(() => assert.equal(choose(before(30), [exact], []), "anpfiff", "eingefroren schon vor Anpfiff"));
  check(() => assert.equal(choose(before(-90), [exact], [logRow]), "anpfiff", "nach Anpfiff der Schnappschuss, nicht das Log"));
  check(() => assert.equal(choose(before(-90), [], [logRow]), "vorwaertslog", "ohne Schnappschuss das Log"));
  check(() => assert.equal(choose(before(-90), [], []), "fehlt", "ohne beides nichts -- nie live nach Anpfiff"));
  check(() =>
    assert.equal(
      choose(before(-90), [snap("2026-11-21T18:30:00", "2026-11-21T17:00:00Z")], [], fixture.date),
      "anpfiff",
      "nachtraeglich korrigierte Anstosszeit gibt die eingefrorenen Zahlen nicht frei"
    )
  );
  check(() =>
    assert.equal(
      choose(before(30), [snap("2026-11-14T15:30:00", "2026-11-14T14:00:00Z")], [], fixture.date),
      "live",
      "verlegte Partie: der alte Schnappschuss gilt nicht fuer den neuen Termin"
    )
  );
  check(() =>
    assert.equal(
      choose(before(-90), [{ ...exact, season: "2025" }], [{ ...logRow, season: "2025" }]),
      "fehlt",
      "die Vorsaison zaehlt nicht"
    )
  );

  // Der Alarm. Ausdruecklich ohne Ausnahmen ([]): die Paarung oben steht seit dem 24.11.2026
  // in KNOWN_SNAPSHOT_GAPS und wuerde mit der Voreinstellung still entschuldigt.
  const fx = [{ ...fixture, matchday: 10 }, { homeTeam: "A", awayTeam: "B", date: "2026-11-14T15:30:00", matchday: 9 }];
  check(() =>
    assert.deepEqual(
      missingSnapshotsAfterKickoff(fx, [], "2026", before(-90), parseKickoff, []).map((m) => m.matchday),
      [10],
      "fehlender Schnappschuss nach Anpfiff schlaegt an, vor SNAPSHOTS_SINCE nicht"
    )
  );
  check(() => assert.deepEqual(missingSnapshotsAfterKickoff(fx, [exact], "2026", before(-90), parseKickoff, []), []));
  // Eine eingestandene Partie schweigt, aber nur in ihrer Saison.
  check(() => {
    const gap = { season: "2026", homeTeam: fixture.homeTeam, awayTeam: fixture.awayTeam };
    assert.deepEqual(missingSnapshotsAfterKickoff(fx, [], "2026", before(-90), parseKickoff, [gap]), []);
    assert.equal(
      missingSnapshotsAfterKickoff(fx, [], "2026", before(-90), parseKickoff, [{ ...gap, season: "2025" }]).length,
      1,
      "eine Ausnahme der Vorsaison zaehlt nicht"
    );
  });

  // Der echte Stand zur Nachbereitung am 23.11.2026: ohne Ausnahmen fehlen genau die acht
  // Partien von Spieltag 10 (eingefroren nur Bremen gegen Hamburg), mit KNOWN_SNAPSHOT_GAPS
  // keine. Die Datei ist append-only, die Aussage bleibt also wahr.
  check(() => {
    const echteFx = JSON.parse(readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8"));
    const echte = readKickoffSnapshots();
    const stichtag = new Date("2026-11-23T19:00:00Z");
    const ohne = missingSnapshotsAfterKickoff(echteFx, echte, "2026", stichtag, parseKickoff, []);
    assert.deepEqual([...new Set(ohne.map((m) => m.matchday))], [10]);
    assert.equal(ohne.length, 8);
    assert.equal(missingSnapshotsAfterKickoff(echteFx, echte, "2026", stichtag, parseKickoff).length, 0);
  });
  // Jeder Eintrag ist eine echte Partie seines Spieltags und hat wirklich keinen
  // Schnappschuss. Ein Eintrag fuer eine eingefrorene Partie waere kein Eingestaendnis mehr,
  // sondern ein Schalter.
  check(() => {
    const echteFx: { homeTeam: string; awayTeam: string; matchday: number }[] = JSON.parse(
      readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8")
    );
    const echte = readKickoffSnapshots();
    for (const g of KNOWN_SNAPSHOT_GAPS.filter((x) => x.season === FORWARD_SEASON)) {
      const name = `${g.homeTeam} vs ${g.awayTeam}`;
      assert.ok(
        echteFx.some((f) => f.matchday === g.matchday && f.homeTeam === g.homeTeam && f.awayTeam === g.awayTeam),
        `${name} steht nicht an Spieltag ${g.matchday} im Spielplan`
      );
      assert.ok(
        !echte.some((s) => s.season === g.season && s.homeTeam === g.homeTeam && s.awayTeam === g.awayTeam),
        `${name} hat einen Schnappschuss und gehoert nicht in KNOWN_SNAPSHOT_GAPS`
      );
    }
  });
  check(() =>
    assert.ok(KNOWN_SNAPSHOT_GAPS.every((g) => g.grund.length > 40), "jede Partie ohne Schnappschuss braucht einen Grund")
  );

  // Der Schnappschuss traegt exakt die Live-Zahlen: dieselbe Funktion, und nach dem Weg
  // durch JSON (so steht er in der Datei) bitgleich.
  const realFixtures: { homeTeam: string; awayTeam: string; date: string; matchday: number }[] = JSON.parse(
    readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8")
  );
  const sample = realFixtures[realFixtures.length - 1];
  const samplePipeline = livePipelineFor(sample.matchday);
  const live = liveDisplayNumbers(liveModelFor(samplePipeline), sample, null, samplePipeline.options);
  check(() => assert.deepEqual(JSON.parse(JSON.stringify(live)), live, "Schnappschuss uebersteht JSON bitgleich"));

  // Der Rueckfall aufs Log rechnet nichts neu: 1X2 und Torerwartung sind die geloggten
  // Werte, die Quoten exakt deren Kehrwert.
  const realRows = readFileSync(join(process.cwd(), "data", "forward_log.jsonl"), "utf-8")
    .split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as LoggedRow);
  const lastOf = <T,>(xs: T[]): T | undefined => xs[xs.length - 1];
  const withLlm = lastOf(realRows.filter((r) => r.llm != null));
  const withoutLlm = lastOf(realRows.filter((r) => r.llm == null));
  for (const row of [withLlm, withoutLlm]) {
    if (!row) continue;
    const v = row.llm ? row.variants.withLlm : row.variants.model;
    const n = displayNumbersFromLog(row);
    check(() => assert.equal(n.homeWinProb, v.probs.homeWinProb));
    check(() => assert.equal(n.expectedAwayGoals, v.expectedGoals[1]));
    check(() => assert.equal(n.prices.outcome.draw.fairOdds, 1 / v.probs.drawProb));
    check(() => assert.equal(n.prices.totals[0].over.prob, v.over25));
    check(() => assert.equal(n.mostLikelyScore, v.mostLikelyScore));
    check(() => assert.equal(n.scoreGrid.length, 0, "das Log fuehrt keine Matrix"));
    check(() => assert.equal(n.llmStatus === "nicht_recherchiert", row.llm == null));
  }

  // Erreicht der Taktgeber das Fenster? Er tickt viertelstuendlich von 8 bis 18 Uhr UTC
  // (SAISONBETRIEB.md, "Taktgeber"). Verlangt werden zwei Ticks je Anpfiff -- einer darf
  // ausfallen. Knapp ist es fuer 20:30 Uhr im Winter (19:30 UTC): 18:30 und 18:45.
  for (const f of realFixtures) {
    check(() => {
      const k = parseKickoff(f.date).getTime();
      let ticks = 0;
      for (let t = Math.ceil((k - SNAPSHOT_EARLIEST_MINUTES * 60000) / 900000) * 900000; t <= k - SNAPSHOT_LATEST_MINUTES * 60000; t += 900000) {
        const h = new Date(t).getUTCHours();
        if (h >= 8 && h <= 18) ticks++;
      }
      assert.ok(ticks >= 2, `${f.homeTeam} vs ${f.awayTeam} (${f.date}): nur ${ticks} Taktgeber-Tick(s) im Einfrierfenster`);
    });
  }

  // Der echte Bestand: je Partie und Anstosszeit hoechstens eine Zeile, und jede Zeile
  // im Fenster geschrieben -- eine von Hand nachgeschobene Zeile faellt hier auf.
  const realSnapshots = readKickoffSnapshots();
  check(() =>
    assert.equal(new Set(realSnapshots.map(snapshotKey)).size, realSnapshots.length, "doppelter Schnappschuss")
  );
  for (const s of realSnapshots) {
    check(() => {
      const minutes = (parseKickoff(s.kickoff).getTime() - new Date(s.frozenAt).getTime()) / 60000;
      assert.ok(
        minutes >= SNAPSHOT_LATEST_MINUTES && minutes <= SNAPSHOT_EARLIEST_MINUTES,
        `${s.homeTeam} vs ${s.awayTeam}: eingefroren ${minutes.toFixed(1)} min vor Anpfiff, ausserhalb des Fensters`
      );
    });
  }
});

section("Vorwaerts-Log: Nachtrag nach gescheiterter Recherche", () => {
  // Der Fall, der einen Spieltag gekostet haette: Recherche scheitert, protokolliert wird
  // trotzdem (llm: null), vor Anpfiff wird repariert. Derselbe Hash, derselbe Schluessel --
  // frueher uebersprungen, jetzt nachgetragen.
  check(() => assert.equal(logDecision([], false), "neu"));
  check(() => assert.equal(logDecision([], true), "neu"));
  check(() => assert.equal(logDecision([false], true), "nachtrag"));

  // Zweiter Lauf ohne Kontext: nichts gewonnen, also auch keine zweite Zeile.
  check(() => assert.equal(logDecision([false], false), "vorhanden"));

  // Eine Zeile MIT Kontext wird nie ersetzt, auch nicht durch einen neuen Kontext. Sonst
  // liesse sich neu recherchieren, bis der Befund gefaellt.
  check(() => assert.equal(logDecision([true], true), "vorhanden"));
  check(() => assert.equal(logDecision([true], false), "vorhanden"));
  check(() => assert.equal(logDecision([false, true], true), "vorhanden"));

  const row = (loggedAt: string | undefined, hash: string, marker: string) => ({
    loggedAt,
    season: "2026",
    matchday: 4,
    configHash: hash,
    homeTeam: "Bayern Munich",
    awayTeam: "Schalke 04",
    marker,
  });

  // Die spaetere Zeile gewinnt, unabhaengig von der Reihenfolge in der Datei.
  {
    const early = row("2026-09-18T15:30:00.000Z", "aaaa", "ohne");
    const late = row("2026-09-18T16:15:00.000Z", "aaaa", "mit");
    for (const order of [[early, late], [late, early]]) {
      const { kept, superseded } = latestPerKey(order);
      check(() => assert.equal(kept.length, 1));
      check(() => assert.equal(kept[0].marker, "mit"));
      check(() => assert.equal(superseded, 1));
    }
  }

  // Verschiedene Hashes sind verschiedene Pipelines und ersetzen einander nicht.
  {
    const { kept, superseded } = latestPerKey([
      row("2026-09-18T15:30:00.000Z", "aaaa", "a"),
      row("2026-09-18T16:15:00.000Z", "bbbb", "b"),
    ]);
    check(() => assert.equal(kept.length, 2));
    check(() => assert.equal(superseded, 0));
  }

  // Ohne loggedAt verliert eine Zeile gegen jede mit; untereinander gewinnt die spaetere.
  {
    const { kept } = latestPerKey([row(undefined, "aaaa", "alt"), row("2026-09-18T15:30:00.000Z", "aaaa", "neu")]);
    check(() => assert.equal(kept[0].marker, "neu"));
    const { kept: both } = latestPerKey([row(undefined, "aaaa", "erste"), row(undefined, "aaaa", "zweite")]);
    check(() => assert.equal(both[0].marker, "zweite"));
  }

  // Der Schluessel muss alle fuenf Felder tragen. Faellt eines weg, ersetzen sich Zeilen
  // verschiedener Spieltage oder Konfigurationen gegenseitig.
  {
    const base = row("2026-09-18T15:30:00.000Z", "aaaa", "x");
    const variants = [
      { ...base, season: "2027" },
      { ...base, matchday: 5 },
      { ...base, configHash: "bbbb" },
      { ...base, homeTeam: "Hamburg" },
      { ...base, awayTeam: "Hamburg" },
    ];
    for (const v of variants) check(() => assert.notEqual(logKey(v), logKey(base)));
  }
});

section("Vorwaerts-Log: Alarm und zu spaete Recherche", () => {
  const fx = [
    { homeTeam: "A", awayTeam: "B", date: "2026-09-18T20:30:00", matchday: 4 },
    { homeTeam: "C", awayTeam: "D", date: "2026-09-19T15:30:00", matchday: 4 },
    { homeTeam: "E", awayTeam: "F", date: "2026-09-11T20:30:00", matchday: 3 },
  ];
  const line = (matchday: number, homeTeam: string, awayTeam: string, season = "2026") => ({
    season,
    matchday,
    homeTeam,
    awayTeam,
  });
  const samstagAbend = new Date("2026-09-19T20:00:00Z");

  // Angepfiffen und nicht im Log -> Alarm. Nicht angepfiffen -> kein Alarm.
  check(() => {
    const miss = missingAfterKickoff(fx, [line(4, "C", "D")], "2026", samstagAbend, parseKickoff, []);
    assert.deepEqual(miss.map((m) => `${m.homeTeam}${m.awayTeam}`).sort(), ["AB", "EF"]);
  });
  check(() =>
    assert.equal(missingAfterKickoff(fx, [], "2026", new Date("2026-09-10T00:00:00Z"), parseKickoff, []).length, 0)
  );
  // Eine bekannte Luecke schweigt, aber nur fuer ihre Saison und ihren Spieltag.
  check(() => {
    const gaps = [{ season: "2026", matchday: 3 }];
    const miss = missingAfterKickoff(fx, [line(4, "A", "B"), line(4, "C", "D")], "2026", samstagAbend, parseKickoff, gaps);
    assert.equal(miss.length, 0);
    const andereSaison = missingAfterKickoff(fx, [line(4, "A", "B"), line(4, "C", "D")], "2026", samstagAbend, parseKickoff, [{ season: "2025", matchday: 3 }]);
    assert.equal(andereSaison.length, 1);
  });
  // Zeilen einer anderen Saison zaehlen nicht als Evidenz fuer diese.
  check(() =>
    assert.equal(
      missingAfterKickoff(fx, [line(4, "A", "B", "2025"), line(4, "C", "D"), line(3, "E", "F")], "2026", samstagAbend, parseKickoff, []).length,
      1
    )
  );

  // Der echte Stand am 16.09.2026: ohne Ausnahmen fehlt genau Spieltag 3, mit KNOWN_GAPS
  // nichts. Das Log ist append-only, die Aussage bleibt also wahr.
  check(() => {
    const echteFx = JSON.parse(readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8"));
    const log = readFileSync(join(process.cwd(), "data", "forward_log.jsonl"), "utf-8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l));
    const stichtag = new Date("2026-09-16T12:00:00Z");
    const ohne = missingAfterKickoff(echteFx, log, "2026", stichtag, parseKickoff, []);
    assert.deepEqual([...new Set(ohne.map((m) => m.matchday))], [3]);
    assert.equal(ohne.length, 9);
    assert.equal(missingAfterKickoff(echteFx, log, "2026", stichtag, parseKickoff, KNOWN_GAPS).length, 0);
  });
  check(() => assert.ok(KNOWN_GAPS.every((g) => g.grund.length > 40), "jede bekannte Luecke braucht einen Grund"));
  check(() =>
    assert.ok(KNOWN_RESEARCH_GAPS.every((g) => g.grund.length > 40), "jeder Spieltag ohne Recherche braucht einen Grund")
  );

  // Fehlende Recherche: eine Zeile ohne Kontext ist keine Recherche, eine mit schon.
  const mitKontext = (matchday: number, season = "2026") => ({ season, matchday, llm: { fetchedAt: "2026-09-18T15:30:00Z" } });
  const ohneKontext = (matchday: number) => ({ season: "2026", matchday, llm: null });
  check(() => {
    const miss = missingResearchAfterKickoff(fx, [ohneKontext(4), mitKontext(3)], "2026", samstagAbend, parseKickoff, []);
    assert.deepEqual(miss, [{ matchday: 4, firstKickoff: "2026-09-18T20:30:00" }], "nur llm: null zaehlt nicht");
  });
  check(() =>
    assert.equal(
      missingResearchAfterKickoff(fx, [ohneKontext(4), mitKontext(4), mitKontext(3)], "2026", samstagAbend, parseKickoff, []).length,
      0,
      "eine Zeile mit Kontext genuegt fuer den Spieltag"
    )
  );
  // Vor dem ersten Anpfiff kein Alarm, auch wenn noch nichts recherchiert ist.
  check(() =>
    assert.deepEqual(
      missingResearchAfterKickoff(fx, [], "2026", new Date("2026-09-18T18:00:00Z"), parseKickoff, []).map((m) => m.matchday),
      [3]
    )
  );
  // Eine Recherche aus einer anderen Saison zaehlt nicht.
  check(() =>
    assert.equal(missingResearchAfterKickoff(fx, [mitKontext(4, "2025"), mitKontext(3)], "2026", samstagAbend, parseKickoff, []).length, 1)
  );

  // Der echte Stand am 18.11.2026: ohne Ausnahmen fehlen Spieltag 3 (gar keine Zeile) und 5
  // bis 9 (nur Basismodell). Mit den bekannten Luecken schweigt der Alarm.
  check(() => {
    const echteFx = JSON.parse(readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8"));
    const log = readFileSync(join(process.cwd(), "data", "forward_log.jsonl"), "utf-8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l));
    const stichtag = new Date("2026-11-18T12:00:00Z");
    const ohne = missingResearchAfterKickoff(echteFx, log, "2026", stichtag, parseKickoff, []);
    assert.deepEqual(ohne.map((m) => m.matchday), [3, 5, 6, 7, 8, 9]);
    assert.equal(missingResearchAfterKickoff(echteFx, log, "2026", stichtag, parseKickoff).length, 0);
  });

  // Zu spaete Recherche, gemessen am Anpfiff der jeweiligen Partie.
  const anpfiff = new Date("2026-09-04T18:30:00Z");
  const vorher = (n: number) => new Date(anpfiff.getTime() - n * 60000).toISOString();
  check(() => assert.equal(researchTooLate(anpfiff, vorher(31), HARD_FLOOR_MINUTES), true));
  check(() => assert.equal(researchTooLate(anpfiff, vorher(89), HARD_FLOOR_MINUTES), true));
  check(() => assert.equal(researchTooLate(anpfiff, vorher(90), HARD_FLOOR_MINUTES), false));
  check(() => assert.equal(researchTooLate(anpfiff, "kein Datum", HARD_FLOOR_MINUTES), false));

  // Im echten Log genau diese Zeilen. Kommt eine dazu, hat die Untergrenze versagt -- das
  // soll hier auffallen.
  //
  // Spieltag 2: die Freitagspartie, von Hand nachgeholt.
  // Spieltag 4 (Bayern-Union, Anpfiff 18:30 UTC), aufgefallen am 18.11.2026: fetchedAt
  // 17:00:56 UTC, also 89,1 Minuten vor Anpfiff. Die Untergrenze hat trotzdem gegriffen:
  // decideResearch haette ab 17:00:00 abgelehnt, entschieden wurde also vorher. fetchedAt
  // stempelt erst NACH der Recherche, und die dauerte knapp eine Minute. Informationslage
  // unveraendert (Aufstellungen erscheinen 60 bis 75 Minuten vorher). Die Entscheidung mit
  // einem Puffer fuer die Recherchedauer zu treffen, waere eine Aenderung am eingefrorenen
  // Recherchefenster -- erst zur naechsten Saison.
  check(() => {
    const log = readFileSync(join(process.cwd(), "data", "forward_log.jsonl"), "utf-8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l));
    const zuSpaet = log.filter(
      (e) => e.llm?.fetchedAt && researchTooLate(parseKickoff(e.kickoff), e.llm.fetchedAt, HARD_FLOOR_MINUTES)
    );
    assert.deepEqual(
      zuSpaet.map((e) => `${e.matchday}|${e.kickoff}`),
      ["2|2026-09-04T20:30:00", "4|2026-09-18T20:30:00"]
    );
  });
});

// Lebt der Taktgeber? Die Pruefung sieht die Ursache statt des Schadens (src/data/taktgeber.ts).
// Geprueft wird, woran ein Taktgeber-Lauf erkannt wird, wann sie anschlaegt, und dass
// spielkontext.yml den Titel wirklich setzt -- fehlte er, waere die Pruefung fuer immer rot,
// obwohl der Taktgeber laeuft.
section("Taktgeber lebt", () => {
  const lauf = (event: string, grund: string, created_at: string): WorkflowRunSummary => ({
    event,
    display_title: `Spielkontext (${grund})`,
    created_at,
  });
  const jetzt = new Date("2026-11-26T12:00:00Z");
  const vor = (stunden: number) => new Date(jetzt.getTime() - stunden * 3600000).toISOString();

  check(() => assert.equal(isTaktgeberRun(lauf("workflow_dispatch", "taktgeber", vor(1))), true));
  check(() => assert.equal(isTaktgeberRun(lauf("workflow_dispatch", "manuell", vor(1))), false, "der Knopf auf der Seite"));
  check(() => assert.equal(isTaktgeberRun(lauf("schedule", "planmaessig", vor(1))), false, "GitHubs Zeitplan"));
  check(() => assert.equal(isTaktgeberRun(lauf("schedule", "taktgeber", vor(1))), false, "nur workflow_dispatch zaehlt"));
  check(() =>
    assert.equal(
      isTaktgeberRun({ event: "workflow_dispatch", display_title: "Spielkontext", created_at: vor(1) }),
      false,
      "Laeufe von vor dem run-name tragen keinen Grund im Titel"
    )
  );
  check(() => assert.equal(TAKTGEBER_TICKS_PRO_TAG, 44, "viertelstuendlich von 8 bis 18 Uhr UTC"));

  // Der Stand vom 24.11.2026: nur GitHubs Zeitplan und ein Knopfdruck, kein Taktgeber.
  check(() => {
    const b = taktgeberBefund(
      [
        lauf("schedule", "planmaessig", vor(3)),
        lauf("schedule", "planmaessig", vor(9)),
        lauf("workflow_dispatch", "manuell", vor(5)),
      ],
      jetzt
    );
    assert.equal(b.status, "stumm");
    assert.equal(b.taktgeber, 0);
    assert.equal(b.andereDispatch, 1);
    assert.equal(b.juengster, null);
  });
  check(() => assert.equal(taktgeberBefund([], jetzt).status, "stumm"));

  // Ein voller Tag lebt; die Grenze zu "duenn" liegt bei der Haelfte der erwarteten Ticks.
  const ticks = (n: number) =>
    Array.from({ length: n }, (_, i) => lauf("workflow_dispatch", "taktgeber", vor(0.25 + i * 0.25)));
  check(() => assert.equal(taktgeberBefund(ticks(44), jetzt).status, "lebt"));
  check(() => assert.equal(taktgeberBefund(ticks(22), jetzt).status, "lebt"));
  check(() => assert.equal(taktgeberBefund(ticks(21), jetzt).status, "duenn"));
  check(() => assert.equal(taktgeberBefund(ticks(1), jetzt).status, "duenn", "ein Lauf ist kein Alarm"));
  check(() => assert.equal(taktgeberBefund(ticks(3), jetzt).juengster, vor(0.25)));

  // Aelter als 24 Stunden zaehlt nicht, auch nicht knapp.
  check(() =>
    assert.equal(taktgeberBefund([lauf("workflow_dispatch", "taktgeber", vor(24.01))], jetzt).status, "stumm")
  );
  check(() =>
    assert.equal(taktgeberBefund([lauf("workflow_dispatch", "taktgeber", vor(23.99))], jetzt).status, "duenn")
  );

  // Der Titel in spielkontext.yml: mit grund=taktgeber wird er als Taktgeber-Lauf erkannt,
  // mit jedem anderen Grund nicht.
  check(() => {
    const yml = readFileSync(join(process.cwd(), ".github", "workflows", "spielkontext.yml"), "utf-8");
    const m = yml.match(/^run-name:\s*(.+)$/m);
    assert.ok(m, "spielkontext.yml setzt keinen run-name -- die Taktgeber-Pruefung waere fuer immer rot");
    const ausdruck = "${{ inputs.grund || 'planmaessig' }}";
    assert.ok(m[1].includes(ausdruck), `run-name ohne ${ausdruck}`);
    const titel = (grund: string) => m[1].replace(ausdruck, grund).trim();
    assert.equal(isTaktgeberRun({ event: "workflow_dispatch", display_title: titel("taktgeber"), created_at: vor(1) }), true);
    assert.equal(isTaktgeberRun({ event: "workflow_dispatch", display_title: titel("manuell"), created_at: vor(1) }), false);
  });
});
