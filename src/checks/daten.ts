// Ergebnisse, xG und Quoten: Quellen, Luecken, Zusammenfuehrung.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse as parseCsv } from "csv-parse/sync";
import { withholdResults, writeCsvMerged } from "../data/refreshResults";
import type { ProbeResult, ProbeScenario } from "../scripts/refreshProbe";
import {
  ALARM_LATEST_DAYS,
  MATCH_DURATION_HOURS,
  REACTION_HOURS,
  alarmFor,
  firstKickoffsOf,
  openResults,
  pairOf,
} from "../data/datenstand";
import { fillFromFootballData, footballDataXgOf } from "../data/footballDataXg";
import { xgCoverageGaps, xgDuplicatePairings } from "../data/xgCoverage";
import {
  fillFromNachtrag,
  missingXgMatches,
  nachtragAnleitung,
  nachtragTemplate,
  parseXgNachtrag,
  readXgNachtrag,
  unknownNachtragPairings,
} from "../data/xgNachtrag";
import { mergeMarketRows } from "../data/refreshMarketOdds";
import {
  FOTMOB_TO_UNDERSTAT,
  mergeFallbackXg,
  toUnderstatDate,
  toUnderstatName,
  type XgMatch,
} from "../data/fotmobXg";
import { loadAllMatches, deriveSeasonFromDate } from "../data/loadMatches";
import { parseKickoff } from "../data/kickoff";
import { DATA_FILES } from "../data/dataFiles";
import { OUR_NAME_TO_UNDERSTAT } from "../data/understatTeamNames";
import { check, section } from "./harness";

section("FotMob fuellt xG-Luecken, ohne Understat anzufassen", () => {
  const understat = (date: string, home: string, away: string, hx: number, ax: number): XgMatch => ({
    season: "2026", date, homeTeam: home, awayTeam: away, homeGoals: 1, awayGoals: 1, homeXG: hx, awayXG: ax,
  });
  const existing = [
    understat("2026-11-01 14:30:00", "Bayern Munich", "Werder Bremen", 2.9, 0.7),
    understat("2026-10-25 16:30:00", "FC Cologne", "Mainz 05", 1.4, 1.1),
  ];
  const fallback: XgMatch[] = [
    // Dasselbe Spiel wie oben, andere Werte: der Understat-Eintrag muss gewinnen.
    { ...understat("2026-11-01 14:30:00", "Bayern Munich", "Werder Bremen", 2.5, 0.6), source: "fotmob" },
    { ...understat("2026-11-08 18:30:00", "Hoffenheim", "Schalke 04", 2.23, 2.6), source: "fotmob" },
  ];
  const merged = mergeFallbackXg(existing, fallback);

  check(() => assert.equal(merged.length, 3, "zwei bestehende plus ein neues Spiel"));
  check(() =>
    assert.equal(
      merged.find((m) => m.homeTeam === "Bayern Munich")?.homeXG,
      2.9,
      "bestehender Understat-Wert bleibt, FotMob ueberschreibt nichts"
    )
  );
  check(() =>
    assert.deepEqual(
      merged.map((m) => m.date),
      ["2026-10-25 16:30:00", "2026-11-01 14:30:00", "2026-11-08 18:30:00"],
      "chronologisch sortiert -- buildXgIndex verlaesst sich auf die Reihenfolge"
    )
  );
  check(() => assert.equal(merged[merged.length - 1]?.source, "fotmob", "Lueckenfueller sind markiert"));

  check(() => assert.equal(toUnderstatName("Bayern München"), "Bayern Munich"));
  check(() => assert.equal(toUnderstatName("1. FC Köln"), "FC Cologne"));
  check(() => assert.equal(toUnderstatName("RB Leipzig"), "RasenBallsport Leipzig"));
  check(() => assert.equal(toUnderstatName("Elversberg"), "Elversberg", "gleiche Schreibweise geht 1:1 durch"));
  check(() =>
    assert.throws(() => toUnderstatName("Phantasia 09"), /FOTMOB_TO_UNDERSTAT/, "unbekannter Name laeuft laut auf")
  );
  // Jede Zuordnung muss auf einen Namen zeigen, den computeXgForm auch nachschlaegt.
  const understatNames = new Set(Object.values(OUR_NAME_TO_UNDERSTAT));
  for (const [fotmob, mapped] of Object.entries(FOTMOB_TO_UNDERSTAT)) {
    check(() => assert.ok(understatNames.has(mapped), `${fotmob} -> "${mapped}" ist kein Understat-Name`));
  }

  check(() => assert.equal(toUnderstatDate("2026-11-08T18:30:00Z"), "2026-11-08 18:30:00"));
  check(() => assert.equal(toUnderstatDate("2026-11-08T18:30:00.000Z"), "2026-11-08 18:30:00"));
});

section("xG-Feed deckt die Ergebnis-CSV", () => {
  // VERBESSERUNGEN.md, Punkt 2: fehlt einem Team ein Spiel dieser Saison im xG-Feed, zieht
  // die eingefrorene Formkurve ein Spiel der Vorsaison ins Fenster. refreshSeasonData laesst
  // so ein Ergebnis deshalb nicht ins Repo; hier wird geprueft, dass die Erkennung stimmt und
  // dass der echte Datenstand sauber ist.
  const bayern = "Bayern Munich";
  const koeln = "FC Koln";
  const bayernXg = OUR_NAME_TO_UNDERSTAT[bayern];
  const koelnXg = OUR_NAME_TO_UNDERSTAT[koeln];
  check(() => assert.ok(bayernXg && koelnXg, "Testteams haben eine Understat-Zuordnung"));
  const row = (season: string, home: string, away: string) => ({ season, homeTeam: home, awayTeam: away });

  const results = [row("2026", bayern, koeln), row("2026", koeln, bayern), row("2025", bayern, koeln)];
  const complete = [row("2026", bayernXg, koelnXg), row("2026", koelnXg, bayernXg), row("2025", bayernXg, koelnXg)];

  check(() => assert.deepEqual(xgCoverageGaps("2026", results, complete), [], "vollstaendig: keine Luecke"));
  check(() =>
    assert.deepEqual(
      xgCoverageGaps("2026", results, complete.slice(1)),
      [
        { team: bayern, xgName: bayernXg, results: 2, xg: 1 },
        { team: koeln, xgName: koelnXg, results: 2, xg: 1 },
      ],
      "ein fehlendes Spiel trifft beide Teams"
    )
  );
  check(() =>
    assert.deepEqual(
      xgCoverageGaps("2026", results.slice(0, 1), complete),
      [],
      "Feed weiter als die CSV ist harmlos -- das Fenster bleibt in der Saison"
    )
  );
  check(() =>
    assert.deepEqual(
      xgCoverageGaps("2026", results, [...complete.slice(0, 2)]),
      [],
      "die Vorsaison zaehlt nicht mit"
    )
  );
  check(() =>
    assert.deepEqual(
      xgCoverageGaps("2026", [row("2026", "Phantasia 09", bayern)], [row("2026", bayernXg, "X")]),
      [],
      "Team ohne Zuordnung bleibt aussen vor (Form 0, nicht verschoben)"
    )
  );

  check(() => assert.deepEqual(xgDuplicatePairings("2026", complete), [], "Hin- und Rueckspiel sind kein Duplikat"));
  check(() =>
    assert.deepEqual(
      xgDuplicatePairings("2026", [...complete, row("2026", bayernXg, koelnXg), row("2025", koelnXg, bayernXg)]),
      [`${bayernXg} - ${koelnXg}`],
      "dieselbe Paarung zweimal in einer Saison ist ein Duplikat, die Vorsaison nicht"
    )
  );

  // Echter Stand. Schlaegt das an, steht ein halber Datenstand im Repo.
  const xgRows = JSON.parse(readFileSync(join(process.cwd(), "data", "xg_bundesliga.json"), "utf-8")) as XgMatch[];
  const realResults = loadAllMatches();
  const season = deriveSeasonFromDate(new Date());
  check(() =>
    assert.deepEqual(
      xgCoverageGaps(season, realResults, xgRows),
      [],
      `xG-Feed fuehrt nicht alle Spiele der Saison ${season} -- npm run refresh`
    )
  );
  check(() => assert.deepEqual(xgDuplicatePairings(season, xgRows), [], "doppelte Paarung im echten xG-Feed"));
  // Gegenprobe am echten Stand: das letzte Bayern-Spiel aus dem Feed genommen, genau der
  // Zustand aus Punkt 2 (nachgestellt am 10.09.2026). Die Erkennung muss ihn sehen.
  let lastBayern = -1;
  xgRows.forEach((m, i) => {
    if (m.season === season && (m.homeTeam === bayernXg || m.awayTeam === bayernXg)) lastBayern = i;
  });
  if (lastBayern >= 0) {
    const lagging = xgRows.filter((_, i) => i !== lastBayern);
    check(() =>
      assert.ok(
        xgCoverageGaps(season, realResults, lagging).some((g) => g.team === bayern && g.xg === g.results - 1),
        "ein haengender Feed am echten Stand wird erkannt"
      )
    );
    // Dieselbe Gegenprobe je Partie: genau dieses eine Spiel muss als fehlend erscheinen.
    check(() =>
      assert.equal(
        missingXgMatches(season, realResults, lagging).length,
        1,
        "der Abgleich je Partie findet genau das herausgenommene Spiel"
      )
    );
  }
  check(() =>
    assert.deepEqual(missingXgMatches(season, realResults, xgRows), [], "echter Stand: keine Partie ohne xG")
  );
});

