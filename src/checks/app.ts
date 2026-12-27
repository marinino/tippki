// Die Seite: ZIP-Download, Ergebnis je Ausgang, Admin-Anmeldung.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";
import { join } from "node:path";
import { readKickoffSnapshots } from "../data/kickoffSnapshots";
import { displayNumbersFromLog, type LoggedRow } from "../data/displayPredictions";
import { DATA_FILES, isKnownDataFile } from "../data/dataFiles";
import { createZip, crc32 } from "../data/zip";
import {
  DEFAULT_OUTCOME_TEMPERATURE,
  applyOutcomeTemperature,
  argmaxCell,
  buildDixonColesMatrix,
  outcomeMasses,
  scoreProb,
  toScoreGrid,
} from "../model/scoreMatrix";
import { modeSuffix, scoresByOutcome, sideOf, type OutcomeSide } from "../app/lib/scoreByOutcome";
import { buildPriceSheet } from "../model/priceSheet";
import { mulberry32 } from "../eval/significance";
import {
  MIN_PASSWORD_LENGTH,
  MIN_TOKEN_SECRET_LENGTH,
  adminConfigProblem,
  checkPassword,
  isAdminConfigured,
  issueToken,
  verifyToken,
} from "../data/adminAuth";
import { createHmac } from "node:crypto";
import { check, section } from "./harness";

// Selbstgeschriebenes Archivformat: ein Fehler darin faellt nicht beim Erzeugen auf,
// sondern beim Entpacken -- moeglicherweise Monate spaeter, wenn jemand an die Daten will.
// Deshalb wird hier ein echtes Archiv gebaut und Byte fuer Byte gegengelesen.
section("ZIP-Buendel", () => {
  const inhalt = [
    { name: "fixtures.json", data: Buffer.from(JSON.stringify({ a: 1, b: "ü" }), "utf-8") },
    { name: "D1_2627.csv", data: Buffer.from("Div,Date\nD1,28/08/2026\n", "utf-8") },
    // Gut komprimierbar: die deflate-Groesse muss unter der Rohgroesse liegen.
    { name: "gross.txt", data: Buffer.from("x".repeat(50_000), "utf-8") },
    { name: "leer.txt", data: Buffer.alloc(0) },
  ];
  const zip = createZip(inhalt, new Date("2026-08-19T12:34:56Z"));

  // Signaturen: lokaler Kopf am Anfang, End-of-Central-Directory am Ende.
  check(() => assert.equal(zip.readUInt32LE(0), 0x04034b50));
  const eocdOffset = zip.length - 22;
  check(() => assert.equal(zip.readUInt32LE(eocdOffset), 0x06054b50));
  check(() => assert.equal(zip.readUInt16LE(eocdOffset + 8), inhalt.length));
  check(() => assert.equal(zip.readUInt16LE(eocdOffset + 10), inhalt.length));

  // Das zentrale Verzeichnis muss genau dort liegen, wo der Abschluss es behauptet, und
  // jeder Eintrag dort auf einen gueltigen lokalen Kopf zeigen. Genau diese beiden
  // Offsets sind es, an denen ein selbstgebautes ZIP typischerweise scheitert.
  const centralSize = zip.readUInt32LE(eocdOffset + 12);
  const centralStart = zip.readUInt32LE(eocdOffset + 16);
  check(() => assert.equal(centralStart + centralSize, eocdOffset));

  let cursor = centralStart;
  for (const erwartet of inhalt) {
    check(() => assert.equal(zip.readUInt32LE(cursor), 0x02014b50));
    const crcGespeichert = zip.readUInt32LE(cursor + 16);
    const komprimiert = zip.readUInt32LE(cursor + 20);
    const roh = zip.readUInt32LE(cursor + 24);
    const nameLen = zip.readUInt16LE(cursor + 28);
    const localOffset = zip.readUInt32LE(cursor + 42);
    const name = zip.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf-8");

    check(() => assert.equal(name, erwartet.name));
    check(() => assert.equal(roh, erwartet.data.length));
    check(() => assert.equal(crcGespeichert, crc32(erwartet.data)));
    check(() => assert.equal(zip.readUInt32LE(localOffset), 0x04034b50));

    // Und der eigentliche Test: die Daten wieder herausholen und vergleichen.
    const localNameLen = zip.readUInt16LE(localOffset + 26);
    const localExtraLen = zip.readUInt16LE(localOffset + 28);
    const datenStart = localOffset + 30 + localNameLen + localExtraLen;
    const roher = inflateRawSync(zip.subarray(datenStart, datenStart + komprimiert));
    check(() => assert.ok(roher.equals(erwartet.data), `${name} entpackt nicht identisch`));

    cursor += 46 + nameLen;
  }
  check(() => assert.equal(cursor, eocdOffset));

  // Der UTF-8-Merker im Flag-Feld -- ohne ihn zeigen Archivprogramme Umlaute in
  // Dateinamen als Buchstabensalat.
  check(() => assert.equal(zip.readUInt16LE(6) & 0x0800, 0x0800));

  // Ein leeres Archiv muss gueltig bleiben, nicht abstuerzen.
  const leer = createZip([]);
  check(() => assert.equal(leer.length, 22));
  check(() => assert.equal(leer.readUInt32LE(0), 0x06054b50));

  // Bekannte CRC32-Pruefwerte, damit die Tabelle nicht unbemerkt kippt.
  check(() => assert.equal(crc32(Buffer.from("", "utf-8")), 0));
  check(() => assert.equal(crc32(Buffer.from("123456789", "utf-8")), 0xcbf43926));
  check(() => assert.equal(crc32(Buffer.from("The quick brown fox jumps over the lazy dog")), 0x414fa339));

  // Die Dateiliste des Download-Panels muss zu dem passen, was wirklich unter data/
  // liegt -- ein Eintrag, den es nicht gibt, waere ein toter Link im Panel.
  for (const f of DATA_FILES) {
    check(() => assert.ok(isKnownDataFile(f.name), `${f.name} nicht in der Freigabeliste`));
  }
  // Und nichts anderes kommt durch. Der Name aus dem Request landet sonst im Dateisystem.
  check(() => assert.equal(isKnownDataFile("../.env"), false));
  check(() => assert.equal(isKnownDataFile("../../.env.local"), false));
  check(() => assert.equal(isKnownDataFile("D1_2627.csv"), true));
  check(() => assert.equal(isKnownDataFile("beliebig.json"), false));
});

