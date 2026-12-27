// Der LLM-Layer: Zuordnung, Namen, Marker, Mapping und Guardrails.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadAllMatches } from "../data/loadMatches";
import { llmStatusOf } from "../llm/llmCache";
import { describeProvenance } from "../app/lib/format";
import { buildLeagueModel } from "../model/teamStrength";
import { predictPipeline } from "../model/predictPipeline";
import { aggregateFactors, toLambdaExponents } from "../llm/factMapping";
import {
  DEFAULT_LLM_MAX_LOG_ADJUSTMENT,
  applyAdjustment,
  toLlmAdjustment,
} from "../llm/llmAdjustment";
import { matchToFixtures } from "../llm/anthropicClient";
import { isSameTeam, namesOtherTeam, resolveTeamName } from "../data/teamAliases";
import { OPENLIGADB_TO_OUR_NAME } from "../data/openligaTeamNames";
import {
  CERTAINTY_LEVELS,
  DIRECTIONS,
  EXTRACTION_BLOCK_SIZE,
  FACT_CATEGORIES,
  IMPORTANCE_LEVELS,
  PLAYER_ROLES,
  extractionBlocks,
  isGiveUpSignature,
  isValidMatchContext,
  isValidMatchdayContext,
  type LlmKeyFactor,
  type LlmMatchContext,
} from "../llm/matchContext";
import { SEARCH_USD_PER_REQUEST, estimateCostUsd, resolveModelProfile } from "../llm/modelProfile";
import { buildDixonColesMatrix, outcomeMasses } from "../model/scoreMatrix";
import { argmaxOutcome } from "../eval/metrics";
import { mulberry32 } from "../eval/significance";
import { check, closeTo, countChecks, section } from "./harness";