// data/xg_nachtrag.json (src/data/xgNachtrag.ts). Anlass: ab dem 02.12.2026 lieferten weder
// Understat noch FotMob, und Spieltag 12 kam nicht ins Repo. Geprueft wird, dass ein
// eingetragener Wert genau dort landet, wo er hingehoert, und dass ein Tippfehler laut wird
// statt still eine falsche Formkurve zu erzeugen.
section("xG von Hand nachtragen", () => {
  const res = (home: string, away: string, hg: number, ag: number, season = "2026") => ({
    season,
    homeTeam: home,
    awayTeam: away,
    homeGoals: hg,
    awayGoals: ag,
  });
  const feed = (home: string, away: string, season = "2026") => ({
    season,
    homeTeam: OUR_NAME_TO_UNDERSTAT[home],
    awayTeam: OUR_NAME_TO_UNDERSTAT[away],
  });
  const results = [
    res("Bayern Munich", "Paderborn", 4, 0),
    res("RB Leipzig", "Mainz", 2, 1),
    res("Bayern Munich", "Paderborn", 3, 1, "2025"),
  ];
  const xgFeed = [feed("RB Leipzig", "Mainz"), feed("Bayern Munich", "Paderborn", "2025")];

  const missing = missingXgMatches("2026", results, xgFeed);
  check(() =>
    assert.deepEqual(
      missing,
      [{ homeTeam: "Bayern Munich", awayTeam: "Paderborn", homeGoals: 4, awayGoals: 0 }],
      "es fehlt genau die Partie dieser Saison -- dieselbe Paarung der Vorsaison zaehlt nicht"
    )
  );
  check(() =>
    assert.deepEqual(
      missingXgMatches("2026", results, [...xgFeed, feed("Bayern Munich", "Paderborn")]),
      [],
      "vollstaendig: nichts fehlt"
    )
  );
  check(() =>
    assert.deepEqual(
      missingXgMatches("2026", [res("Phantasia 09", "Bayern Munich", 1, 1)], []),
      [],
      "Team ohne Zuordnung: keine Luecke, wie in xgCoverageGaps"
    )
  );

  const fixtures = [
    { homeTeam: "Bayern Munich", awayTeam: "Paderborn", date: "2026-12-04T20:30:00", matchday: 12 },
    { homeTeam: "RB Leipzig", awayTeam: "Mainz", date: "2026-12-05T15:30:00", matchday: 12 },
  ];
  const datei = (eintraege: unknown[]) => JSON.stringify({ hinweis: "Test", eintraege });
  const eintrag = (homeXG: unknown, awayXG: unknown, extra: Record<string, unknown> = {}) => ({
    season: "2026",
    matchday: 12,
    homeTeam: "Bayern Munich",
    awayTeam: "Paderborn",
    homeXG,
    awayXG,
    quelle: "",
    ...extra,
  });

  // Eingetragen: ein Feed-Eintrag mit Understat-Namen, Anstoss in UTC und den Toren der CSV.
  {
    const { filled, open } = fillFromNachtrag(
      "2026",
      parseXgNachtrag(datei([eintrag(2.85, 0.41)])),
      missing,
      fixtures
    );
    check(() => assert.equal(open.length, 0, "eingetragene Partie ist nicht mehr offen"));
    check(() =>
      assert.deepEqual(
        filled,
        [
          {
            season: "2026",
            date: "2026-12-04 19:30:00",
            homeTeam: "Bayern Munich",
            awayTeam: "Paderborn",
            homeGoals: 4,
            awayGoals: 0,
            homeXG: 2.85,
            awayXG: 0.41,
            source: "nachtrag",
          },
        ],
        "20:30 Berliner Winterzeit ist 19:30 UTC, wie bei Understat; Tore aus der CSV, markiert als Nachtrag"
      )
    );
  }
  {
    const { filled, open } = fillFromNachtrag(
      "2026",
      parseXgNachtrag(datei([eintrag(null, null)])),
      missing,
      fixtures
    );
    check(() => assert.equal(filled.length, 0, "null wird nicht als 0 gelesen"));
    check(() => assert.equal(open.length, 1, "null heisst: noch offen"));
  }
  {
    const { filled } = fillFromNachtrag(
      "2026",
      parseXgNachtrag(datei([eintrag(1.1, 0.9, { season: "2025" })])),
      missing,
      fixtures
    );
    check(() =>
      assert.equal(filled.length, 0, "ein Eintrag der Vorsaison fuellt nicht dieselbe Paarung dieser Saison")
    );
  }
  check(() =>
    assert.throws(
      () => fillFromNachtrag("2026", parseXgNachtrag(datei([eintrag(1.1, 0.9)])), missing, []),
      /fixtures\.json/,
      "ohne Anstosszeit kein Einsortieren"
    )
  );

  // Tippfehler werden laut, mit Eintrag und Feld.
  check(() => assert.throws(() => parseXgNachtrag(datei([eintrag(1.2, null)])), /nur einer der beiden/));
  check(() => assert.throws(() => parseXgNachtrag(datei([eintrag("1,23", 0.4)])), /kein xG-Wert/, "Komma statt Punkt"));
  check(() => assert.throws(() => parseXgNachtrag(datei([eintrag(123, 0.4)])), /kein xG-Wert/, "verrutschter Dezimalpunkt"));
  check(() => assert.throws(() => parseXgNachtrag(datei([eintrag(-0.1, 0.4)])), /kein xG-Wert/, "negativ"));
  check(() =>
    assert.throws(
      () => parseXgNachtrag(datei([eintrag(1, 1, { homeTeam: "FC Bayern München" })])),
      /kein bekannter Teamname/,
      "Namen wie in fixtures.json, nicht die offiziellen"
    )
  );
  check(() => assert.throws(() => parseXgNachtrag(datei([eintrag(1, 1), eintrag(2, 2)])), /zweimal/));
  check(() => assert.throws(() => parseXgNachtrag('{"eintraege": [ {"season": "2026"} '), /kein gueltiges JSON/));
  check(() => assert.throws(() => parseXgNachtrag("[]"), /"eintraege"/));
  check(() => assert.throws(() => parseXgNachtrag(datei([eintrag(1, 1, { season: "26/27" })])), /Startjahr/));

  // Die Vorlage aus der Fehlermeldung laesst sich unveraendert einfuegen und bleibt offen.
  const ausVorlage = parseXgNachtrag(`{"eintraege": [\n${nachtragTemplate("2026", missing, fixtures)}\n]}`);
  check(() =>
    assert.deepEqual(
      ausVorlage.map((e) => [e.season, e.matchday, e.homeTeam, e.awayTeam, e.homeXG, e.awayXG]),
      [["2026", 12, "Bayern Munich", "Paderborn", null, null]],
      "die Vorlage ist gueltiges JSON mit Spieltag und null"
    )
  );

  check(() =>
    assert.deepEqual(
      unknownNachtragPairings(
        "2026",
        parseXgNachtrag(datei([eintrag(1, 1, { homeTeam: "Paderborn", awayTeam: "Bayern Munich" })])),
        fixtures
      ).map((e) => e.homeTeam),
      ["Paderborn"],
      "Heim und Gast vertauscht wird erkannt"
    )
  );

  // Echter Stand: die Datei im Repo ist lesbar, und jeder Eintrag der laufenden Saison nennt
  // eine Partie aus dem Spielplan. Ein Tippfehler faellt damit bei npm test auf, nicht erst
  // im naechsten Ergebnislauf, der die Datei braucht.
  const echt = readXgNachtrag(join(process.cwd(), "data"));
  const echteFixtures = JSON.parse(readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8"));
  check(() =>
    assert.deepEqual(
      unknownNachtragPairings(deriveSeasonFromDate(new Date()), echt, echteFixtures).map(
        (e) => `${e.homeTeam} - ${e.awayTeam}`
      ),
      [],
      "data/xg_nachtrag.json nennt eine Paarung, die es im Spielplan nicht gibt"
    )
  );

  // Die Anleitung im Alarm: steht eine Partie schon mit null in der Datei, ist nur noch
  // auszufuellen; eine zweite Zeile fuer sie waere ein Fehler ("steht zweimal in der Datei").
  const leipzig = { homeTeam: "RB Leipzig", awayTeam: "Mainz" };
  const anleitung = nachtragAnleitung(
    "2026",
    [...missing, leipzig],
    parseXgNachtrag(datei([eintrag(null, null)])),
    fixtures
  ).join("\n");
  check(() => assert.match(anleitung, /nur noch null durch die Zahlen ersetzen: Bayern Munich - Paderborn\./));
  check(() => assert.ok(anleitung.includes(nachtragTemplate("2026", [leipzig], fixtures)), "Vorlage fuer die uebrige"));
  check(() =>
    assert.ok(!anleitung.includes(nachtragTemplate("2026", missing, fixtures)), "keine zweite Zeile fuer die vorhandene")
  );
  check(() =>
    assert.doesNotMatch(anleitung, /Heim und Gast vertauscht/, "ohne vertauschte Paarung kein Hinweis darauf")
  );
});

// xG aus den Spalten HxG und AxG (src/data/footballDataXg.ts). Seit dem 27.12.2026 der
// automatische Ersatz fuer Understat. Geprueft wird vor allem, dass ein leeres oder kaputtes
// Feld als "fehlt" zaehlt und nicht als 0: eine Null waere ein Spiel ohne jede Chance und zoege
// die Formkurve herunter, ohne dass etwas rot wird.
section("xG aus football-data", () => {
  const xg = (HxG: string | undefined, AxG: string | undefined) =>
    footballDataXgOf({ HomeTeam: "Mainz", ...(HxG === undefined ? {} : { HxG }), ...(AxG === undefined ? {} : { AxG }) });
  check(() => assert.deepEqual(xg("4.06", "0.78"), [4.06, 0.78]));
  check(() => assert.deepEqual(xg("0", "6.23"), [0, 6.23], "eine Mannschaft ohne Torschuss gibt es"));
  check(() => assert.equal(xg("0", "0"), null, "null zu null ist ein Platzhalter, kein Spiel"));
  check(() => assert.equal(xg("", ""), null, "leer heisst: noch nicht da"));
  check(() => assert.equal(xg("  ", "1.2"), null, "Leerzeichen sind keine 0"));
  check(() => assert.equal(xg("1.2", ""), null, "ein halbes Paar zaehlt nicht"));
  check(() => assert.equal(xg(undefined, undefined), null, "Spalten fehlen ganz, wie in jeder frueheren Saison"));
  check(() => assert.equal(xg("n/a", "1.2"), null));
  check(() => assert.equal(xg("-0.3", "1.2"), null));
  check(() => assert.equal(xg("123", "1.2"), null, "verrutschter Dezimalpunkt"));

  const fixtures = [
    { homeTeam: "FC Koln", awayTeam: "RB Leipzig", date: "2026-12-12T15:30:00", matchday: 13 },
    { homeTeam: "Mainz", awayTeam: "Freiburg", date: "2026-12-13T15:30:00", matchday: 13 },
  ];
  const missing = [
    { homeTeam: "FC Koln", awayTeam: "RB Leipzig", homeGoals: 1, awayGoals: 2 },
    { homeTeam: "Mainz", awayTeam: "Freiburg", homeGoals: 0, awayGoals: 0 },
  ];
  const { filled, open } = fillFromFootballData(
    "2026",
    [
      // Andere Tore und ein anderer Tag als bei uns: die Paarung entscheidet, und Tore und
      // Anstosszeit kommen aus Ergebnis-CSV und Spielplan.
      { Date: "13/12/2026", HomeTeam: "FC Koln", AwayTeam: "RB Leipzig", FTHG: "9", FTAG: "9", HxG: "0.9", AxG: "1.75" },
      { Date: "13/12/2026", HomeTeam: "Mainz", AwayTeam: "Freiburg", FTHG: "0", FTAG: "0", HxG: "", AxG: "" },
      { Date: "20/04/2027", HomeTeam: "Freiburg", AwayTeam: "Mainz", FTHG: "1", FTAG: "1", HxG: "1.1", AxG: "1.3" },
    ],
    missing,
    fixtures
  );
  check(() =>
    assert.deepEqual(filled, [
      {
        season: "2026",
        date: "2026-12-12 14:30:00",
        homeTeam: OUR_NAME_TO_UNDERSTAT["FC Koln"],
        awayTeam: OUR_NAME_TO_UNDERSTAT["RB Leipzig"],
        homeGoals: 1,
        awayGoals: 2,
        homeXG: 0.9,
        awayXG: 1.75,
        source: "football-data",
      },
    ])
  );
  check(() => assert.deepEqual(open, [missing[1]], "leeres xG bleibt offen, und das Rueckspiel fuellt nicht das Hinspiel"));

  // Echter Stand: gehoert HxG wirklich zur Heimmannschaft? Vertauschte Spalten fielen sonst
  // nirgends auf. Verglichen wird mit dem Feed, der ueberwiegend aus anderen Quellen stammt.
  const season = deriveSeasonFromDate(new Date());
  const feed = new Map(
    (JSON.parse(readFileSync(join(process.cwd(), "data", "xg_bundesliga.json"), "utf-8")) as XgMatch[])
      .filter((m) => m.season === season && m.source !== "football-data")
      .map((m) => [`${m.homeTeam}|${m.awayTeam}`, m])
  );
  const suffix = `${season.slice(2)}${String(Number(season) + 1).slice(2)}`;
  let same = 0;
  let swapped = 0;
  let compared = 0;
  if (DATA_FILES.some((f) => f.name === `D1_${suffix}.csv`)) {
    const rows: Record<string, string>[] = parseCsv(
      readFileSync(join(process.cwd(), "data", `D1_${suffix}.csv`), "utf-8"),
      { columns: true, skip_empty_lines: true, bom: true }
    );
    for (const row of rows) {
      const pair = footballDataXgOf(row);
      const m = feed.get(`${OUR_NAME_TO_UNDERSTAT[row.HomeTeam]}|${OUR_NAME_TO_UNDERSTAT[row.AwayTeam]}`);
      if (!pair || !m) continue;
      compared++;
      same += Math.abs(pair[0] - m.homeXG) + Math.abs(pair[1] - m.awayXG);
      swapped += Math.abs(pair[1] - m.homeXG) + Math.abs(pair[0] - m.awayXG);
    }
  }
  if (compared >= 20) {
    check(() =>
      assert.ok(
        same < swapped / 2,
        `HxG/AxG passen nicht zum Feed: Abweichung ${same.toFixed(1)} gegen ${swapped.toFixed(1)} vertauscht (${compared} Spiele)`
      )
    );
  }
});

// Der ganze Abruf, gegen nachgestellte Quellen (refreshProbe.ts). Bis zum 27.12.2026 brach er ab,
// sobald einer Partie das xG fehlte; seitdem haelt er genau diese Partie zurueck. Das ist der
// Schritt, der die echten Datendateien schreibt, deshalb hier der Durchlauf und nicht nur die
// Einzelteile.
section("Ergebnisse ohne xG bleiben draussen", () => {
  const HEADER = "Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR,HxG,AxG,AvgCH";
  // Zwei Partien im Bestand, zwei neue. Alle vier sind bei OpenLigaDB beendet.
  const bayern = "D1,28/08/2026,Bayern Munich,Stuttgart,5,1,H,4.06,0.78,1.20";
  const dortmund = "D1,29/08/2026,Dortmund,Mainz,2,0,H,1.90,0.60,1.55";
  const stuttgart = "D1,04/09/2026,Stuttgart,Dortmund,1,1,D,1.31,1.42,2.40";
  const mainz = "D1,05/09/2026,Mainz,Bayern Munich,0,3,A,0.44,2.95,7.10";
  const csv = (...rows: string[]) => `${[HEADER, ...rows].join("\n")}\n`;
  const ohneXg = (row: string) => row.split(",").map((v, i) => (i === 7 || i === 8 ? "" : v)).join(",");

  const partien: [string, string, string, string, [number, number], [number, number]][] = [
    ["Bayern Munich", "Stuttgart", "2026-08-28T20:30:00", "2026-08-28 18:30:00", [5, 1], [3.9, 0.7]],
    ["Dortmund", "Mainz", "2026-08-29T15:30:00", "2026-08-29 13:30:00", [2, 0], [1.8, 0.5]],
    ["Stuttgart", "Dortmund", "2026-09-04T20:30:00", "2026-09-04 18:30:00", [1, 1], [1.2, 1.5]],
    ["Mainz", "Bayern Munich", "2026-09-05T15:30:00", "2026-09-05 13:30:00", [0, 3], [0.4, 3.1]],
  ];
  const fixtures = partien.map(([homeTeam, awayTeam, date], i) => ({ homeTeam, awayTeam, date, matchday: i < 2 ? 1 : 2 }));
  type UnderstatMatch = Extract<ProbeScenario["understat"], unknown[]>[number] & { xg: [number, number] };
  const understat = partien.map(([h, a, , date, goals, xg]): UnderstatMatch => ({
    homeTeam: OUR_NAME_TO_UNDERSTAT[h],
    awayTeam: OUR_NAME_TO_UNDERSTAT[a],
    date,
    goals,
    xg,
  }));
  const feed: XgMatch[] = understat.slice(0, 2).map((m) => ({
    season: "2026",
    date: m.date,
    homeTeam: m.homeTeam,
    awayTeam: m.awayTeam,
    homeGoals: m.goals[0],
    awayGoals: m.goals[1],
    homeXG: m.xg[0],
    awayXG: m.xg[1],
  }));
  const basis: ProbeScenario = {
    csv: csv(bayern, dortmund),
    xg: feed,
    fixtures,
    nachtrag: [],
    openLiga: partien.map(([homeTeam, awayTeam, , utc, goals]) => ({
      homeTeam,
      awayTeam,
      kickoff: `${utc.replace(" ", "T")}Z`,
      goals,
    })),
    understat: null,
    footballData: csv(bayern, dortmund, stuttgart, mainz),
  };
  const nachtragMainz = { season: "2026", homeTeam: "Mainz", awayTeam: "Bayern Munich", homeXG: 0.51, awayXG: 2.88 };

  const szenarien: Record<string, Partial<ProbeScenario>> = {
    vollstaendig: {},
    eineFehlt: { footballData: csv(bayern, dortmund, stuttgart) },
    zeileOhneXg: { footballData: csv(bayern, dortmund, stuttgart, ohneXg(mainz)) },
    footballDataWeg: { footballData: null },
    vonHand: { nachtrag: [nachtragMainz] },
    understatZurueck: { understat },
    understatHinktNach: { understat: understat.slice(0, 2), footballData: csv(bayern, dortmund, stuttgart) },
    understatNurTeilweise: { understat: understat.slice(0, 1), footballData: null },
    understatOhneXg: { understat: understat.map((m, i) => (i === 3 ? { ...m, xg: null } : m)) },
    understatOhneListe: { understat: "ohneListe" },
    bestandOhneXg: { csv: csv(bayern, ohneXg(dortmund)), xg: feed.slice(0, 1), footballData: null },
    ohneErgebnisse: { openLiga: null, understat },
  };

  const dir = mkdtempSync(join(tmpdir(), "tippki-probe-"));
  const lauf: Record<string, ProbeResult> = {};
  try {
    const child = spawnSync(
      process.execPath,
      [...process.execArgv, join(process.cwd(), "src", "scripts", "refreshProbe.ts")],
      {
        cwd: dir,
        input: JSON.stringify(Object.values(szenarien).map((s) => ({ ...basis, ...s }))),
        encoding: "utf-8",
        maxBuffer: 16 * 1024 * 1024,
      }
    );
    check(() => assert.equal(child.status, 0, `refreshProbe abgebrochen: ${child.stderr}`));
    const results: ProbeResult[] = child.status === 0 ? JSON.parse(child.stdout) : [];
    Object.keys(szenarien).forEach((name, i) => (lauf[name] = results[i]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (!lauf.vollstaendig) return;

  const paarungen = (text: string) =>
    (parseCsv(text, { columns: true, skip_empty_lines: true }) as Record<string, string>[]).map((r) => r.HomeTeam);
  const offen = (r: ProbeResult) => r.summary?.held.map((m) => m.homeTeam);

  // football-data hat alles: beide neuen Partien kommen herein, mit Quote und xG.
  {
    const r = lauf.vollstaendig;
    check(() => assert.equal(r.error, undefined));
    check(() => assert.deepEqual(r.summary?.xgFilled, { nachtrag: 0, footballData: 2, fotmob: 0 }));
    check(() => assert.deepEqual(offen(r), []));
    check(() => assert.deepEqual([r.summary?.resultsCount, r.summary?.xgCount, r.summary?.oddsCount], [4, 4, 4]));
    check(() => assert.equal(r.csv, csv(bayern, dortmund, stuttgart, mainz)));
    check(() => assert.deepEqual(r.xg.slice(0, 2), feed, "bestehende Eintraege bleiben, wie sie sind"));
    check(() =>
      assert.deepEqual(
        [r.xg[3].date, r.xg[3].homeXG, r.xg[3].awayXG, r.xg[3].homeGoals, r.xg[3].awayGoals, r.xg[3].source],
        ["2026-09-05 13:30:00", 0.44, 2.95, 0, 3, "football-data"]
      )
    );
    check(() => assert.equal(r.askedFotmob, false, "fehlt nichts mehr, wird FotMob nicht gefragt"));
  }

  // Eine Partie fehlt noch: nur sie bleibt draussen, die andere kommt herein.
  for (const name of ["eineFehlt", "zeileOhneXg", "understatHinktNach"]) {
    const r = lauf[name];
    check(() => assert.equal(r.error, undefined, `${name}: kein Abbruch`));
    check(() => assert.deepEqual(offen(r), ["Mainz"], `${name}: genau die Partie ohne xG wartet`));
    check(() => assert.deepEqual(paarungen(r.csv), ["Bayern Munich", "Dortmund", "Stuttgart"], name));
    check(() => assert.equal(r.xg.length, 3, `${name}: Feed und CSV passen zusammen`));
    check(() => assert.deepEqual([r.summary?.resultsCount, r.summary?.oddsCount], [3, 3], `${name}: Zurueckgehaltene zaehlen nicht`));
    check(() => assert.equal(r.askedFotmob, true, `${name}: vorher wurde FotMob noch gefragt`));
  }

  // football-data antwortet nicht: beide warten, und die Dateien aendern sich um kein Zeichen.
  // Sonst committete jeder Lauf am Spielabend eine Aenderung, die keine ist.
  {
    const r = lauf.footballDataWeg;
    check(() => assert.equal(r.error, undefined, "ein Ausfall von football-data ist kein Fehler"));
    check(() => assert.deepEqual(offen(r), ["Stuttgart", "Mainz"]));
    check(() => assert.equal(r.csv, basis.csv));
    check(() => assert.deepEqual(r.xg, basis.xg));
    check(() => assert.equal(r.summary?.oddsUnreachable, true));
    check(() => assert.match(r.summary?.footballDataError ?? "", /nicht erreichbar/));
  }

  // Von Hand eingetragen geht vor football-data: es ist ausdruecklich so gewollt.
  {
    const r = lauf.vonHand;
    check(() => assert.deepEqual(r.summary?.xgFilled, { nachtrag: 1, footballData: 1, fotmob: 0 }));
    check(() => assert.deepEqual([r.xg[3].homeXG, r.xg[3].source], [0.51, "nachtrag"]));
  }

  // Understat ist zurueck: seine Werte ersetzen die ganze Saison, wie bisher.
  {
    const r = lauf.understatZurueck;
    check(() => assert.equal(r.summary?.xgSource, "understat"));
    check(() => assert.deepEqual(r.xg.map((m) => m.homeXG), partien.map((p) => p[5][0])));
    check(() => assert.ok(r.xg.every((m) => m.source === undefined), "kein Lueckenfueller uebrig"));
  }

  // Understat ist zurueck, fuehrt aber erst eine der beiden alten Partien. Die andere behaelt den
  // Wert, den wir schon hatten.
  {
    const r = lauf.understatNurTeilweise;
    check(() => assert.equal(r.error, undefined));
    check(() => assert.deepEqual(r.xg, feed, "nichts verloren"));
    check(() => assert.deepEqual(offen(r), ["Stuttgart", "Mainz"]));
  }

  // Understat fuehrt eine Partie als beendet, aber ohne xG. Daraus darf keine 0 werden.
  {
    const r = lauf.understatOhneXg;
    check(() => assert.deepEqual(r.xg.map((m) => m.source), [undefined, undefined, undefined, "football-data"]));
    check(() => assert.deepEqual([r.xg[3].homeXG, r.xg[3].awayXG], [0.44, 2.95]));
  }

  // JSON ohne Spielliste zaehlt wie eine Stoerung, nicht wie eine leere Saison.
  {
    const r = lauf.understatOhneListe;
    check(() => assert.deepEqual([r.summary?.xgSource, r.summary?.xgCount], ["bestand", 4]));
    check(() => assert.match(r.summary?.understatError ?? "", /ohne Spielliste/));
  }

  // Ein Ergebnis im Bestand hat kein xG, und keine Quelle liefert es: Abbruch, laut, und ohne
  // etwas zu loeschen oder halb geschrieben zu lassen.
  {
    const r = lauf.bestandOhneXg;
    check(() => assert.match(r.error ?? "", /Im Bestand stehen 1 Ergebnis\(se\)/));
    check(() => assert.match(r.error ?? "", /Dortmund - Mainz 2:0/));
    check(() => assert.equal(r.csv, csv(bayern, ohneXg(dortmund)), "nach dem Abbruch steht die CSV wie vorher"));
    check(() => assert.deepEqual(r.xg, feed.slice(0, 1), "und der Feed auch"));
  }

  // Scheitert OpenLigaDB, darf das eben geholte Understat-xG nicht allein liegen bleiben.
  {
    const r = lauf.ohneErgebnisse;
    check(() => assert.match(r.error ?? "", /OpenLigaDB/));
    check(() => assert.equal(r.csv, basis.csv));
    check(() => assert.deepEqual(r.xg, basis.xg));
  }

  // Das Zurueckhalten selbst: uebrige Zeilen und Spalten bleiben, Felder mit Komma auch.
  const file = join(mkdtempSync(join(tmpdir(), "tippki-held-")), "D1_test.csv");
  try {
    const mitKomma = 'D1,28/08/2026,Bayern Munich,Stuttgart,5,1,H,4.06,0.78,"1,20"';
    writeFileSync(file, csv(mitKomma, mainz));
    check(() => assert.equal(withholdResults(file, new Set()), 0));
    check(() => assert.equal(withholdResults(file, new Set([pairOf({ homeTeam: "Bayern Munich", awayTeam: "Mainz" })])), 0, "Rueckspiel ist eine andere Partie"));
    check(() => assert.equal(readFileSync(file, "utf-8"), csv(mitKomma, mainz)));
    check(() => assert.equal(withholdResults(file, new Set([pairOf({ homeTeam: "Mainz", awayTeam: "Bayern Munich" })])), 1));
    check(() => assert.equal(readFileSync(file, "utf-8"), csv(mitKomma)));
    // Alle Partien zurueckgehalten: die Spalten ueberleben, damit der naechste Merge sie kennt.
    check(() => assert.equal(withholdResults(file, new Set([pairOf({ homeTeam: "Bayern Munich", awayTeam: "Stuttgart" })])), 1));
    check(() => assert.equal(readFileSync(file, "utf-8"), csv()));
  } finally {
    rmSync(join(file, ".."), { recursive: true, force: true });
  }
});

// Ab wann ein fehlendes Ergebnis ein Alarm ist (src/data/datenstand.ts). Zwei Fehler waeren
// gleich schlimm: zu spaet, dann ist die Recherche schon gelaufen; und zu frueh, dann ist der
// Lauf rot, obwohl Warten genuegt, und niemand sieht mehr hin, wenn es darauf ankommt.
section("Datenstand: ab wann ein fehlendes Ergebnis draengt", () => {
  const spiel = (homeTeam: string, awayTeam: string, date: string, matchday: number) => ({ homeTeam, awayTeam, date, matchday });
  const at = (local: string) => parseKickoff(local);
  const keine = new Set<string>();

  // Gewoehnliche Woche: Freitag bis Sonntag, der naechste Spieltag beginnt am Freitag darauf.
  {
    const fx = [
      spiel("Hamburg", "Schalke 04", "2026-12-11T20:30:00", 13),
      spiel("Werder Bremen", "Leverkusen", "2026-12-13T19:30:00", 13),
      spiel("Bayern Munich", "Werder Bremen", "2026-12-18T20:30:00", 14),
    ];
    const stand = (local: string) => openResults(fx, keine, at(local));
    check(() => assert.deepEqual(stand("2026-12-11T23:29:00"), [], "noch nicht abgepfiffen"));
    check(() => assert.deepEqual(stand("2026-12-11T23:30:00").map((o) => o.overdue), [false], "Spielabend: offen, kein Alarm"));
    check(() => assert.deepEqual(stand("2026-12-15T08:00:00").map((o) => o.overdue), [false, false], "Dienstag: Geduld"));
    check(() =>
      assert.deepEqual(stand("2026-12-17T08:00:00").map((o) => o.overdue), [false, false], "Donnerstag frueh: der Mittag kommt noch")
    );
    check(() => assert.deepEqual(stand("2026-12-17T16:00:00").map((o) => o.overdue), [true, true], "Donnerstag 16 Uhr: Alarm"));
    check(() => assert.equal(stand("2026-12-17T16:00:00")[1].nextMatchday, 14));
    check(() =>
      assert.equal(stand("2026-12-17T16:00:00")[1].deadline!.toISOString(), "2026-12-18T16:10:00.000Z", "Beginn des Recherchefensters")
    );
    check(() =>
      assert.deepEqual(
        openResults(fx, new Set([pairOf(fx[0])]), at("2026-12-17T16:00:00")).map((o) => o.homeTeam),
        ["Werder Bremen"],
        "was im Repo steht, fehlt nicht"
      )
    );
    // Am Spieltag selbst: die Freitagspartie von Spieltag 14 ist fuer Spieltag 14 egal.
    check(() =>
      assert.equal(
        openResults([...fx, spiel("Mainz", "FC Koln", "2026-12-19T15:30:00", 14)], keine, at("2026-12-19T09:00:00"))
          .find((o) => o.homeTeam === "Bayern Munich")!.overdue,
        false
      )
    );
  }

  // Pause: niemand braucht das Ergebnis bald, trotzdem faellt ein Ausfall nach sechs Tagen auf.
  {
    const fx = [
      spiel("Schalke 04", "M'gladbach", "2026-12-20T19:30:00", 14),
      spiel("Dortmund", "Mainz", "2027-01-08T20:30:00", 15),
    ];
    check(() => assert.equal(openResults(fx, keine, at("2026-12-26T19:29:00"))[0].overdue, false));
    check(() => assert.equal(openResults(fx, keine, at("2026-12-26T19:30:00"))[0].overdue, true));
    check(() => assert.equal(ALARM_LATEST_DAYS, 6));
  }

  // Englische Woche, Spieltag 15 bis 18 mit den echten Zeiten. Der Alarm darf nur dann kommen,
  // wenn Warten nicht mehr genuegt: am Dienstag, wenn die Nacht nichts gebracht hat, und nach der
  // Donnerstagspartie sofort. Am Montag und am Donnerstag frueh waere er falsch.
  {
    const sonntag = spiel("Hamburg", "Leverkusen", "2027-01-10T17:30:00", 15);
    const dienstag = spiel("RB Leipzig", "Stuttgart", "2027-01-12T18:30:00", 16);
    const mittwoch = spiel("Bayern Munich", "Leverkusen", "2027-01-13T20:30:00", 16);
    const donnerstag = spiel("Schalke 04", "Werder Bremen", "2027-01-14T20:30:00", 16);
    const freitag = spiel("Stuttgart", "Mainz", "2027-01-15T20:30:00", 17);
    const danach = spiel("Dortmund", "Hoffenheim", "2027-01-22T20:30:00", 18);
    const fx = [sonntag, dienstag, mittwoch, donnerstag, freitag, danach];
    const draengt = (partie: typeof sonntag, local: string) =>
      openResults(fx, new Set(fx.filter((f) => f !== partie).map(pairOf)), at(local)).map((o) => [o.overdue, o.nextMatchday]);
    check(() => assert.deepEqual(draengt(sonntag, "2027-01-11T08:00:00"), [[false, 16]], "Montag: die Nacht zum Dienstag kommt noch"));
    check(() => assert.deepEqual(draengt(sonntag, "2027-01-12T08:00:00"), [[true, 16]], "Dienstag: jetzt fehlt es wirklich"));
    check(() => assert.deepEqual(draengt(mittwoch, "2027-01-14T08:00:00"), [[false, 17]], "Donnerstag frueh: der Mittag kommt noch"));
    check(() => assert.deepEqual(draengt(mittwoch, "2027-01-14T16:00:00"), [[true, 17]], "Donnerstag 16 Uhr: Alarm"));
    check(() => assert.deepEqual(draengt(donnerstag, "2027-01-14T23:30:00"), [[true, 17]], "nach dem Abpfiff sofort"));
    check(() => assert.deepEqual(draengt(donnerstag, "2027-01-15T08:00:00"), [[true, 17]]));
    // Ist die Recherche vorbei, hilft ein Nachtrag Spieltag 17 nicht mehr. Fuer Spieltag 18
    // kommt das xG von selbst, also wieder Ruhe statt eines Alarms ohne Aufgabe.
    check(() => assert.deepEqual(draengt(donnerstag, "2027-01-16T19:00:00"), [[false, 18]]));
  }

  // Letzter Spieltag: kein naechster, also gilt die Frist von sechs Tagen.
  {
    const o = openResults([spiel("Mainz", "Hamburg", "2027-05-22T15:30:00", 34)], keine, at("2027-05-23T12:00:00"))[0];
    check(() => assert.deepEqual([o.nextMatchday, o.deadline, o.overdue], [null, null, false]));
  }

  // Verlegte Partie von Spieltag 5, nachgeholt zwischen 13 und 14: gebraucht wird sie fuer 14.
  {
    const fx = [
      spiel("Mainz", "Hamburg", "2026-12-15T20:30:00", 5),
      spiel("Augsburg", "Paderborn", "2026-09-26T15:30:00", 5),
      spiel("Bayern Munich", "Werder Bremen", "2026-12-18T20:30:00", 14),
    ];
    const o = openResults(fx, new Set([pairOf(fx[1])]), at("2026-12-16T09:00:00"))[0];
    check(() => assert.deepEqual([o.matchday, o.nextMatchday, o.overdue], [5, 14, false]));
  }

  // Der echte Spielplan gegen die echten Zeitplaene. Fuer jede Partie muss nach dem Beginn des
  // Alarms noch ein Lauf kommen, der ihn meldet, und zwar so rechtzeitig, dass sich die Werte vor
  // der Recherche von Hand eintragen lassen. Und an jedem Tag, an dem gespielt wird, muss abends
  // ein Ergebnislauf geplant sein; der Donnerstag fehlte bis zum 27.12.2026, obwohl Spieltag 16
  // an einem Donnerstag endet.
  const workflow = (name: string) =>
    readFileSync(join(process.cwd(), ".github", "workflows", `${name}.yml`), "utf-8");
  const cron = (yml: string) => {
    const [minute, hour, , , days] = yml.match(/cron: "([^"]+)"/)![1].split(" ");
    const list = (field: string) =>
      field.split(",").flatMap((part) => {
        const [from, to] = part.split("-").map(Number);
        return Array.from({ length: (to ?? from) - from + 1 }, (_, i) => from + i);
      });
    return { minute, hours: list(hour), days: list(days).map((d) => d % 7) };
  };
  const nachbereitung = cron(workflow("nachbereitung"));
  const ergebnisse = cron(workflow("ergebnisse"));
  check(() => assert.deepEqual([nachbereitung.minute, nachbereitung.hours], ["0", [7]]));

  const echte: { homeTeam: string; awayTeam: string; date: string; matchday: number }[] = JSON.parse(
    readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8")
  );
  const STUNDE = 3600000;
  const geplant = (d: Date) =>
    (nachbereitung.days.includes(d.getUTCDay()) && nachbereitung.hours.includes(d.getUTCHours())) ||
    (ergebnisse.days.includes(d.getUTCDay()) && ergebnisse.hours.includes(d.getUTCHours()));
  const ersteAnpfiffe = firstKickoffsOf(echte);
  for (const f of echte) {
    const name = `Spieltag ${f.matchday}, ${f.homeTeam} - ${f.awayTeam}`;
    const anpfiff = parseKickoff(f.date).getTime();
    const abpfiff = new Date(anpfiff + MATCH_DURATION_HOURS * STUNDE);
    const { alarmFrom, nextMatchday, deadline } = alarmFor(f, ersteAnpfiffe, abpfiff);
    check(() => assert.ok(alarmFrom >= abpfiff, `${name}: Alarm vor dem Abpfiff`));

    const abend = new Date(anpfiff + 2 * STUNDE);
    check(() =>
      assert.ok(
        ergebnisse.days.includes(abend.getUTCDay()) && abend.getUTCHours() <= Math.max(...ergebnisse.hours),
        `${name}: kein Ergebnislauf am Spielabend (${abend.toISOString()})`
      )
    );

    if (deadline === null) continue;
    // Die erste volle Stunde mindestens eine Stunde nach Alarmbeginn, zu der ein Lauf geplant
    // ist. Den Lauf genau zum Alarmbeginn nicht mitzaehlen: GitHub ist selten puenktlich.
    let lauf = Math.ceil(alarmFrom.getTime() / STUNDE + 1) * STUNDE;
    while (!geplant(new Date(lauf))) lauf += STUNDE;
    check(() =>
      assert.ok(
        lauf + REACTION_HOURS * STUNDE <= deadline.getTime(),
        `${name}: Alarm ab ${alarmFrom.toISOString()}, gemeldet erst am ${new Date(lauf).toISOString()}, ` +
          `zu knapp vor der Recherche fuer Spieltag ${nextMatchday} (${deadline.toISOString()})`
      )
    );
  }

  // Die Reihenfolge in den Workflows: der Alarm prueft den Stand im Repo, also nach dem Commit;
  // und die Recherche rechnet mit dem frischesten Stand, also nach dem Abruf.
  const position = (yml: string, text: string) => {
    const i = yml.indexOf(text);
    assert.ok(i >= 0, `"${text}" fehlt im Workflow`);
    return i;
  };
  for (const name of ["ergebnisse", "nachbereitung"]) {
    check(() => {
      const yml = workflow(name);
      assert.ok(position(yml, "- name: Committen") < position(yml, "npm run datenstand-check"), name);
    });
  }
  check(() => {
    const yml = workflow("spielkontext");
    assert.ok(position(yml, "npm run refresh >") < position(yml, "npm run refresh-llm"));
    assert.ok(position(yml, "npm run refresh-llm") < position(yml, "npm run forward-log"));
  });
});

section("CSV-Merge erhaelt Quotenspalten", () => {
  // Der wichtigste Test der Datei: refreshCsvResults hat die Saisondatei komplett mit
  // sieben Spalten ueberschrieben und dabei jedes Mal alle Quotenspalten der laufenden
  // Saison geloescht. Genau die Spalten braucht die markt-implizierte Torerwartung.
  const dir = mkdtempSync(join(tmpdir(), "tippki-check-"));
  const file = join(dir, "D1_test.csv");

  try {
    const header = "Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR,B365H,B365D,B365A,Avg>2.5,Avg<2.5,AHh";
    writeFileSync(
      file,
      `${header}\n` +
        `D1,28/08/2026,Bayern Munich,Stuttgart,,,,1.30,6.25,8.00,1.24,3.90,-1.75\n` +
        `D1,29/08/2026,RB Leipzig,M'gladbach,,,,1.55,4.20,5.50,1.40,2.90,-1.00\n`
    );

    writeCsvMerged(file, [
      { Div: "D1", Date: "28/08/2026", HomeTeam: "Bayern Munich", AwayTeam: "Stuttgart", FTHG: 3, FTAG: 1, FTR: "H" },
      { Div: "D1", Date: "30/08/2026", HomeTeam: "Dortmund", AwayTeam: "Hamburg", FTHG: 2, FTAG: 0, FTR: "H" },
    ]);

    const rows: Record<string, string>[] = parseCsv(readFileSync(file, "utf-8"), {
      columns: true,
      skip_empty_lines: true,
      bom: true,
    });

    check(() => assert.equal(rows.length, 3, "zwei bestehende plus eine neue Zeile"));
    check(() =>
      assert.deepEqual(Object.keys(rows[0]), header.split(","), "Spaltenreihenfolge unveraendert")
    );

    const bayern = rows.find((r) => r.HomeTeam === "Bayern Munich")!;
    check(() => assert.equal(bayern.FTHG, "3", "Ergebnis eingetragen"));
    check(() => assert.equal(bayern.FTR, "H"));
    check(() => assert.equal(bayern.B365H, "1.30", "1X2-Quote ueberlebt"));
    check(() => assert.equal(bayern["Avg>2.5"], "1.24", "Over/Under-Quote ueberlebt"));
    check(() => assert.equal(bayern.AHh, "-1.75", "Asian-Handicap-Linie ueberlebt"));

    const leipzig = rows.find((r) => r.HomeTeam === "RB Leipzig")!;
    check(() => assert.equal(leipzig.FTHG, "", "noch kein Ergebnis, bleibt leer"));
    check(() => assert.equal(leipzig["Avg<2.5"], "2.90", "Quoten unangetasteter Zeilen bleiben"));

    const dortmund = rows.find((r) => r.HomeTeam === "Dortmund")!;
    check(() => assert.equal(dortmund.FTHG, "2", "neue Zeile angehaengt"));
    check(() => assert.equal(dortmund.B365H, "", "neue Zeile hat keine Quoten, aber alle Spalten"));

    // Zweiter Durchlauf muss idempotent sein.
    writeCsvMerged(file, [
      { Div: "D1", Date: "28/08/2026", HomeTeam: "Bayern Munich", AwayTeam: "Stuttgart", FTHG: 3, FTAG: 1, FTR: "H" },
      { Div: "D1", Date: "30/08/2026", HomeTeam: "Dortmund", AwayTeam: "Hamburg", FTHG: 2, FTAG: 0, FTR: "H" },
    ]);
    const again: Record<string, string>[] = parseCsv(readFileSync(file, "utf-8"), {
      columns: true,
      skip_empty_lines: true,
      bom: true,
    });
    check(() => assert.equal(again.length, 3, "zweiter Lauf legt keine Duplikate an"));
    check(() => assert.deepEqual(again, rows, "zweiter Lauf aendert nichts"));

    // Frische Datei ohne Vorlage darf trotzdem funktionieren.
    const fresh = join(dir, "D1_neu.csv");
    writeCsvMerged(fresh, [
      { Div: "D1", Date: "01/09/2026", HomeTeam: "Mainz", AwayTeam: "Paderborn", FTHG: 1, FTAG: 1, FTR: "D" },
    ]);
    const freshRows: Record<string, string>[] = parseCsv(readFileSync(fresh, "utf-8"), {
      columns: true,
      skip_empty_lines: true,
    });
    check(() => assert.equal(freshRows.length, 1));
    check(() => assert.equal(freshRows[0].FTR, "D"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

section("Quoten-Merge der laufenden Saison", () => {
  // Die Gegenrichtung zum Test darueber: dort kommen Ergebnisse zu einer Datei mit Quoten,
  // hier kommen Quoten zu einer Datei mit Ergebnissen. Der Merge schreibt die Saisondatei
  // vollstaendig neu und ist damit der einzige Schritt des Quotenabrufs, bei dem etwas
  // verloren gehen kann.
  const dir = mkdtempSync(join(tmpdir(), "tippki-market-"));
  const file = join(dir, "D1_2627.csv");

  try {
    // Ausgangslage wie nach einem OpenLigaDB-Refresh: sieben Spalten, keine Quote.
    writeFileSync(
      file,
      "Div,Date,HomeTeam,AwayTeam,FTHG,FTAG,FTR\n" +
        "D1,28/08/2026,Bayern Munich,Stuttgart,3,1,H\n" +
        "D1,29/08/2026,Dortmund,M'gladbach,0,0,D\n" +
        "D1,05/09/2026,Mainz,Augsburg,2,1,H\n"
    );

    // football-data fuehrt die ersten beiden Spiele, das dritte noch nicht.
    const result = mergeMarketRows(file, [
      {
        Div: "D1",
        Date: "28/08/2026",
        HomeTeam: "Bayern Munich",
        AwayTeam: "Stuttgart",
        FTHG: "3",
        FTAG: "1",
        FTR: "H",
        PSCH: "1.28",
        PSCD: "6.40",
        PSCA: "9.50",
        AvgCH: "1.27",
      },
      {
        Div: "D1",
        Date: "29/08/2026",
        HomeTeam: "Dortmund",
        AwayTeam: "M'gladbach",
        FTHG: "0",
        FTAG: "0",
        FTR: "D",
        // Leere Pinnacle-Spalte: kommt in den Dateien vor und darf nichts kaputt machen.
        PSCH: "",
        PSCD: "",
        PSCA: "",
        AvgCH: "1.85",
      },
    ]);

    const rows: Record<string, string>[] = parseCsv(readFileSync(file, "utf-8"), {
      columns: true,
      skip_empty_lines: true,
      bom: true,
    });

    check(() => assert.equal(rows.length, 3, "kein Spiel verloren, keines verdoppelt"));
    check(() => assert.equal(result.updatedRows, 2));
    check(() => assert.equal(result.addedRows, 0, "beide Paarungen waren schon da"));

    const bayern = rows.find((r) => r.HomeTeam === "Bayern Munich")!;
    check(() => assert.equal(bayern.PSCH, "1.28", "Schlussquote eingetragen"));
    check(() => assert.equal(bayern.FTHG, "3", "Ergebnis bleibt stehen"));

    const dortmund = rows.find((r) => r.HomeTeam === "Dortmund")!;
    check(() => assert.equal(dortmund.PSCH, "", "leere Fremdspalte bleibt leer"));
    check(() => assert.equal(dortmund.AvgCH, "1.85", "Marktmittel trotzdem da"));

    // Der eigentliche Zweck des Merges: was football-data noch nicht kennt, ueberlebt.
    const mainz = rows.find((r) => r.HomeTeam === "Mainz")!;
    check(() => assert.equal(mainz.FTHG, "2", "lokal bekanntes Spiel bleibt erhalten"));
    check(() => assert.equal(mainz.PSCH, "", "hat noch keine Quote, aber alle Spalten"));

    // Zweiter Lauf mit denselben Daten darf nichts veraendern.
    mergeMarketRows(file, [
      {
        Div: "D1",
        Date: "28/08/2026",
        HomeTeam: "Bayern Munich",
        AwayTeam: "Stuttgart",
        FTHG: "3",
        FTAG: "1",
        FTR: "H",
        PSCH: "1.28",
        PSCD: "6.40",
        PSCA: "9.50",
        AvgCH: "1.27",
      },
    ]);
    const again: Record<string, string>[] = parseCsv(readFileSync(file, "utf-8"), {
      columns: true,
      skip_empty_lines: true,
      bom: true,
    });
    check(() => assert.equal(again.length, 3, "zweiter Lauf legt keine Duplikate an"));

    // Die Heimrechte gehoeren zum Schluessel: dieselben zwei Teams sind das Rueckspiel,
    // nicht dieselbe Zeile.
    const back = mergeMarketRows(file, [
      {
        Div: "D1",
        Date: "20/01/2027",
        HomeTeam: "Stuttgart",
        AwayTeam: "Bayern Munich",
        FTHG: "1",
        FTAG: "1",
        FTR: "D",
        PSCH: "4.10",
      },
    ]);
    check(() => assert.equal(back.addedRows, 1, "Rueckspiel ist eine eigene Zeile"));

    // "npm run refresh-market" ergaenzt nur: ein neues Ergebnis kaeme hier ohne sein xG ins Repo.
    const vorher = readFileSync(file, "utf-8");
    const nurErgaenzt = mergeMarketRows(
      file,
      [
        { Div: "D1", Date: "05/09/2026", HomeTeam: "Mainz", AwayTeam: "Augsburg", FTHG: "2", FTAG: "1", FTR: "H", PSCH: "2.20" },
        { Div: "D1", Date: "12/09/2026", HomeTeam: "Augsburg", AwayTeam: "Dortmund", FTHG: "0", FTAG: "2", FTR: "A", PSCH: "3.90" },
      ],
      { addMissing: false }
    );
    check(() => assert.deepEqual([nurErgaenzt.updatedRows, nurErgaenzt.addedRows], [1, 0]));
    const nachher = readFileSync(file, "utf-8");
    check(() => assert.equal(nachher.split("\n").length, vorher.split("\n").length, "keine neue Zeile"));
    check(() => assert.ok(!nachher.includes("Augsburg,Dortmund"), "die unbekannte Partie bleibt draussen"));
    check(() => assert.ok(nachher.includes("2.20"), "die bekannte bekommt ihre Quote"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