section("Ergebnis je Ausgang", () => {
  // Die Karte zeigt zu Heimsieg, Remis und Auswaertssieg je das wahrscheinlichste Ergebnis
  // (src/app/lib/scoreByOutcome.ts). Damit das eine Umformung ist und keine Behauptung,
  // muessen drei Dinge gelten: jeder Eintrag ist das echte Maximum seines Ausgangs ueber die
  // VOLLE Matrix, das haeufigste Ergebnis ist einer der drei, und wo die Daten nicht reichen
  // (Logzeilen mit zehn Ergebnissen), bleibt das Feld leer, statt falsch zu sein.
  const sides: OutcomeSide[] = ["home", "draw", "away"];
  const rng = mulberry32(20261118);
  let leftEmpty = 0;

  for (let trial = 0; trial < 200; trial++) {
    const lambdaHome = 0.3 + rng() * 3.7;
    const lambdaAway = 0.3 + rng() * 3.7;
    const label = `${lambdaHome.toFixed(3)}/${lambdaAway.toFixed(3)}`;
    // Derselbe Weg wie in predictPipeline: Matrix, dann Temperatur, dann Preisblatt.
    const matrix = buildDixonColesMatrix(lambdaHome, lambdaAway);
    applyOutcomeTemperature(matrix, DEFAULT_OUTCOME_TEMPERATURE);
    const sheet = buildPriceSheet(matrix);

    const truth: Record<OutcomeSide, { score: string; prob: number }> = {
      home: { score: "", prob: -1 },
      draw: { score: "", prob: -1 },
      away: { score: "", prob: -1 },
    };
    for (let h = 0; h <= matrix.maxGoals; h++) {
      for (let a = 0; a <= matrix.maxGoals; a++) {
        const p = scoreProb(matrix, h, a);
        const t = truth[sideOf(h, a)];
        if (p > t.prob) {
          t.prob = p;
          t.score = `${h}:${a}`;
        }
      }
    }

    // Live, Schnappschuss und Simulator: 20 Ergebnisse plus Ausschnitt 0-5. Nie leer.
    const live = scoresByOutcome(sheet.correctScore, toScoreGrid(matrix, 5));
    for (const side of sides) {
      check(() => assert.equal(live[side]?.score, truth[side].score, `${side} bei ${label}`));
      check(() => assert.equal(live[side]?.prob, truth[side].prob, `${side}-Wahrscheinlichkeit bei ${label}`));
    }
    const top = sides.map((s) => live[s]!).reduce((x, y) => (y.prob > x.prob ? y : x));
    check(() => assert.equal(top.score, argmaxCell(matrix), `Haeufigstes nicht unter den dreien bei ${label}`));

    // Logzeile: zehn Ergebnisse, kein Ausschnitt. Was da ist, stimmt; was fehlt, bleibt leer.
    const logged = scoresByOutcome(sheet.correctScore.slice(0, 10), []);
    for (const side of sides) {
      if (logged[side] === null) leftEmpty++;
      else check(() => assert.equal(logged[side]!.score, truth[side].score, `Logzeile ${side} bei ${label}`));
    }
  }
  // Sonst prueft der Logzeilen-Teil nur den Fall, in dem nichts fehlt.
  check(() => assert.ok(leftEmpty > 0, "in 200 Faellen fehlte nie ein Ausgang in den Top 10 -- Test zu zahm"));

  // Der Fall, fuer den es die Zeile gibt: Heimsieg ist der wahrscheinlichste Ausgang, das
  // haeufigste Einzelergebnis trotzdem ein Remis -- und je Ausgang steht ein Sieg-Ergebnis.
  const typical = buildDixonColesMatrix(2.1, 1.1);
  applyOutcomeTemperature(typical, DEFAULT_OUTCOME_TEMPERATURE);
  const masses = outcomeMasses(typical);
  const [modeHome, modeAway] = argmaxCell(typical).split(":").map(Number);
  const typicalScores = scoresByOutcome(buildPriceSheet(typical).correctScore, toScoreGrid(typical, 5));
  check(() => assert.ok(masses.homeWinProb > masses.drawProb && masses.homeWinProb > masses.awayWinProb));
  check(() => assert.equal(sideOf(modeHome, modeAway), "draw", "Haeufigstes ist hier ein Remis"));
  check(() => assert.equal(typicalScores.home?.score, "2:1", "bester Heimsieg bei 2,1 : 1,1"));
  check(() => assert.match(modeSuffix(typicalScores, argmaxCell(typical)), /^ · \d+%$/));
  check(() => assert.equal(modeSuffix(typicalScores, "7:7"), "", "unbekanntes Ergebnis: keine Zahl"));

  // Der echte Bestand: jede Logzeile und jeder Schnappschuss liefert das gespeicherte
  // haeufigste Ergebnis als groesstes der drei, und ein Schnappschuss laesst keinen Ausgang leer.
  const rows = readFileSync(join(process.cwd(), "data", "forward_log.jsonl"), "utf-8")
    .split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as LoggedRow)
    .filter((r) => r.variants?.model?.topScores);
  const shown = [
    ...rows.map((r) => displayNumbersFromLog(r)),
    ...readKickoffSnapshots().map((s) => s.numbers),
  ];
  for (const n of shown) {
    const scores = scoresByOutcome(n.prices.correctScore, n.scoreGrid);
    const present = sides.flatMap((s) => (scores[s] ? [scores[s]!] : []));
    const largest = present.reduce((x, y) => (y.prob > x.prob ? y : x));
    check(() => assert.equal(largest.score, n.mostLikelyScore, "gespeichertes Haeufigstes nicht das groesste"));
    if (n.scoreGrid.length > 0) check(() => assert.equal(present.length, 3, "Schnappschuss mit leerem Ausgang"));
  }
});