// Die Zuordnung der LLM-Antworten auf die angefragten Partien.
//
// Sie entscheidet, ob ein recherchierter Fakt ankommt oder verschwindet, und lief bis zum
// 10.09.2026 ohne eine einzige Pruefung. An Spieltag 2 fielen drei Partien mit "keine
// zuordenbare Antwort" aus -- und zwar exakt die Partien 4 bis 6, also genau ein
// Extraktionsblock. Ob das Modell nichts geliefert hatte oder ob wir seine Antwort nur
// nicht zuordnen konnten, war aus dem Artefakt nicht zu entscheiden.
section("LLM-Antworten den Partien zuordnen", () => {
  const ctx = (homeTeam: string, awayTeam: string, factors = 0) => ({
    homeTeam,
    awayTeam,
    foundAnything: factors > 0,
    summary: "",
    keyFactors: Array.from({ length: factors }, () => ({
      team: "home" as const,
      category: FACT_CATEGORIES[0],
      subject: "X",
      role: PLAYER_ROLES[0],
      importance: IMPORTANCE_LEVELS[0],
      direction: DIRECTIONS[0],
      certainty: CERTAINTY_LEVELS[0],
      note: "",
      source: "https://example.org/x",
    })),
  });

  const kickoff = new Date("2026-09-12T13:30:00Z");
  const block = [
    { homeTeam: "M'gladbach", awayTeam: "Elversberg", kickoff },
    { homeTeam: "Werder Bremen", awayTeam: "RB Leipzig", kickoff },
    { homeTeam: "Paderborn", awayTeam: "Freiburg", kickoff },
  ];

  // Fall 1: exakte Namen. Alles zugeordnet, nichts uebrig.
  {
    const answers = block.map((f) => ctx(f.homeTeam, f.awayTeam, 1));
    const { matched, unmatched } = matchToFixtures(answers, block, []);
    check(() => assert.equal(matched.size, 3, "exakte Namen: alle drei zugeordnet"));
    check(() => assert.equal(unmatched.length, 0, "exakte Namen: nichts uebrig"));
  }

  // Fall 2: das Modell benutzt die offiziellen Vereinsnamen statt unserer Kuerzel. Bis zum
  // 09.12.2026 ging hier nichts zusammen, und an den Spieltagen 4, 10 und 12 fielen so neun
  // fertig recherchierte Partien aus. Seitdem laufen die Namen ueber resolveTeamName.
  {
    const answers = [
      ctx("Borussia Moenchengladbach", "SV Elversberg", 2),
      ctx("SV Werder Bremen", "RasenBallsport Leipzig", 1),
      ctx("SC Paderborn 07", "SC Freiburg", 3),
    ];
    const { matched, unmatched } = matchToFixtures(answers, block, []);
    check(() => assert.equal(matched.size, 3, "offizielle Vereinsnamen: alle drei zugeordnet"));
    check(() => assert.equal(unmatched.length, 0, "offizielle Vereinsnamen: nichts uebrig"));
    check(() =>
      assert.equal(
        matched.get("Paderborn|Freiburg")?.context.keyFactors.length,
        3,
        "die Faktoren landen bei der richtigen Partie"
      )
    );
    check(() =>
      assert.equal(
        matched.get("Werder Bremen|RB Leipzig")?.context.homeTeam,
        "Werder Bremen",
        "zugeordnete Antworten tragen unsere Schreibweise"
      )
    );
  }

  // Fall 2b: die Namen, die an Spieltag 12 tatsaechlich verloren gingen (Block 3, 27 Fakten).
  {
    const block12 = [
      { homeTeam: "Ein Frankfurt", awayTeam: "Werder Bremen", kickoff },
      { homeTeam: "Schalke 04", awayTeam: "Dortmund", kickoff },
      { homeTeam: "Elversberg", awayTeam: "Stuttgart", kickoff },
    ];
    const answers = [
      ctx("Eintracht Frankfurt", "SV Werder Bremen", 9),
      ctx("FC Schalke 04", "Borussia Dortmund", 9),
      ctx("SV Elversberg", "VfB Stuttgart", 9),
    ];
    const { matched, unmatched } = matchToFixtures(answers, block12, []);
    check(() => assert.equal(matched.size, 3, "Spieltag 12, Block 3: alle drei zugeordnet"));
    check(() => assert.equal(unmatched.length, 0, "Spieltag 12, Block 3: nichts uebrig"));
  }

  // Fall 2c: Namen, die sich nicht aufloesen lassen, muessen als "uebrig" sichtbar werden,
  // samt der Namen, die das Modell benutzt hat. Ohne sie ist nicht entscheidbar, ob die
  // Recherche oder die Zuordnung das Problem ist.
  {
    const answers = [
      ctx("Die Fohlen", "SVE", 2),
      ctx("Die Gruen-Weissen", "Die Roten Bullen", 1),
      ctx("SCP", "Breisgauer", 3),
    ];
    const { matched, unmatched } = matchToFixtures(answers, block, []);
    check(() => assert.equal(matched.size, 0, "unaufloesbare Namen: nichts zugeordnet"));
    check(() => assert.equal(unmatched.length, 3, "unaufloesbare Namen: drei uebrig"));
    check(() =>
      assert.equal(unmatched[2].homeTeam, "SCP", "die uebrig gebliebene Antwort behaelt den Namen des MODELLS")
    );
    check(() =>
      assert.equal(unmatched[2].keyFactors.length, 3, "und ihre Faktoren, damit sichtbar ist, was verloren ging")
    );
  }

  // Fall 3: der Positionsrueckfall. Zwei passen ueber den Namen, die dritte ist eindeutig
  // uebrig -- dann wird sie zugeordnet.
  //
  // Der zweite Teil ist der eigentliche Grund fuer diese Pruefung: die so zugeordnete
  // Antwort darf NICHT zusaetzlich als "uebrig" gemeldet werden. Vorher blieb sie in
  // `unclaimed` stehen, weil der Rueckfall sie nie daraus entfernte. Das fiel nicht auf,
  // solange niemand die Restmenge auswertete -- ab jetzt wird sie ausgewertet, und dann
  // haette sie einen erfolgreich zugeordneten Fakt als Verlust gemeldet.
  {
    const answers = [
      ctx("M'gladbach", "Elversberg", 1),
      ctx("Werder Bremen", "RB Leipzig", 1),
      ctx("SCP", "Breisgauer", 2),
    ];
    const { matched, unmatched } = matchToFixtures(answers, block, []);
    check(() => assert.equal(matched.size, 3, "Positionsrueckfall ordnet die letzte Partie zu"));
    check(() =>
      assert.equal(unmatched.length, 0, "die per Rueckfall zugeordnete Antwort gilt nicht als uebrig")
    );
    const rescued = matched.get("Paderborn|Freiburg");
    check(() =>
      assert.equal(rescued?.context.homeTeam, "Paderborn", "Rueckfall zieht die Namen auf unsere Schreibweise")
    );
  }

  // Fall 4: mehrdeutig -- zwei fehlen, zwei sind uebrig. Dann wird NICHT geraten, denn eine
  // vertauschte Zuordnung haengt die Ausfaelle der falschen Mannschaft an.
  {
    const answers = [
      ctx("M'gladbach", "Elversberg", 1),
      ctx("Die Gruen-Weissen", "Die Roten Bullen", 1),
      ctx("SCP", "Breisgauer", 1),
    ];
    const { matched, unmatched } = matchToFixtures(answers, block, []);
    check(() => assert.equal(matched.size, 1, "mehrdeutig: nur der eindeutige Treffer zaehlt"));
    check(() => assert.equal(unmatched.length, 2, "mehrdeutig: es wird nicht geraten"));
  }

  // Fall 5: Heim und Gast vertauscht. Die Faktoren tragen team: "home" | "away" -- zugeordnet
  // landeten die Ausfaelle der Gastmannschaft bei der Heimmannschaft. Also weder ueber den
  // Namen noch ueber den Positionsrueckfall, obwohl genau eine Partie und eine Antwort offen
  // sind.
  {
    const answers = [
      ctx("M'gladbach", "Elversberg", 1),
      ctx("Werder Bremen", "RB Leipzig", 1),
      ctx("SC Freiburg", "SC Paderborn 07", 2),
    ];
    const { matched, unmatched } = matchToFixtures(answers, block, []);
    check(() => assert.equal(matched.has("Paderborn|Freiburg"), false, "vertauschte Seiten: nicht zugeordnet"));
    check(() => assert.equal(unmatched.length, 1, "vertauschte Seiten: bleibt sichtbar uebrig"));
  }

  // Fall 6: eine Antwort zu einer ganz anderen Partie wird auch per Position nicht
  // untergeschoben.
  {
    const answers = [
      ctx("M'gladbach", "Elversberg", 1),
      ctx("Werder Bremen", "RB Leipzig", 1),
      ctx("Bayern Munich", "Hamburger SV", 2),
    ];
    const { matched } = matchToFixtures(answers, block, []);
    check(() => assert.equal(matched.has("Paderborn|Freiburg"), false, "fremde Partie: nicht per Position zugeordnet"));
  }

  // Keine Antwort darf gleichzeitig zugeordnet und uebrig sein -- sonst zaehlt dieselbe
  // Recherche als Treffer und als Verlust.
  {
    const answers = [ctx("M'gladbach", "Elversberg", 1), ctx("Fremd A", "Fremd B", 1)];
    const { matched, unmatched } = matchToFixtures(answers, block, []);
    const matchedContexts = new Set([...matched.values()].map((v) => v.context));
    for (const u of unmatched) {
      check(() => assert.ok(!matchedContexts.has(u), "keine Antwort ist zugleich zugeordnet und uebrig"));
    }
  }
});