section("Admin-Token verraet das Passwort nicht", () => {
  const saved = {
    password: process.env.ADMIN_PASSWORD,
    secret: process.env.ADMIN_TOKEN_SECRET,
  };
  const setEnv = (password: string | undefined, secret: string | undefined) => {
    if (password === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = password;
    if (secret === undefined) delete process.env.ADMIN_TOKEN_SECRET;
    else process.env.ADMIN_TOKEN_SECRET = secret;
  };

  const PASSWORT = "ein-langes-testpasswort-2026";
  const GEHEIMNIS = "a".repeat(MIN_TOKEN_SECRET_LENGTH) + "-geheimnis";
  const jetzt = new Date("2026-09-16T12:00:00Z");

  try {
    // Konfiguration: ohne Geheimnis, mit zu kurzem Passwort oder mit dem Passwort als
    // Geheimnis gibt es keinen Admin-Modus -- und jedes Mal einen benannten Grund.
    setEnv(undefined, undefined);
    check(() => assert.equal(isAdminConfigured(), false));
    setEnv(PASSWORT, undefined);
    check(() => assert.ok(adminConfigProblem()!.includes("ADMIN_TOKEN_SECRET")));
    setEnv("x".repeat(MIN_PASSWORD_LENGTH - 1), GEHEIMNIS);
    check(() => assert.ok(adminConfigProblem()!.includes("kuerzer")));
    setEnv("x".repeat(MIN_PASSWORD_LENGTH), "y".repeat(MIN_TOKEN_SECRET_LENGTH - 1));
    check(() => assert.ok(adminConfigProblem()!.includes("ADMIN_TOKEN_SECRET")));
    setEnv(GEHEIMNIS, GEHEIMNIS);
    check(() => assert.ok(adminConfigProblem()!.includes("nicht dasselbe")));
    setEnv(PASSWORT, GEHEIMNIS);
    check(() => assert.equal(adminConfigProblem(), null));

    // Der Normalweg.
    check(() => assert.equal(checkPassword(PASSWORT), true));
    check(() => assert.equal(checkPassword(PASSWORT + "x"), false));
    check(() => assert.equal(checkPassword(undefined), false));
    const token = issueToken(jetzt);
    check(() => assert.equal(verifyToken(token, jetzt), true));

    // Ablaufzeit laesst sich ohne Geheimnis nicht verlaengern.
    const [payload, signature] = [token.slice(0, token.lastIndexOf(".")), token.slice(token.lastIndexOf(".") + 1)];
    check(() => assert.equal(verifyToken(`${Number(payload) + 86400}.${signature}`, jetzt), false));
    check(() => assert.equal(verifyToken(token, new Date((Number(payload) + 1) * 1000)), false));

    // Der Angriff aus der Fragerunde: mit dem Token und dem RICHTIGEN Passwort die Signatur
    // nachrechnen. Frueher traf das -- es war exakt die Signatur. Ohne Geheimnis darf es
    // nicht treffen, sonst liesse sich jeder Kandidat offline pruefen.
    check(() => {
      const alterWeg = createHmac("sha256", PASSWORT).update(`tippki-admin-v1|${payload}`).digest("hex");
      assert.notEqual(alterWeg, signature, "Token laesst sich mit dem Passwort allein nachrechnen");
    });

    // Neues Passwort oder neues Geheimnis entwertet alle ausgegebenen Token.
    setEnv(PASSWORT + "-neu", GEHEIMNIS);
    check(() => assert.equal(verifyToken(token, jetzt), false, "neues Passwort, altes Token gilt noch"));
    setEnv(PASSWORT, GEHEIMNIS + "-neu");
    check(() => assert.equal(verifyToken(token, jetzt), false, "neues Geheimnis, altes Token gilt noch"));
  } finally {
    setEnv(saved.password, saved.secret);
  }
});