// Die Namen hinter der Zuordnung (src/data/teamAliases.ts). Eine falsche Aufloesung waere
// schlimmer als keine: sie haengte recherchierte Ausfaelle der falschen Mannschaft an.
section("Vereinsnamen aufloesen", () => {
  // Alle Namen, mit denen das Modell bis Spieltag 12 tatsaechlich geantwortet hat und die
  // damals verloren gingen (Git-Historie von data/llm_context_cache.json, usage.matching).
  const gesehen: [string, string][] = [
    ["1. FSV Mainz 05", "Mainz"],
    ["Borussia Dortmund", "Dortmund"],
    ["Borussia Mönchengladbach", "M'gladbach"],
    ["Eintracht Frankfurt", "Ein Frankfurt"],
    ["FC Schalke 04", "Schalke 04"],
    ["Leverkusen", "Leverkusen"],
    ["SC Freiburg", "Freiburg"],
    ["SC Paderborn", "Paderborn"],
    ["SV Elversberg", "Elversberg"],
    ["SV Werder Bremen", "Werder Bremen"],
    ["TSG Hoffenheim", "Hoffenheim"],
    ["VfB Stuttgart", "Stuttgart"],
  ];
  for (const [name, ours] of gesehen) {
    check(() => assert.equal(resolveTeamName(name), ours, `"${name}" -> ${ours}`));
  }

  // Umlaute in allen drei Schreibweisen, Zusaetze, unsere eigenen Kuerzel.
  const varianten: [string, string][] = [
    ["Borussia Moenchengladbach", "M'gladbach"],
    ["Borussia Monchengladbach", "M'gladbach"],
    ["1. FC Koeln", "FC Koln"],
    ["FC Bayern München", "Bayern Munich"],
    ["FC Bayern Muenchen", "Bayern Munich"],
    ["RasenBallsport Leipzig", "RB Leipzig"],
    ["TSG 1899 Hoffenheim", "Hoffenheim"],
    ["1. FC Heidenheim 1846", "Heidenheim"],
    ["SC Paderborn 07 e.V.", "Paderborn"],
    ["M'gladbach", "M'gladbach"],
    ["Ein Frankfurt", "Ein Frankfurt"],
    ["HSV", "Hamburg"],
  ];
  for (const [name, ours] of varianten) {
    check(() => assert.equal(resolveTeamName(name), ours, `"${name}" -> ${ours}`));
  }

  // Mehrdeutig oder unbekannt: lieber nichts als die falsche Mannschaft.
  for (const name of ["Bayer", "Borussia", "Berlin", "FC", "Phantasia 09", "Die Fohlen", ""]) {
    check(() => assert.equal(resolveTeamName(name), null, `"${name}" bleibt ungeloest`));
  }
  check(() => assert.equal(resolveTeamName("Bayer 04 Leverkusen"), "Leverkusen", "Bayer 04 ist nicht Bayern"));

  // Jeder Name aus OpenLigaDB landet dort, wo refreshResults ihn auch hinschreibt.
  for (const [openliga, ours] of Object.entries(OPENLIGADB_TO_OUR_NAME)) {
    check(() => assert.equal(resolveTeamName(openliga), ours, `OpenLigaDB "${openliga}" -> ${ours}`));
  }

  // Gleiche Schreibweise zaehlt auch ohne Eintrag in einer Zuordnung -- ein Aufsteiger, der
  // noch nirgends steht, bliebe sonst ab sofort ohne Spielkontext.
  check(() => assert.equal(isSameTeam("1. FC Kaiserslautern", "1. FC Kaiserslautern"), true));
  check(() => assert.equal(isSameTeam("Eintracht Frankfurt", "Ein Frankfurt"), true));
  check(() => assert.equal(isSameTeam("Borussia Dortmund", "M'gladbach"), false));
  check(() => assert.equal(namesOtherTeam("Borussia Dortmund", "M'gladbach"), true, "erkennbar eine andere Mannschaft"));
  check(() => assert.equal(namesOtherTeam("Die Fohlen", "M'gladbach"), false, "unbekannt ist kein Widerspruch"));

  // Echter Spielplan: jede Mannschaft der laufenden Saison erkennt sich selbst. Schlaegt das
  // an, fehlt ein Aufsteiger in openligaTeamNames.ts oder understatTeamNames.ts -- und dann
  // fehlt ihm auch die xG-Form.
  const echteTeams = new Set<string>(
    (JSON.parse(readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8")) as { homeTeam: string; awayTeam: string }[])
      .flatMap((f) => [f.homeTeam, f.awayTeam])
  );
  for (const team of echteTeams) {
    check(() => assert.equal(resolveTeamName(team), team, `${team} aus fixtures.json loest nicht auf sich selbst auf`));
  }
});

// Der Marker auf der Karte. Geprueft wird die reine Funktion, nicht ueber eine
// hingelegte Cache-Datei -- eine erfundene llm_context_cache.json im Arbeitsverzeichnis
// wuerde von forward-log gelesen und als echter Befund protokolliert.
section("Spielkontext-Marker", () => {
  const kontext = {
    context: {} as never,
    sources: [],
    model: "claude-haiku-4-5",
    fetchedAt: "2026-08-28T15:31:00.000Z",
  };
  const cache = {
    version: 1,
    season: "2026",
    matchday: 1,
    fetchedAt: "2026-08-28T15:31:00.000Z",
    model: "claude-haiku-4-5",
    contexts: { "Bayern Munich|Stuttgart": kontext, "Mainz|Paderborn": kontext },
    failures: { "Dortmund|Hamburg": "keine zuordenbare Antwort" },
  };

  // Recherchiert und die Torerwartung bewegt.
  check(() =>
    assert.equal(llmStatusOf(cache, "Bayern Munich", "Stuttgart", true), "korrigiert")
  );
  // Recherchiert, aber nichts gefunden, was die Zahlen bewegt. Das ist ein Befund und
  // kein Ausfall -- und genau der Fall, der vorher wie "nie gefragt" aussah.
  check(() => assert.equal(llmStatusOf(cache, "Mainz", "Paderborn", false), "ohne_befund"));
  // Recherche gelaufen, Antwort nicht zuzuordnen.
  check(() =>
    assert.equal(llmStatusOf(cache, "Dortmund", "Hamburg", false), "fehlgeschlagen")
  );
  // Partie gar nicht im Cache.
  check(() => assert.equal(llmStatusOf(cache, "Freiburg", "Werder Bremen", false), "nicht_recherchiert"));
  // Kein Cache fuer diesen Spieltag: die Route uebergibt dann null, nicht den Cache eines
  // anderen Spieltags. Ein Kontext aus einem fremden Spieltag waere schlimmer als keiner.
  check(() => assert.equal(llmStatusOf(null, "Bayern Munich", "Stuttgart", false), "nicht_recherchiert"));

  // Vier Zustaende, vier unterscheidbare Beschriftungen -- sonst waere die Unterscheidung
  // im Code zwar da, auf der Karte aber nicht zu sehen.
  const labels = (
    ["korrigiert", "ohne_befund", "fehlgeschlagen", "nicht_recherchiert"] as const
  ).map(describeProvenance);
  check(() => assert.equal(new Set(labels).size, 4));
  check(() => assert.ok(labels.every((l) => l.length > 0)));

  // Die Aufteilung in Extraktionsbloecke. Faellt hier eine Partie heraus oder taucht sie
  // doppelt auf, wird sie nie bzw. widerspruechlich recherchiert -- und zwar lautlos, weil
  // "nicht_recherchiert" auf der Karte harmlos aussieht. Genau die Bauart von Ausfall, die
  // Spieltag 1 gekostet hat, deshalb hier festgenagelt.
  for (const n of [0, 1, 2, 3, 4, 8, 9, 10, 17]) {
    const fixtures = Array.from({ length: n }, (_, i) => i);
    const blocks = extractionBlocks(fixtures);
    check(() =>
      assert.deepEqual(blocks.flat(), fixtures, `${n} Partien: jede genau einmal, in Reihenfolge`)
    );
    check(() =>
      assert.ok(
        blocks.every((b) => b.length > 0 && b.length <= EXTRACTION_BLOCK_SIZE),
        `${n} Partien: kein leerer und kein uebergrosser Block`
      )
    );
  }
  // Neun Partien ergeben drei Bloecke -- der Regelfall eines Bundesliga-Spieltags.
  check(() => assert.equal(extractionBlocks(Array.from({ length: 9 }, (_, i) => i)).length, 3));

  // Der Riegel gegen das Aufgeben. Nachgestellt ist genau der Ausfall von Spieltag 1:
  // einzelne Suchen laufen durch, der Rest kommt als max_uses_exceeded, und danach meldet
  // das Modell fuer jede Partie "nichts gefunden".
  const budgetWeg = ["max_uses_exceeded", "max_uses_exceeded"];
  check(() =>
    assert.equal(
      isGiveUpSignature(budgetWeg, [0, 0, 0, 0, 0, 0, 0, 0, 0]),
      true,
      "Budget erschoepft und ueberall null Faktoren -- das ist der Ausfall, nicht ein ruhiger Spieltag"
    )
  );
  // Ein ruhiger Spieltag OHNE Budgetfehler ist ein gueltiges Ergebnis und muss durch.
  check(() =>
    assert.equal(
      isGiveUpSignature([], [0, 0, 0, 0, 0, 0, 0, 0, 0]),
      false,
      "null Faktoren ohne Budgetfehler ist ein echter Nullspieltag"
    )
  );
  // Budget erschoepft, aber es wurde etwas gefunden: die Befunde sind echt, der Spieltag
  // wird geschrieben. Der Budgetfehler wird trotzdem gemeldet.
  check(() =>
    assert.equal(
      isGiveUpSignature(budgetWeg, [0, 3, 0]),
      false,
      "Teilbefund ueberlebt den Budgetfehler"
    )
  );
  // Ein anderer Suchfehler ist kein Budgetproblem und darf den Spieltag nicht verwerfen.
  check(() =>
    assert.equal(isGiveUpSignature(["unavailable"], [0, 0, 0]), false, "nur max_uses_exceeded zaehlt")
  );
  // Leere Zuordnung: dann greift der Riegel nicht, sondern der Fehlschlagpfad darunter.
  check(() => assert.equal(isGiveUpSignature(budgetWeg, []), false, "ohne Partien kein Urteil"));
});

section("LLM-Kontext: Mapping und Guardrails", () => {
  function factor(overrides: Partial<LlmKeyFactor> = {}): LlmKeyFactor {
    return {
      team: "home",
      category: "absence",
      subject: "Testspieler",
      role: "forward",
      importance: "key",
      direction: "weakens",
      certainty: "confirmed",
      note: "Test",
      source: "https://example.org/a",
      ...overrides,
    };
  }

  // Spieltag-Schema: ein Aufruf liefert alle neun Partien.
  check(() => assert.equal(isValidMatchdayContext(null), false));
  check(() => assert.equal(isValidMatchdayContext({ matches: "keine Liste" }), false));
  check(() => assert.equal(isValidMatchdayContext({ matches: [] }), true));
  check(() =>
    assert.equal(
      isValidMatchdayContext({
        matches: [{ homeTeam: "A", awayTeam: "B", foundAnything: false, keyFactors: [], summary: "" }],
      }),
      true
    )
  );
  check(() =>
    assert.equal(
      isValidMatchdayContext({ matches: [{ homeTeam: "A" }] }),
      false,
      "eine kaputte Partie macht den ganzen Spieltag ungueltig"
    )
  );

  // Modellprofil: die API-Oberflaeche unterscheidet sich, und ein falsches Feld ist ein
  // harter Fehler statt einer stillen Verschlechterung.
  const haiku = { ...resolveModelProfile() };
  check(() => assert.ok(haiku.model.startsWith("claude-"), `Modell-ID: ${haiku.model}`));
  check(() =>
    assert.ok(
      haiku.webSearchType === "web_search_20260209" || haiku.webSearchType === "web_search_20250305",
      "gueltiger Websuche-Typ"
    )
  );
  check(() =>
    assert.ok(
      haiku.model !== "claude-haiku-4-5" || haiku.supportsEffort === false,
      "Haiku 4.5 lehnt output_config.effort ab -- darf nicht gesetzt werden"
    )
  );
  check(() =>
    assert.ok(
      haiku.model !== "claude-haiku-4-5" || haiku.webSearchType === "web_search_20250305",
      "Haiku 4.5 kennt die dynamische Filterung nicht"
    )
  );

  // Kostenschaetzung, geeicht an einer echten Messung statt an einer Annahme.
  //
  // Hier stand vorher eine Rechnung mit 16.000 Eingabe-Token auf acht Suchen und daraus die
  // Behauptung, die Suchgebuehr dominiere die Kosten. Beides war falsch: gemessen am
  // 2026-09-01 kostete ein Lauf mit acht Suchen 151.243 Eingabe-Token, weil in der
  // serverseitigen Suchschleife bei jeder Iteration der ganze angesammelte Kontext neu
  // abgerechnet wird. Die Gebuehr ist rund ein Drittel, die Token sind zwei Drittel.
  //
  // Die Zahlen unten sind genau dieser gemessene Lauf. Wandert die Schaetzung davon weg --
  // etwa weil jemand einen Preis anfasst -- soll das auffallen.
  const gemessen = { inputTokens: 151243, outputTokens: 1236, webSearches: 8 };
  const cost = estimateCostUsd(haiku, gemessen);
  check(() =>
    assert.ok(
      Math.abs(cost - 0.2374) < 0.01,
      `gemessener Lauf (3 Partien, 8 Suchen) kostet ~0.24 USD, geschaetzt: ${cost.toFixed(4)}`
    )
  );
  const searchShare = (gemessen.webSearches * SEARCH_USD_PER_REQUEST) / cost;
  check(() =>
    assert.ok(
      searchShare > 0.25 && searchShare < 0.45,
      `die Suchgebuehr ist rund ein Drittel der Kosten, nicht die Mehrheit: ` +
        `${(searchShare * 100).toFixed(0)}%`
    )
  );

  // Hochrechnung auf einen ganzen Spieltag mit dem gesetzten Suchbudget. Kein
  // Qualitaetsurteil, nur ein Riegel gegen eine stille Verzehnfachung: wer MAX_SEARCHES
  // hochdreht, soll die Kosten hier sehen.
  const spieltag = estimateCostUsd(haiku, { inputTokens: 265000, outputTokens: 6000, webSearches: 14 });
  check(() =>
    assert.ok(
      spieltag < 0.8,
      `ein Spieltag bleibt unter 0.80 USD (~27 USD/Saison): ${spieltag.toFixed(2)} USD`
    )
  );

  // Schema-Validierung: das Modell kann trotz Structured Outputs bei einer Verweigerung
  // etwas anderes liefern, und ein halb geparster Kontext waere schlimmer als keiner.
  check(() => assert.equal(isValidMatchContext(null), false));
  check(() => assert.equal(isValidMatchContext({}), false));
  check(() => assert.equal(isValidMatchContext({ homeTeam: "A", awayTeam: "B" }), false));
  check(() =>
    assert.equal(
      isValidMatchContext({ homeTeam: "A", awayTeam: "B", foundAnything: false, keyFactors: [], summary: "" }),
      true
    )
  );
  check(() =>
    assert.equal(
      isValidMatchContext({
        homeTeam: "A",
        awayTeam: "B",
        foundAnything: true,
        summary: "",
        keyFactors: [{ ...factor(), role: "kein-gueltiger-wert" }],
      }),
      false,
      "unbekannter Enum-Wert muss abgelehnt werden"
    )
  );

  // Richtung der Wirkung. Ein fehlender Heim-Stuermer senkt die Heim-Torerwartung.
  const homeForwardOut = aggregateFactors([factor({ role: "forward" })]);
  check(() => assert.ok(homeForwardOut.homeAttack < 0, "fehlender Stuermer senkt den Angriff"));
  check(() => assert.equal(homeForwardOut.homeDefense, 0, "Stuermer wirkt nicht defensiv"));

  // Ein fehlender Auswaerts-Torhueter erhoeht die Heim-Torerwartung -- genau der Kanal,
  // der der xG-Formkurve komplett fehlt.
  const awayKeeperOut = aggregateFactors([factor({ team: "away", role: "goalkeeper" })]);
  check(() => assert.ok(awayKeeperOut.awayDefense > 0, "fehlender Torhueter erhoeht Gegentore"));
  const awayKeeperExp = toLambdaExponents(awayKeeperOut);
  check(() => assert.ok(awayKeeperExp.home > 0, "und damit die Heim-Torerwartung"));
  check(() => assert.equal(awayKeeperExp.away, 0, "die Auswaerts-Torerwartung bleibt unberuehrt"));

  // Rueckkehrer drehen das Vorzeichen.
  const returning = aggregateFactors([factor({ category: "return", direction: "strengthens" })]);
  check(() => assert.ok(returning.homeAttack > 0, "Rueckkehrer hebt den Angriff"));

  // Sicherheitsgrad und Bedeutung skalieren monoton nach unten.
  const confirmedKey = Math.abs(aggregateFactors([factor()]).homeAttack);
  const likelyKey = Math.abs(aggregateFactors([factor({ certainty: "likely" })]).homeAttack);
  const reportedKey = Math.abs(aggregateFactors([factor({ certainty: "reported" })]).homeAttack);
  check(() => assert.ok(confirmedKey > likelyKey && likelyKey > reportedKey, "Sicherheit skaliert"));

  const regular = Math.abs(aggregateFactors([factor({ importance: "regular" })]).homeAttack);
  const squad = Math.abs(aggregateFactors([factor({ importance: "squad" })]).homeAttack);
  check(() => assert.ok(confirmedKey > regular && regular > squad, "Bedeutung skaliert"));

  // Abnehmender Grenzertrag: vier fehlende Stuermer sind nicht viermal so schlimm.
  const one = Math.abs(aggregateFactors([factor()]).homeAttack);
  const four = Math.abs(
    aggregateFactors([factor(), factor({ subject: "B" }), factor({ subject: "C" }), factor({ subject: "D" })])
      .homeAttack
  );
  check(() => assert.ok(four > one, "mehr Ausfaelle wirken staerker"));
  check(() => assert.ok(four < 4 * one, `aber unterlinear: ${four.toFixed(4)} statt ${(4 * one).toFixed(4)}`));

  // Leerer Kontext = keine Korrektur.
  const empty: LlmMatchContext = {
    homeTeam: "A",
    awayTeam: "B",
    foundAnything: false,
    keyFactors: [],
    summary: "",
  };
  const noAdj = toLlmAdjustment(empty);
  check(() => assert.equal(noAdj.homeLogAdj, 0));
  check(() => assert.equal(noAdj.awayLogAdj, 0));

  const untouched = applyAdjustment(1.8, 1.0, noAdj);
  check(() => assert.equal(untouched.lambdaHome, 1.8, "ohne Faktoren bleibt lambda gleich"));
  check(() => assert.equal(untouched.lambdaAway, 1.0));

  // Klammerung: selbst absurd viele Faktoren duerfen die Grenze nicht ueberschreiten.
  const many: LlmMatchContext = {
    ...empty,
    foundAnything: true,
    keyFactors: Array.from({ length: 25 }, (_, i) =>
      factor({ subject: `Spieler ${i}`, role: i % 2 === 0 ? "forward" : "midfielder" })
    ),
  };
  const clamped = toLlmAdjustment(many);
  check(() =>
    assert.ok(
      Math.abs(clamped.homeLogAdj) <= DEFAULT_LLM_MAX_LOG_ADJUSTMENT + 1e-12,
      `Klammerung greift: ${clamped.homeLogAdj}`
    )
  );

  // Anwendung: die geklammerte Korrektur wirkt multiplikativ und exakt. Nichts zwischen
  // Klammerung und Torerwartung darf noch an der Groesse drehen.
  const tight: LlmMatchContext = {
    ...empty,
    foundAnything: true,
    keyFactors: [
      factor({ role: "forward" }),
      factor({ role: "midfielder", subject: "B" }),
      factor({ team: "away", role: "goalkeeper", direction: "strengthens", subject: "C" }),
    ],
  };
  const tightAdj = toLlmAdjustment(tight);
  const applied = applyAdjustment(1.34, 1.3, tightAdj);
  check(() =>
    closeTo(applied.lambdaHome, 1.34 * Math.exp(tightAdj.homeLogAdj), 1e-12, "Heim exakt angewandt")
  );
  check(() =>
    closeTo(applied.lambdaAway, 1.3 * Math.exp(tightAdj.awayLogAdj), 1e-12, "Auswaerts exakt angewandt")
  );

  // Die Favoritensicherung ist am 2026-08-19 ausgebaut worden -- Begruendung und Messtabelle
  // stehen im Kopf von llmAdjustment.ts. Sie schuetzte das Tendenz-Etikett, das seit dem
  // Umbau gar nicht mehr bewertet wird, und verwarf dafuer in Tossup-Spielen die gesamte
  // Korrektur. Was bleibt, ist die Klammerung -- und die ist der Schutz, den dieser Test
  // festnagelt: egal welche Faktoren recherchiert werden, keine einzelne Ausgangs-
  // wahrscheinlichkeit darf sich um mehr als 20 Punkte bewegen. Ueber ein dichtes Raster
  // aller Lambda-Paare von 0,4 bis 3,0 liegt das gemessene Maximum bei 14,6 Punkten (bei
  // 3,00/3,00, also einem torreichen Gleichstand). Reisst dieser Test, ist die Klammerung
  // defekt.
  const MAX_SHIFT = 0.2;
  const rng = mulberry32(4242);
  let flipped = 0;
  let worstShift = 0;
  for (let trial = 0; trial < 300; trial++) {
    const lh = 0.4 + rng() * 2.6;
    const la = 0.4 + rng() * 2.6;
    const count = 1 + Math.floor(rng() * 4);
    const roles: LlmKeyFactor["role"][] = ["forward", "midfielder", "defender", "goalkeeper"];
    const factors = Array.from({ length: count }, (_, i) =>
      factor({
        subject: `S${i}`,
        team: rng() < 0.5 ? "home" : "away",
        role: roles[Math.floor(rng() * roles.length)],
        direction: rng() < 0.5 ? "weakens" : "strengthens",
      })
    );
    const adj = toLlmAdjustment({ ...empty, foundAnything: true, keyFactors: factors });
    const out = applyAdjustment(lh, la, adj);
    const before = outcomeMasses(buildDixonColesMatrix(lh, la));
    const after = outcomeMasses(buildDixonColesMatrix(out.lambdaHome, out.lambdaAway));
    worstShift = Math.max(
      worstShift,
      Math.abs(after.homeWinProb - before.homeWinProb),
      Math.abs(after.drawProb - before.drawProb),
      Math.abs(after.awayWinProb - before.awayWinProb)
    );
    if (argmaxOutcome(before) !== argmaxOutcome(after)) flipped++;
  }
  countChecks(300);
  check(() =>
    assert.ok(
      worstShift <= MAX_SHIFT,
      `groesste Verschiebung ${(worstShift * 100).toFixed(1)} Punkte -- Klammerung defekt`
    )
  );
  // Die Gegenprobe zum Ausbau: in knappen Spielen MUSS die Tendenz jetzt kippen koennen.
  // Baut jemand die Sicherung wieder ein, ohne die Messtabelle zu schlagen, faellt genau
  // dieser Check.
  check(() =>
    assert.ok(flipped > 0, "keine einzige Tendenz gekippt -- ist die Favoritensicherung zurueck?")
  );

  // Die Pipeline muss den Kontext auch tatsaechlich verwenden -- und ohne ihn identisch
  // rechnen wie vorher.
  const model = buildLeagueModel(loadAllMatches().filter((m) => m.season < "2025"));
  const withoutLlm = predictPipeline({
    model,
    homeTeam: "Bayern Munich",
    awayTeam: "Augsburg",
  });
  const withLlmContext = predictPipeline({
    model,
    homeTeam: "Bayern Munich",
    awayTeam: "Augsburg",
    llmContext: {
      ...empty,
      foundAnything: true,
      keyFactors: [factor({ role: "forward", importance: "key", certainty: "confirmed" })],
    },
  });
  check(() => assert.equal(withoutLlm.llmAdjustment, null, "ohne Kontext keine Korrektur"));
  check(() => assert.ok(withLlmContext.llmAdjustment !== null, "mit Kontext eine Korrektur"));
  check(() =>
    assert.ok(
      withLlmContext.expectedHomeGoals < withoutLlm.expectedHomeGoals,
      "fehlender Heim-Stuermer muss die Heim-Torerwartung senken"
    )
  );
  check(() =>
    closeTo(
      withLlmContext.formLambdaHome,
      withoutLlm.formLambdaHome,
      1e-12,
      "die Lambdas VOR der Korrektur bleiben unveraendert"
    )
  );
});
