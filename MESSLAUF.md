# Messlauf zu den eingefrorenen Punkten 1, 6, 15 und 18

Die Konfiguration ist seit dem 19.08.2026 eingefroren (`SAISONBETRIEB.md`). Umgestellt wird
frühestens zur Saison 2027/28. Gemessen werden darf vorher, und ohne Messung gäbe es im
Sommer keine Grundlage für eine Umstellung. Dieses Dokument legt **vor** dem Lauf fest, was
gemessen wird und wann ein Ergebnis zählt. Die Ergebnisse stehen darunter.

---

> **Code entfernt am 27.12.2026.** Dieser Messlauf ist abgeschlossen, deshalb liegen
> `npm run messlauf` und `src/scripts/messlauf.ts` nicht mehr im Projekt. Zurückholen lässt sich alles aus Commit `237276c`, zum Beispiel mit
> `git show 237276c:<Pfad>`.

## Plan (festgelegt am 18.11.2026, vor dem ersten Lauf)

**Daten.** Nur `VALIDATION_SEASONS` (2018 bis 2022). Die Testsaisons 2023 bis 2025 und die
laufende Saison 2026/27 werden **nicht** angefasst. Sie sind die Bestätigung im Sommer, mit
der dann festgelegten Konfiguration, genau einmal.

**Aufbau.** Walk-forward wie `npm run walk-forward`: vor jedem Block von 9 Spielen neu
fitten, mit allem davor Gespielten. Fit-Einstellung wie produktiv (500 Tage, Ridge 8).
Bewertet werden nur Spiele mit Buchmacherquote, wie in jedem Backtest dieses Projekts.

**Bezug.** Die produktive Variante: rohe Form (`mean(xG − xGA)` der letzten bis zu 3 Spiele
dieser Saison), Gewicht 0,2, keine Klammer, Ridge-Ziel 0 für alle Teams.

**Kandidaten.** Genau diese sieben Tests, keine weiteren:

| Kürzel | Punkt | Variante |
|---|---|---|
| A1 | 1 | Form als Residuum (`computeXgFormResidual`, eigenes Niveau der letzten 17 Spiele abgezogen) |
| A2 | 1 | Form „gegen Erwartung“: je Fensterspiel (xG eigen − xG Gegner) − (λ eigen − λ Gegner), λ aus dem Walk-forward-Modell vor jenem Spiel, ohne Form; davon das Mittel |
| B1 | 6 | rohe Form, Exponent `0,2 × Form` auf ±0,15 geklammert |
| B2 | 6 | rohe Form, Exponent auf ±0,25 geklammert |
| C1 | 18 | geteilte Form: λ_heim × exp(0,2 × (Angriff_heim + Abwehr_gast)), λ_gast entsprechend. Angriff = mittleres xG im Fenster − μ, Abwehr = mittleres xGA im Fenster − μ, μ = mittleres xG je Team und Spiel über alle Spiele vor Saisonbeginn |
| C1-OU | 18 | dieselbe Variante, Zielgröße LogLoss „mehr als 2,5 Tore“ (die eigentliche Hypothese von Punkt 18) |
| D1 | 15 | Rückkehrer (Team spielt diese Saison, fehlte in der Vorsaison, kommt in älteren Daten vor): Ridge zieht zu `promotedTeamDefault` statt zum Ligadurchschnitt, die ganze Saison über |

Alle Varianten benutzen dasselbe Formfenster wie die Produktion (bis zu 3 Spiele dieser
Saison, strikt vor Anpfiff).

**Kennzahlen.** Primär 1X2-RPS (für C1-OU: LogLoss Über/Unter 2,5). Daneben berichtet, ohne
Entscheidungskraft: 1X2-LogLoss, LogLoss Über/Unter 2,5, LogLoss exaktes Ergebnis. Δ =
Bezug − Kandidat, positiv heißt: der Kandidat ist besser. Gepaarter Bootstrap
(`pairedBootstrap`, Standardseed).

**Entscheidungsregel.** Ein Kandidat ist ein Kandidat für die Bestätigung im Sommer, wenn
1. Δ der primären Kennzahl positiv ist **und** das Holm-korrigierte p über alle sieben
   Tests unter 0,05 liegt, **und**
2. der 1X2-LogLoss nicht signifikant schlechter ist (rohes p < 0,05 in die falsche
   Richtung schließt aus).

Alles andere ist „kein Nachweis“, ausdrücklich nicht „kein Effekt“. Liegen mehrere
Kandidaten aus verschiedenen Punkten vor, wird ihre Kombination auf Validation nur
**beschrieben**. Entschieden wird sie im Sommer auf Test und Vorwärtssaison.

**Konsistenzprüfungen, vor dem Lesen der Ergebnisse.** Schlägt eine fehl, zählt der Lauf
nicht:
1. Der Bezug im Messskript ist bitgleich mit `evaluateRun` in der produktiven Einstellung.
2. Das Formfenster im Messskript (aus den Kontexten der Saison gebaut) ergibt für
   xG − xGA dieselbe rohe Form wie `computeXgForm`. Abweichungen werden gezählt und berichtet.
3. D1 mit leerer Rückkehrerliste ist bitgleich mit dem Bezug. Das belegt, dass die neue
   Fit-Option ohne Angabe nichts tut.
4. Die produktiven Vorhersagen von Spieltag 10 sind vor und nach der Fit-Option bitgleich,
   und der `configHash` bleibt `3cc0ddad`.

**Was nicht gemessen wird.** Punkt 19 (Reihenfolge im LLM-Mapping): der LLM-Layer lässt sich
nicht backtesten. Punkt 2 (Rest): betrifft nur einen fehlerhaften Datenstand, den es
historisch nicht gibt. Kein Nachjustieren von Gewichten, Klammerbreiten oder μ nach dem
Lauf. Wer eine andere Variante sehen will, schreibt sie als neuen Plan auf.

---

## Ergebnisse (Lauf vom 18.11.2026, `npm run messlauf`)

**Konsistenzprüfungen: alle bestanden.**
1. Der Bezug über den Variantenpfad ist bitgleich mit `evaluateRun`.
2. Das Formfenster im Messskript stimmt in **3.060 von 3.060** Fällen exakt mit
   `computeXgForm` überein, kein Fenster mit fehlendem xG.
3. Ridge-Ziel 0 für alle Rückkehrer ist bitgleich mit dem Bezug. Die neue Fit-Option ist
   also inert.
4. Spieltag 10 ist vor und nach der Fit-Option bitgleich, alle neun Partien samt sämtlicher
   Teamstärken, `configHash` `3cc0ddad`.

Rückkehrer in Validation: 2019 Köln und Paderborn, 2020 Stuttgart, 2022 Schalke und Werder.

Bezug (produktiv), n = 1.224 Spiele mit Quote: RPS 0,2049, LogLoss 0,9959, Ü/U-LogLoss
0,6712, LogLoss exaktes Ergebnis 3,0910.

Δ = Bezug − Kandidat, positiv = Kandidat besser. Holm über die sieben primären Tests.

| | primär | Δ primär [95 %-KI] | p | Holm-p | Δ LogLoss (p) | Δ Ü/U (p) | Δ Ergebnis | Urteil |
|---|---|---|---|---|---|---|---|---|
| A1 Residuum | RPS | −0,0013 [−0,0034; +0,0009] | 0,25 | 1,00 | −0,0014 (0,71) | +0,0020 (0,66) | +0,0126 | kein Nachweis |
| A2 gegen Erwartung | RPS | −0,0014 [−0,0035; +0,0007] | 0,19 | 1,00 | −0,0026 (0,50) | +0,0001 (0,97) | +0,0085 | kein Nachweis |
| B1 Klammer ±0,15 | RPS | +0,0001 [−0,0015; +0,0018] | 0,90 | 1,00 | +0,0033 (0,37) | +0,0081 (0,022) | +0,0243 | kein Nachweis |
| B2 Klammer ±0,25 | RPS | +0,0004 [−0,0006; +0,0015] | 0,49 | 1,00 | +0,0037 (0,13) | +0,0047 (0,045) | +0,0168 | kein Nachweis |
| C1 geteilte Form | RPS | −0,0005 [−0,0013; +0,0002] | 0,16 | 1,00 | −0,0028 (0,22) | −0,0102 (0,19) | −0,0143 | kein Nachweis |
| C1-OU geteilte Form | Ü/U | −0,0102 [−0,0251; +0,0049] | 0,19 | 1,00 | −0,0028 (0,22) | −0,0102 (0,19) | −0,0143 | kein Nachweis |
| D1 Rückkehrer | RPS | +0,0001 [−0,0001; +0,0003] | 0,46 | 1,00 | +0,0002 (0,54) | −0,0003 (0,015) | −0,0008 | kein Nachweis |

Beschreibend, D1 nur auf Spielen mit Rückkehrer-Beteiligung: erste rund 10 Wochen n = 43,
ΔRPS +0,0028 [−0,0006; +0,0064], p = 0,11; ganze Saison n = 166, ΔRPS +0,0005, p = 0,49.

### Was das heißt

**Nach der vorab festgelegten Regel: kein Kandidat.** Keine der sieben Varianten verbessert
den 1X2-RPS nachweisbar, das kleinste Holm-p ist 1,00. Das ist „kein Nachweis“, nicht
„kein Effekt“: auf 1.224 Spielen sind Unterschiede um 0,001 RPS nicht auflösbar.

Einzeln:
- **Punkt 1 (doppelte Zählung):** beide Ersatzformen sind im 1X2 tendenziell *schlechter*
  (−0,0013 und −0,0014), im exakten Ergebnis etwas besser. Die doppelte Zählung kostet hier
  messbar nichts. Ein Grund, die Form umzubauen, ergibt sich daraus nicht.
- **Punkt 18 (geteilte Form):** die Hypothese war, dass die geteilte Form den
  Über/Unter-Markt verbessert. Die Richtung ist umgekehrt: Ü/U −0,0102, also schlechter,
  ebenso 1X2 und exaktes Ergebnis. Nicht signifikant, aber nichts spricht dafür.
- **Punkt 15 (Rückkehrer):** über alle Spiele praktisch null, weil es nur fünf
  Rückkehrer-Saisons gibt. Auf deren ersten zehn Wochen +0,0028 RPS bei n = 43, p = 0,11.
  Die Richtung passt zum Befund, die Fallzahl reicht nicht.
- **Punkt 6 (Klammer):** im 1X2 neutral. Siehe nächster Abschnitt.

### Explorativ, ohne Entscheidungskraft: die Klammer und die Verteilungsmärkte

Beide Klammervarianten verbessern die Märkte, die von der ganzen Verteilung abhängen:
Ü/U-LogLoss +0,0081 (B1, p = 0,022) und +0,0047 (B2, p = 0,045), exaktes Ergebnis +0,024
und +0,017. Das 1X2 bleibt gleich. Das passt zum Mechanismus aus Punkt 6: eine extreme
Form treibt λ über 5 oder 6, und dann liegt die Torsumme weit daneben, während die
Tendenz ohnehin klar ist.

Das ist **kein Ergebnis dieses Laufs**. Ü/U und exaktes Ergebnis waren Nebenkennzahlen, es
gab 21 davon, und zwei p-Werte um 0,02 bis 0,05 sind unter so vielen Vergleichen zu
erwarten. Es ist eine Hypothese, die erst hier entstanden ist, und sie wird deshalb neu
festgelegt und auf anderen Daten geprüft:

**Folgeplan (festgelegt am 18.11.2026, nach diesem Lauf):** Im Sommer 2027, einmal, auf den
Testsaisons 2023 bis 2025: B1 (Klammer ±0,15) gegen den Bezug, Zielgröße Ü/U-LogLoss,
einseitig, α = 0,05. Zusätzlich darf der 1X2-RPS nicht signifikant schlechter sein.
Ausgewählt nach der Zielgröße auf Validation (+0,0081 gegen +0,0047 für ±0,25); im 1X2
sind beide unauffällig. Gewählt wird das hier und jetzt, nicht nach dem Testlauf. Die Vorwärtssaison 2026/27 kommt
als zweite Bestätigung dazu, sobald sie abgeschlossen ist.

---

# Messplan 2: der Kandidat für die Saison 2027/28

Festgelegt am **19.11.2026**, vor Spieltag 10 der Saison 2026/27. Code: `src/model/candidate.ts`
(der Kandidat), `src/scripts/candidate.ts` (`npm run kandidat`, die Auswertung) und der
selfCheck-Abschnitt „Kandidat 2027/28 festgeschrieben“, der den Abdruck `f89c6088` festhält.
Herkunft der drei Änderungen: die Hebelmessung vom selben Tag (Bundesliga-Validation) und
`RECHERCHE.md` (fünf Ligen, 2014/15 bis 2022/23).

## Der Kandidat (K1)

Drei Änderungen gegenüber der Produktion (configHash `3cc0ddad`), sonst alles gleich:

| | Produktion | Kandidat | Begründung |
|---|---|---|---|
| Fit-Ziel | Tore | 50 % Tore, 50 % xG | Im August an der Saisongrenze leicht positiv, am 19.11. walk-forward bestätigt (LogLoss +0,0032, p 0,01) |
| Form | exp(0,2 · Form) auf die eigene Torerwartung | dieselbe Verschiebung nur auf log(λHeim/λGast), die Summe bleibt fest | Form trägt keine Information über die Toranzahl (RECHERCHE.md, Abschnitt 4); produktiv bläht sie die Torsumme auf |
| Temperatur | T = 1,20, zur Gleichverteilung | T = 1,25, zur Grundrate der Trainingsspiele | Die alte nimmt dem Heimsieg im Schnitt 1,5 Prozentpunkte (VERBESSERUNGEN.md, Punkt 21). T gescannt, Regel vor dem Lauf: kleinster 1X2-LogLoss |

Unverändert bleiben 500 Tage, Ridge 8, die xG-Form der letzten bis zu 3 Spiele, ρ = −0,15,
maxGoals 10 und der Verzicht auf einen Draw-Boost. Der LLM-Layer gehört auf keiner Seite dazu,
er wird im Vorwärts-Log getrennt bewertet.

**Eine Entscheidung beim Festschreiben, offen festgehalten:**

- Vorgesehen war zuerst ρ = −0,05, das Optimum über fünf Ligen.
- Je Liga trägt das aber nur außerhalb der Bundesliga (RECHERCHE.md, Abschnitt 2). In der
  Bundesliga sind 1:0 und 0:1 viel seltener, und −0,15 passt dort besser.
- Die Kontrolle im Kandidaten auf der Validation zeigte dasselbe. ρ wurde deshalb vor dem
  Festschreiben auf den produktiven Wert zurückgesetzt, und T wurde danach gescannt.
- Beides ist eine Entscheidung auf derselben Validation, die damit endgültig verbraucht ist.

**Auf Validation** (2019 bis 2022, 1.224 Spiele mit Marktmittel-Schlusskurs; der Kandidat wurde
dort zusammengesetzt, die Zahlen sind deshalb zu optimistisch):

| | Kandidat gegen Produktion |
|---|---|
| exaktes Ergebnis | +0,031 [+0,014; +0,048] |
| 1X2-LogLoss | +0,0063 (p 0,049) |
| RPS | +0,0013 (p 0,07) |
| Über/Unter 2,5 | +0,011 (p 0,09) |

Der Abstand zum Markt sinkt im 1X2-LogLoss von 0,0123 auf 0,0060 und bei Über/Unter von
0,0218 auf 0,0104. Die uneinigen Spiele gehen von 156 auf 140 zurück, der Rückstand darin von
+0,018 auf +0,010.

## Daten

1. **Test:** Saisons 2023/24 bis 2025/26, walk-forward, Messlatte wie überall das
   Marktmittel zum Anpfiff (100 % Abdeckung).
2. **Vorwärts:** Saison 2026/27, alle Spiele ab dem 20.11.2026. Der erste Anpfiff ist um
   20:30 Uhr, Bayern gegen Köln. Gerechnet wird walk-forward, nach dem letzten Spieltag.
   - Bedingung: Der Commit, der `src/model/candidate.ts` einführt, liegt vor diesem Anpfiff.
     Die Auswertung prüft das gegen git und verweigert sonst.
   - Wird später committet, vorher `firstEvaluatedKickoff` auf den ersten Anpfiff nach dem
     Commit setzen und den Abdruck im selben Commit nachziehen. Danach nie wieder.
3. Die Bundesliga-Validation (2018 bis 2022) ist verbraucht und zählt nicht.

## Kennzahlen und Entscheidungsregel

- **K1, Kandidat gegen Produktion.**
  - Primär: LogLoss auf dem exakten Ergebnis, Test und Vorwärts zusammen, einseitig,
    gepaarter Bootstrap mit Standardseed.
  - Warum diese Kennzahl: Der Kandidat verändert die ganze Verteilung, und der LogLoss auf der
    vollen Matrix ist die strikt propere Bewertung genau dieser Verteilung. Preisblatt,
    Torsumme und Handicap werden aus ihr gelesen. Sie hat außerdem die meiste Trennschärfe:
    Auf Validation liegt der Standardfehler bei rund 0,009. Hält der Effekt, wäre z auf rund
    1.140 Spielen etwa 3,4. Bei halbem Effekt sinkt die Chance auf einen Nachweis auf etwa die
    Hälfte.
  - Ausschluss: 1X2-LogLoss oder RPS signifikant schlechter, zweiseitig p < 0,05 in die
    falsche Richtung.
- **B1, Klammer ±0,15.** Unverändert aus dem Folgeplan vom 18.11.: Über/Unter-LogLoss,
  einseitig, nur Test. Ausschluss: RPS signifikant schlechter. Die Vorwärtssaison wird
  berichtet, ohne Entscheidungskraft.
- **Holm über K1 und B1, α = 0,05.** Das macht B1 strenger als am 18.11. festgelegt, nie
  lockerer.
- **Entscheidung:**
  - Besteht K1, wird der Kandidat zur Saison 2027/28 produktiv, mit neuem configHash und neuem
    Freeze. Seit Spieltag 11 rechnet er ohnehin live (Nachtrag unten), dann bleibt er.
  - Besteht nur B1, wird die Klammer produktiv.
  - Sonst bleibt die Produktion. Das heißt „kein Nachweis“, nicht „kein Effekt“.
- **Berichtet, ohne Entscheidungskraft:** RPS, 1X2-LogLoss, Über/Unter, Handicap, der Abstand
  zum Markt je Datensatz, die mittlere 1X2-Masse und die uneinigen Spiele.

## Ablauf und Sperren

- `npm run kandidat -- --bestaetigung` läuft genau einmal, nach dem letzten Spieltag 2026/27.
  Vorher verweigert das Skript, ebenso bei einem Abdruck ungleich `f89c6088` oder ohne
  passenden Commit.
- `npm run kandidat -- --trockenlauf` spielt denselben Weg auf Validation-Saisons durch
  (2020 und 2021 als Test, 2022 ab November als Vorwärts) und entscheidet nichts.
- `npm run kandidat` und `--temperatur-scan` zeigen, wie der Kandidat auf Validation
  zustande kam.
- Beim Festschreiben lag der Kandidat nicht im Vorhersageweg. Die Vorhersagen von Spieltag 10
  waren vor und nach der Änderung byte-gleich (`npm run predict`), der configHash blieb
  `3cc0ddad`.

**Nachtrag 19.11.2026, später am Tag:**

- Der Kandidat rechnet ab Spieltag 11 live (SAISONBETRIEB.md, „Umstellung ab Spieltag 11“,
  `src/model/livePipeline.ts`, Hash `59ddd123`).
- An diesem Messplan ändert das nichts: Kandidat und eingefrorene Pipeline 2026 werden beide
  walk-forward nachgerechnet, unabhängig davon, welche live lief. Regel, Kennzahlen, Daten und
  Sperren bleiben, wie oben festgelegt.
- Der Kandidat selbst ist unverändert, der Abdruck bleibt `f89c6088`.

## Was nicht dazugehört

- **Der LLM-Layer:** Er wird im Vorwärts-Log getrennt bewertet.
- **Der Endspurt-Effekt auf die Torsumme** (RECHERCHE.md, Abschnitt 5): eine Hypothese für die
  fünf Ligen 2023 bis 2025, mit eigenem Plan, sobald die Mehrliga-Messbasis steht.
- **Das überschätzte 0:0 in der Bundesliga:** offen, VERBESSERUNGEN.md Punkt 22.
- **Nachjustieren:** Nach dem Festschreiben wird nichts mehr gedreht. Ein geänderter Kandidat
  ist ein neuer Messplan.

---

# Mehrliga-Messbasis

Eingerichtet am **19.11.2026**.

- **Code:** `src/data/leagues.ts` (Daten), `src/eval/leagueBacktest.ts` (Walk-forward und
  Sperre), `npm run ligen` (Auswertung) und der selfCheck-Abschnitt „Mehrliga-Messbasis“.
- **Daten:** football-data.co.uk, Premier League, La Liga, Serie A und Ligue 1, 2014/15 bis
  2025/26. Sie liegen unter `ligen/` und nicht unter `data/`, weil `data/` ins Serverbündel
  geht. Die Bundesliga kommt unverändert aus `data/`.
- **Wozu:** Auf 1.529 Bundesliga-Spielen sind Unterschiede um 0,001 RPS nicht auflösbar. Der
  Messlauf vom 18.11. ging deshalb siebenmal ohne Nachweis aus. Mit den vier anderen Ligen gibt
  es rund sechsmal so viele Spiele.
- **Was sie nicht ersetzt:** die Bundesliga selbst. ρ zum Beispiel ist ligaabhängig
  (RECHERCHE.md, Abschnitt 2).

## Was wofür da ist

| Saisons | Rolle | Bundesliga | vier andere Ligen |
|---|---|---|---|
| 2014/15, 2015/16 | Anlauf, nie bewertet | Training | Training |
| 2016/17 bis 2022/23 | Entwicklung: messen, vergleichen, wählen | 2.142 Spiele, die verbrauchte Validation 2018–2022 eingeschlossen | 10.539 Spiele |
| 2023/24 bis 2025/26 | Holdout | Testsaisons von Messplan 2, nur dort | Bestätigung künftiger Messpläne, 4.338 Spiele |
| 2026/27 | Vorwärtssaison | Messplan 2 und Vorwärts-Log | nicht geladen |

**Regeln:**

- **Holdout nur mit Messplan.** Er öffnet sich nur mit dem Namen eines vorab hier festgelegten
  Messplans (`holdoutPlan` in `leagueWalkForward`). Jede Öffnung wird ausgegeben. Anlauf und
  Vorwärtssaison sind auch mit Plan gesperrt, selfCheck prüft beides.
- **Einmal je Frage.** Wer nach einem Holdout-Lauf an derselben Frage weiterdreht, hat danach
  keinen Holdout mehr.
- **Bisher geöffnet:** am 09.12.2026 für Messplan 3, Teil B, in Premier League, La Liga,
  Serie A und Ligue 1, alle drei Saisons. Gezeigt hat der Lauf nur die vier Ecken der
  Ergebnismatrix, die Remis und das Torniveau. Ergebnisse wie 2:1 oder 2:2 blieben ungesehen
  (Nächste Fragen, Punkt 6).
- **Die Bundesliga-Testsaisons gehören Messplan 2.** Sie laufen über `npm run kandidat` und
  nicht über diese Basis.
- **Messlatte:**
  - in der Entwicklung die Pinnacle-Schlussquote, die alle Spiele abdeckt (das Marktmittel
    steht erst ab 2019/20 in den Dateien);
  - im Holdout das Marktmittel mit 100 % Abdeckung, weil Pinnacle dort nur noch 83 bis 85 %
    abdeckt.
- **Außerhalb der Bundesliga gibt es kein xG.**
  - Das Fit-Ziel „blend“ rechnet dort mit Toren.
  - Die Form kommt aus Torschüssen aufs Tor, umgerechnet mit Toren je Torschuss der Vorsaisons.
    So bedeutet das produktive Gewicht 0,2 dort dasselbe.
  - Die Saison kommt aus dem Spiel. 2019/20 lief in England, Spanien und Italien bis in den
    Sommer 2020.

## Erster Lauf (19.11.2026, Entwicklung)

Nachgerechnet mit der Recherche (Basismodell, LogLoss auf dem exakten Ergebnis): je Liga
höchstens 0,0002 Abweichung. Die Repo-Fassung rechnet also dasselbe wie die Einmal-Skripte. Die
Bundesliga läuft über den Mehrliga-Weg Feld für Feld wie der produktive Walk-forward (selfCheck).

**Ausgangsstand, Produktion gegen Pinnacle** (positiv = Markt besser; außerhalb der Bundesliga
mit Torschuss-Form):

| | Bundesliga | Premier League | La Liga | Serie A | Ligue 1 | alle fünf |
|---|---|---|---|---|---|---|
| RPS | +0,0037 | +0,0060 | +0,0064 | +0,0075 | +0,0066 | +0,0062 |
| 1X2-LogLoss | +0,0139 | +0,0219 | +0,0219 | +0,0258 | +0,0238 | +0,0217 |
| Über/Unter-LogLoss | +0,0187 | +0,0131 | +0,0217 | +0,0235 | +0,0274 | +0,0209 |

Die Bundesliga liegt am nächsten am Markt. Sie ist die einzige Liga mit xG und die, auf der
jeder Parameter gewählt wurde.

**Kandidat 2027/28 gegen Produktion** (explorativ, ohne Entscheidungskraft; Messplan 2
entscheidet nur auf der Bundesliga):

| | Bundesliga | Premier League | La Liga | Serie A | Ligue 1 | alle fünf |
|---|---|---|---|---|---|---|
| exaktes Ergebnis | +0,032\*\* | +0,021\*\* | +0,024\*\* | +0,017\*\* | +0,013\*\* | +0,021\*\* |
| Über/Unter-LogLoss | +0,015\*\* | +0,011\*\* | +0,013\*\* | +0,011\*\* | +0,005 | +0,011\*\* |
| 1X2-LogLoss | +0,0069\*\* | +0,0026 | +0,0032\* | −0,0004 | +0,0015 | +0,0026\*\* |

- **Die Verteilungsmärkte werden überall besser,** obwohl in den vier anderen Ligen keiner der
  Werte des Kandidaten gewählt wurde und es dort kein xG gibt. Das stützt die beiden Mechanismen
  dahinter, nicht bloß die Zahlen: die Form wirkt nur aufs Kräfteverhältnis, und die Temperatur
  zieht zur Grundrate.
- **Im 1X2 kommt der Gewinn fast nur aus der Bundesliga,** vermutlich aus dem xG-Fit, den es
  nur dort gibt.
- **Der Abstand zum Markt bei Über/Unter halbiert sich** über alle fünf Ligen, von 0,0209 auf
  0,0111.

## Nächste Fragen für diese Basis (noch nicht festgelegt)

1. Eine Matrixform, die das 0:0 getrennt behandelt (VERBESSERUNGEN.md, Punkt 22). Seit dem
   09.12.2026 festgelegt als Messplan 3, siehe unten. Am selben Tag auf dem Holdout der vier
   anderen Ligen bestätigt: Dixon-Coles ohne Eingriff ins 0:0 (F2a).
2. Der Endspurt-Effekt auf die Torsumme (RECHERCHE.md, Abschnitt 5).
3. Torschuss-Form zusätzlich zur xG-Form in der Bundesliga.
4. xG für die vier anderen Ligen (Understat), damit Fit-Ziel und Form dort dieselben sind wie in
   der Bundesliga. Dafür braucht es einen Download.
5. Das Torniveau des Kandidaten in der Bundesliga. Seit dem 27.12.2026 festgelegt als Messplan 4,
   siehe unten. Am selben Tag gerechnet, ohne Fund: Mit F2a ist am Niveau nichts mehr zu holen, die
   Frage ruht. Aufgefallen am 09.12.2026 nach dem Lauf zu Messplan 3: Der Kandidat sagt 2,92 Tore
   je Spiel voraus, gefallen sind 3,05.
   - Ein Teil kommt von der Trägheit des Fits. Schon der Fit auf Tore ohne Form liegt bei 2,98.
   - Ein Teil kommt vom xG-Anteil im Fit, der die Torerwartung auf 2,94 senkt.
   - Die Produktion liegt bei 3,08. Das ist kein Gegenbeleg: Ihre Form bläht die Torsumme auf
     und überdeckt die Trägheit.
   - Der Versuch vom 19.11. mit schneller nachgeführtem Torniveau (90, 180 und 365 Tage) war eine
     Sackgasse. Gemessen wurde er aber gegen die Produktion, deren Form genau diese Trägheit
     überdeckt. Unter dem Kandidaten ist die Frage deshalb neu zu stellen, zum Beispiel mit xG,
     das vor dem Mischen auf die Skala der Tore gebracht wird.
6. Ergebnisse, in denen beide treffen, jenseits der vier Ecken. Aufgefallen am 09.12.2026 im
   Lauf zu Messplan 3:
   - Alle Matrixformen sagen über fünf Ligen 2:1 und 2:2 zu selten voraus und 2:0 und 0:2 zu oft
     (Zahlen unter Messplan 3, Ergebnis Teil A).
   - Dixon-Coles greift nur in 0:0, 1:0, 0:1 und 1:1 ein. Eine Abhängigkeit, die auch dort
     wirkt, wäre eine eigene Matrixform.
   - Das passt zum Nachtrag vom 18.11. (VERBESSERUNGEN.md, Punkt 6): Auch mit den
     Torerwartungen des Marktes kam das 2:1 in der Bundesliga nur auf 8,2 %, eingetreten 9,2 %.

Für jede Frage gilt dieselbe Reihenfolge: zuerst hier einen Plan schreiben, dann auf der
Entwicklung messen, dann einmal auf dem Holdout bestätigen.

---

# Messplan 3: eine Matrixform mit eigenem 0:0

> **Code entfernt am 27.12.2026.** Messplan 3 ist abgeschlossen, deshalb liegen `npm run matrixform`,
> `npm run matrixform-teil-b`, `src/eval/matrixForms.ts` und die zugehörigen Prüfungen
> nicht mehr im Projekt. Zurückholen lässt sich alles aus Commit `237276c`, zum Beispiel mit
> `git show 237276c:<Pfad>`.

Festgelegt am **09.12.2026**, vor dem ersten Lauf. Das ist Frage 1 der Mehrliga-Messbasis und
Punkt 22 in VERBESSERUNGEN.md.

Teil A regelt die Entwicklung, 2016/17 bis 2022/23. Teil B, die Bestätigung, wird erst nach dem
Entwicklungslauf festgelegt und muss feststehen, bevor jemand den Holdout öffnet.

## Die Frage

Dixon-Coles hebt 0:0 und 1:1 mit demselben ρ an und senkt dafür 1:0 und 0:1. Die Daten wollen
das nicht zusammen:

- Die Bundesliga braucht ρ = −0,15, weil 1:0 und 0:1 dort selten sind (12,0 % gegen 16 bis 19 %
  in den anderen Ligen).
- Mit diesem ρ überschätzt das Modell dort das 0:0: 7,1 % statt 5,5 %.
- Über alle fünf Ligen liegen unabhängige Poisson-Tore beim 0:0 fast richtig (7,0 gegen 6,7 %).
  Ergebnisse, in denen beide treffen, kommen aber öfter vor, und Ergebnisse, in denen eine Seite
  nicht trifft, seltener (RECHERCHE.md, Abschnitt 2).

Gesucht ist eine Matrixform, die beides zugleich trifft. Zwei Mechanismen kommen in Frage:

1. ein eigener Parameter für das 0:0;
2. Tore, die enger streuen als Poisson, also weniger Nullen und mehr Einsen (Boshnakov, Kharrat
   und McHale 2017 mit einem Weibull-Zählprozess).

Diese Daten sind für die Frage nicht frisch. RECHERCHE.md, Abschnitt 2 hat auf ihnen schon ein
ρ-Gitter und „Dixon-Coles ohne 0:0“ gerechnet. Die Entwicklung dient deshalb der Auswahl, und
entschieden wird erst auf dem Holdout.

## Teil A: Entwicklung

**Pipeline:** der Kandidat 2027/28 (`candidateModelOptions`, Form nur aufs Kräfteverhältnis,
T = 1,25 zur Grundrate). Getauscht wird nur die Matrix, die Temperatur danach bleibt. Außerhalb
der Bundesliga gilt wie in der ganzen Messbasis: Fit auf Tore, Form aus Torschüssen.

**Daten:** alle fünf Ligen, Entwicklung 2016/17 bis 2022/23, walk-forward, nur Spiele mit
Pinnacle-Schlussquote. Das ist dieselbe Spielmenge wie bei `npm run ligen`.

**Varianten.** Dabei ist r = P(1 Tor) / P(0 Tore) der jeweiligen Randverteilung, bei Poisson
also die Torerwartung selbst.

| | Randverteilung | Korrektur der kleinen Ergebnisse | Parameter je Liga |
|---|---|---|---|
| F0 | Poisson | Dixon-Coles, ρ = −0,15 | keiner, das ist der Kandidat |
| F1 | Poisson | Dixon-Coles | ρ |
| F2a | Poisson | Dixon-Coles ohne Eingriff ins 0:0 | ρ |
| F2 | Poisson | Dixon-Coles mit eigenem ρ₀ für das 0:0 | ρ, ρ₀ |
| F3 | Conway-Maxwell-Poisson | Dixon-Coles mit r statt λ | ρ, ν |

- **F2:** Die Zelle 0:0 bekommt 1 − λμρ₀, die Zellen 1:0, 0:1 und 1:1 Dixon-Coles mit ρ. Danach
  wird normiert. Mit ρ₀ = ρ ist das F1, mit ρ₀ = 0 ist es F2a.
- **F3:** P(k) wächst mit θ^k / (k!)^ν. θ wird je Spiel so gewählt, dass der Mittelwert die
  Torerwartung trifft. ν > 1 heißt, dass die Tore enger streuen als Poisson, und ν = 1 ist exakt
  F1. Mit r statt λ lässt die Korrektur beide Randverteilungen unverändert, wie im Original.
- **In allen Varianten** wird eine Korrektur nie negativ, sondern höchstens 0
  (VERBESSERUNGEN.md, Punkt 20).

**Gitter, fest:**

- ρ von −0,30 bis +0,15 und ρ₀ von −0,30 bis +0,30, jeweils in Schritten von 0,01;
- ν von 0,70 bis 1,50 in Schritten von 0,01.

Liegt ein Optimum am Rand, wird das berichtet. Das Gitter wird nachträglich nicht erweitert.

**Schätzung und Bewertung:**

- Die Parameter werden per Maximum-Likelihood auf dem exakten Ergebnis geschätzt, durch die
  ganze Pipeline einschließlich Temperatur.
- Bewertet wird mit Leave-one-season-out: Jede der sieben Saisons wird mit Parametern aus den
  sechs anderen vorhergesagt. Auch die gefitteten Varianten werden also außerhalb ihrer
  Stichprobe bewertet.
- Für eine spätere Bestätigung gelten die Parameter aus allen sieben Saisons, je Liga.

**Kennzahlen** (je Spiel gepaart, gepaarter Bootstrap mit Standardseed, je Liga und gepoolt;
positiv heißt: die Variante ist besser):

- **Primär:** LogLoss auf dem exakten Ergebnis, gegen F0.
- **Zerlegt** in den 1X2-LogLoss und den Rest. Der Rest ist der LogLoss des Ergebnisses innerhalb
  seines Ausgangs, also genau die Frage, ob ein Remis eher 0:0 oder 1:1 ausgeht.
- **Daneben:** RPS, Über/Unter 2,5 und „beide treffen“.
- **Ohne Entscheidungskraft:**
  - beobachtete gegen vorhergesagte Häufigkeit von 0:0, 1:0, 0:1, 1:1, 2:0, 0:2, 2:1, 1:2 und 2:2;
  - die Anteile innerhalb der Remis;
  - wie oft 1:1 das häufigste Ergebnis ist.

## Entscheidungsregel für Teil A

Eine Variante kommt in Frage, wenn alle drei Punkte gelten:

1. Gepoolt über die fünf Ligen ist sie im exakten Ergebnis besser als F0, einseitig p < 0,05.
2. In der Bundesliga ist sie besser als F0, als Punktschätzung. Für einen Nachweis allein dort
   reicht die Fallzahl nicht.
3. Weder 1X2-LogLoss noch RPS sind signifikant schlechter (zweiseitig p < 0,05), weder gepoolt
   noch in der Bundesliga.

Von den Varianten, die in Frage kommen, gewinnt die mit dem größten gepoolten Gewinn. Es gibt eine
Ausnahme: Eine Variante mit weniger Parametern gewinnt, wenn ihr gepaarter Abstand zur besten
kleiner ist als der Standardfehler dieses Abstands. Bei gleicher Parameterzahl entscheidet der
größere Gewinn. Kommt keine Variante in Frage, ruht die Frage, bis es neue Daten gibt.

Was dabei herauskommt, ist eine Auswahl und noch kein Nachweis.

## Teil B: Bestätigung, noch nicht festgelegt

Teil B wird nach dem Entwicklungslauf festgelegt und braucht die Entscheidung des Users. Erst
danach darf der Holdout geöffnet werden, und zwar mit `holdoutPlan` = „Messplan 3“.

*Nachtrag 09.12.2026:* Teil B ist festgelegt, siehe unten „Teil B: der festgelegte Plan“.

- Zur Verfügung stehen die vier anderen Ligen 2023 bis 2025 (4.338 Spiele), mit den eingefrorenen
  Parametern aus Teil A.
- Die Bundesliga-Testsaisons gehören Messplan 2. Frische Bundesliga-Spiele gibt es für diese
  Frage deshalb erst in der Saison 2027/28.
- Am Kandidaten 2027/28 ändert Messplan 3 nichts. Eine bestätigte Matrixform würde Teil eines
  späteren Kandidaten mit eigenem Messplan.

## Ablauf und Sperren

- `npm run matrixform` rechnet genau Teil A und öffnet keinen Holdout.
- `npm run matrixform-teil-b` rechnet Teil B, genau einmal. Er öffnet nur die vier anderen Ligen
  und prüft vorher die eingefrorenen ρ gegen Teil A.
- Der Code liegt nur in der Auswertung (`src/eval/matrixForms.ts` und das Skript).
- Produktion, Kandidat und Live-Pipeline bleiben byte-gleich. selfCheck prüft das im Abschnitt
  „Matrixformen“.

## Ergebnis Teil A (Lauf vom 09.12.2026)

12.679 Spiele: Bundesliga 2.141, Premier League 2.660, La Liga 2.659, Serie A 2.660, Ligue 1
2.559.

**Geschätzte Parameter** aus allen sieben Saisons. Kein Optimum liegt am Rand des Gitters, und die
sieben Fits ohne je eine Saison liegen eng beieinander (F2a in der Bundesliga zwischen −0,22 und
−0,19).

| | Bundesliga | Premier League | La Liga | Serie A | Ligue 1 |
|---|---|---|---|---|---|
| F1: ρ | −0,16 | −0,05 | −0,04 | −0,06 | −0,04 |
| F2a: ρ | −0,21 | −0,07 | −0,04 | −0,08 | −0,08 |
| F2: ρ / ρ₀ | −0,21 / +0,02 | −0,07 / +0,01 | −0,04 / −0,04 | −0,08 / +0,01 | −0,07 / +0,06 |
| F3: ρ / ν | −0,15 / 1,02 | −0,05 / 1,02 | −0,04 / 1,11 | −0,05 / 1,16 | −0,04 / 1,09 |

**Exaktes Ergebnis gegen F0**, Leave-one-season-out (positiv = Variante besser):

| | Bundesliga | Premier League | La Liga | Serie A | Ligue 1 | alle fünf |
|---|---|---|---|---|---|---|
| F1 | −0,0002 | +0,0022 | +0,0025 | +0,0019 | +0,0029 | +0,0019\*\* |
| F2a | +0,0028 | +0,0023 | +0,0023 | +0,0022 | +0,0034\* | +0,0026\*\* [+0,0013; +0,0038] |
| F2 | +0,0028 | +0,0020 | +0,0019 | +0,0018 | +0,0035\* | +0,0024\*\* |
| F3 | −0,0006 | +0,0014 | +0,0035 | +0,0056\*\* | +0,0037\* | +0,0029\*\* |

- Fast der ganze Gewinn von F2a liegt innerhalb des Ausgangs (gepoolt +0,0023\*\*). Der
  1X2-LogLoss bleibt praktisch gleich (+0,0003), der RPS ebenso.
- Über/Unter 2,5: gepoolt +0,0002\*, in der Bundesliga +0,0011\*.
- „Beide treffen“: gepoolt −0,0003 (nicht signifikant). In La Liga, Serie A und Ligue 1 ist F2a
  dort klein, aber signifikant schlechter (−0,0005 bis −0,0010).

**Kalibrierung Bundesliga**, Anteil der Spiele in %:

| | beobachtet | F0 | F2a |
|---|---|---|---|
| 0:0 | 5,5 | 7,2 | 5,8 |
| 1:1 | 12,5 | 11,9 | 12,8 |
| 1:0 | 7,0 | 7,3 | 6,8 |
| 0:1 | 5,0 | 5,7 | 5,2 |
| Remis | 24,6 | 25,3 | 25,0 |
| davon 0:0 | 22,4 | 28,5 | 23,3 |
| davon 1:1 | 50,7 | 47,0 | 51,4 |

1:1 ist das häufigste Ergebnis in 85 % der Bundesliga-Spiele mit F2a, in 82 % mit F0.

Jenseits der vier Ecken trifft keine der Formen die Ergebnisse. Über alle fünf Ligen sind
Ergebnisse, in denen beide treffen, zu selten vorhergesagt und Ergebnisse mit einer Null zu oft:

- 2:1: beobachtet 9,1 %, vorhergesagt 8,0 bis 8,4 %;
- 2:2: 5,1 gegen 4,4 bis 4,7 %;
- 2:0: 7,2 gegen 7,8 %.

In der Bundesliga legt F2a das 2:0 sogar etwas höher als F0 (7,5 und 7,3 %, beobachtet 6,6 %).
Siehe Nächste Fragen, Punkt 6.

**Entscheidung nach der Regel:**

- F1 und F3 scheitern an Punkt 2: In der Bundesliga gewinnen sie nichts. F1 schätzt dort
  wieder ρ ≈ −0,15, und F3 findet dort keine engere Streuung (ν = 1,02).
- F2a und F2 kommen in Frage. F2a hat den größeren gepoolten Gewinn und weniger Parameter, ist
  also gewählt.
- F2 schätzt ρ₀ in allen fünf Ligen nahe 0 (−0,04 bis +0,06). Das 0:0 braucht also keinen
  eigenen Eingriff, sondern gar keinen.

**Eingefroren für Teil B** (F2a, ρ aus allen sieben Saisons): Bundesliga −0,21, Premier League
−0,07, La Liga −0,04, Serie A −0,08, Ligue 1 −0,08.

### Nachträglich angesehen, ohne Entscheidungskraft

Diese Punkte standen nicht im Plan. Gerechnet wurden sie nach dem Lauf mit Einmal-Skripten
außerhalb des Repos, die nur `matrixForms.ts` und den Walk-forward benutzen.

- **Jede Saison:** F2a schlägt F0 in der Bundesliga in allen sieben Saisons (+0,0011 bis
  +0,0049), und gepoolt ebenfalls in allen sieben.
- **Das Torniveau:** F2a nimmt Masse von 1:0 und 0:1 und normiert danach. Dadurch steigt die
  Torerwartung leicht, in der Bundesliga von 2,92 auf 2,99 Tore je Spiel, in den anderen Ligen
  um höchstens 0,02.
- **Der Kandidat sagt in der Bundesliga zu wenig Tore voraus:** 2,92 gegen beobachtet 3,05
  (Nächste Fragen, Punkt 5).
- **Kontrolle:** F0, dessen Torerwartungen um denselben Faktor angehoben sind (Bundesliga
  × 1,022), gewinnt in der Bundesliga schon allein +0,0020\*\* im exakten Ergebnis. F2a gewinnt
  darüber hinaus nur noch +0,0008, nicht signifikant. In den anderen vier Ligen bringt die
  Anhebung nichts (−0,0001 bis +0,0002), und F2a gewinnt dort weiter +0,0021 bis +0,0032.
  Gepoolt bleiben über das Niveau hinaus +0,0022\*\*.
- **Das 0:0 selbst:** Die Anhebung allein senkt es in der Bundesliga nur von 7,2 auf 6,9 %, F2a
  auf 5,8 % (beobachtet 5,5 %). Innerhalb der Remis: 28,5 % mit F0, 27,5 % angehoben, 23,3 % mit
  F2a, beobachtet 22,4 %. Das passt zum Nachtrag vom 18.11. (VERBESSERUNGEN.md, Punkt 6): Auch mit
  den Torerwartungen des Marktes blieb das 0:0 dort zu hoch.
- **Warum das im LogLoss so wenig bringt:** F2a legt in der Bundesliga zugleich 2:0, 0:2 und 1:2
  etwas höher, und die lagen schon vorher zu hoch. Das frisst einen Teil dessen, was das 0:0
  bringt.

**Was das heißt:**

- Der Mechanismus trägt. Dixon-Coles soll 1:0, 0:1 und 1:1 korrigieren, das 0:0 aber in Ruhe
  lassen. Nach Abzug des Niveaueffekts ist der Gewinn in allen fünf Ligen positiv, gepoolt
  +0,0022\*\*. In der Bundesliga allein ist er nicht signifikant (+0,0008).
- Das überschätzte 0:0 der Bundesliga ist vor allem eine Frage der Matrixform, nicht des
  Torniveaus.
- Im LogLoss des exakten Ergebnisses gewinnt die Bundesliga dagegen mehr über das Torniveau als
  über die Matrixform. Das Torniveau ist eine eigene Frage und nicht Teil von Messplan 3
  (Nächste Fragen, Punkt 5).

## Teil B: der festgelegte Plan

Festgelegt am 09.12.2026 nach Teil A, mit dem Ja des Users. Der Plan und der Code für den Lauf
wurden committet, bevor der Holdout aufging.

- **Daten:** Premier League, La Liga, Serie A und Ligue 1, Holdout 2023/24 bis 2025/26,
  walk-forward, Pipeline des Kandidaten. Die Bundesliga bleibt zu, ihre Testsaisons gehören
  Messplan 2.
  - Messlatte ist, wie für den Holdout festgelegt, das Marktmittel (`marketAverageClose`). Es
    zählen alle Spiele, für die es vorliegt, laut Mehrliga-Messbasis alle 4.338. Für den
    Vergleich F2a gegen F0 legt die Messlatte nur die Spielmenge fest.
  - Ein Niveaueffekt kommt in diesen Ligen nach Teil A nicht vor. Gemessen wird also der
    Mechanismus.
- **Vergleich:** F2a gegen F0, den Kandidaten.
  - F2a läuft mit den eingefrorenen ρ: Premier League −0,07, La Liga −0,04, Serie A −0,08,
    Ligue 1 −0,08. Geschätzt oder gewählt wird nichts mehr.
  - Bevor der Lauf den Holdout öffnet, rechnet er Teil A für diese Ligen nach. Kommen andere
    Werte heraus, bricht er ab.
- **Entscheidung:** Je Spiel zählt F0 minus F2a, positiv heißt also: F2a ist besser. Gerechnet wird
  ein gepaarter Bootstrap mit 10.000 Ziehungen und Seed 20260817, gepoolt über die Spiele aller
  vier Ligen.
  1. Primär: LogLoss auf dem exakten Ergebnis, Gewinn > 0 mit einseitigem p < 0,05. Das
     einseitige p kommt aus dem zweiseitigen wie in Teil A.
  2. Ausschluss: 1X2-LogLoss oder RPS gepoolt signifikant schlechter (zweiseitig, p < 0,05).

  F2a ist bestätigt, wenn 1 erfüllt ist und 2 nicht greift. Alles andere heißt: nicht bestätigt.
- **Ohne Entscheidungskraft:** die Zahlen je Liga, „innerhalb des Ausgangs“, Über/Unter 2,5,
  „beide treffen“ und die Kalibrierung. Die Kalibrierung zeigt nur die vier Ecken, die Remis und
  das Torniveau. Ergebnisse wie 2:1 oder 2:2 gehören zu Punkt 6 der Nächsten Fragen und bleiben
  hier ungesehen.
- **Trennschärfe:**
  - Auf der Entwicklung gewinnt F2a in diesen vier Ligen im Mittel +0,0025 je Spiel, bei einer
    Streuung von 0,075 je Spiel. Bei 4.338 Spielen ergibt das einen Standardfehler von 0,0011.
  - Hält der Effekt, liegt die Trennschärfe bei rund 70 %. Bei zwei Dritteln des Effekts liegt
    sie bei gut 40 %.
  - Ein Scheitern widerlegt den Mechanismus deshalb nicht.
- **Danach:**
  - Bestätigt: F2a wird ein Baustein für einen späteren Kandidaten, mit eigenem Messplan. Das ρ
    der Bundesliga wird dann zusammen mit dem Torniveau neu geschätzt (Nächste Fragen, Punkt 5).
    Frische Bundesliga-Spiele gibt es erst 2027/28.
  - Nicht bestätigt: Die Frage ruht, bis es frische Daten gibt.
  - In beiden Fällen ist der Holdout der vier Ligen für diese Frage verbraucht. An F2a wird auf
    ihm nicht weitergedreht.
- **Lauf:** `npm run matrixform-teil-b`, genau einmal.

## Ergebnis Teil B (Lauf vom 09.12.2026)

Gerechnet einmal mit `npm run matrixform-teil-b`, auf dem Stand von Commit 0a77190. Vor dem
Öffnen hat der Lauf die eingefrorenen ρ in allen vier Ligen aus Teil A nachgerechnet. Bewertet
hat er 4.338 von 4.338 Spielen, alle mit Marktmittel.

**F2a ist bestätigt.**

| F0 minus F2a, positiv = F2a besser | Premier League | La Liga | Serie A | Ligue 1 | alle vier |
|---|---|---|---|---|---|
| exaktes Ergebnis (primär) | +0,0027 | +0,0055\* | +0,0023 | +0,0013 | +0,0030\*\* [+0,0009; +0,0052] |
| 1X2-LogLoss (Ausschluss) | −0,0006 | −0,0005 | −0,0023 | +0,0016 | −0,0006 [−0,0019; +0,0008] |
| RPS (Ausschluss) | −0,0000 | −0,0000 | −0,0002 | +0,0002 | −0,0000 [−0,0001; +0,0001] |
| innerhalb des Ausgangs | +0,0032 | +0,0060\*\* | +0,0047\*\* | −0,0003 | +0,0036\*\* |
| Über/Unter 2,5 | +0,0002\* | −0,0000 | −0,0001 | +0,0002 | +0,0001 |
| beide treffen | −0,0007\*\* | −0,0020\*\* | −0,0001 | −0,0002 | −0,0008\*\* |

- Punkt 1 ist erfüllt: +0,0030 mit einseitigem p = 0,002. Der Gewinn ist etwas größer als auf
  der Entwicklung (+0,0025) und in allen vier Ligen positiv.
- Punkt 2 greift nicht: 1X2-LogLoss −0,0006 (p = 0,41), RPS ±0,0000 (p = 0,83).
- Der Gewinn liegt wie in Teil A innerhalb des Ausgangs (+0,0036\*\*).

**Kalibrierung, alle vier Ligen**, Anteil der Spiele in %:

| | beobachtet | F0 | F2a |
|---|---|---|---|
| 0:0 | 6,5 | 8,8 | 7,3 |
| 1:0 | 9,9 | 8,5 | 9,5 |
| 0:1 | 7,3 | 6,8 | 7,7 |
| 1:1 | 12,2 | 12,5 | 11,9 |
| Remis | 25,7 | 26,7 | 24,8 |
| 0:0 unter den Remis | 25,2 | 32,8 | 29,5 |
| Tore je Spiel | 2,75 | 2,70 | 2,71 |

**Was das heißt:**

- Dixon-Coles soll 1:0, 0:1 und 1:1 korrigieren, das 0:0 aber in Ruhe lassen. Das hält auf
  frischen Daten.
- Das 0:0 bleibt auch mit F2a leicht überschätzt (7,3 gegen 6,5 %), aber deutlich weniger als
  mit F0 (8,8 %).
- Remis sagt F2a auf dem Holdout etwas zu selten voraus (24,8 gegen 25,7 %), F0 etwas zu oft
  (26,7 %). Im 1X2 liegen beide gleichauf.
- „Beide treffen“ wird wie in Teil A etwas schlechter (−0,0008\*\*). Das gehört zu Punkt 6 der
  Nächsten Fragen.
- Für die Bundesliga ist damit nichts nachgewiesen, dort fehlen frische Spiele. Ein späterer
  Kandidat kann F2a übernehmen. Dafür braucht es einen eigenen Messplan, der das ρ der
  Bundesliga zusammen mit dem Torniveau schätzt (Nächste Fragen, Punkt 5).
- Am Kandidaten 2027/28 ändert das nichts.
- Der Holdout der vier Ligen ist für diese Frage verbraucht.

---

# Messplan 4: das Torniveau

> **Code entfernt am 27.12.2026.** Messplan 4 ist abgeschlossen, deshalb liegen `npm run torniveau`,
> `src/eval/goalLevel.ts` und die zugehörigen Prüfungen
> nicht mehr im Projekt. Zurückholen lässt sich alles aus Commit `237276c`, zum Beispiel mit
> `git show 237276c:<Pfad>`.

Festgelegt am **27.12.2026**, vor dem ersten Lauf. Das ist Frage 5 der Mehrliga-Messbasis.

Teil A regelt die Entwicklung, 2016/17 bis 2022/23. Teil B, die Bestätigung, ist noch nicht
festgelegt.

## Die Frage

Der Kandidat 2027/28 sagt in der Bundesliga 2,92 Tore je Spiel voraus, gefallen sind 3,05. In den
vier anderen Ligen stimmt das Niveau: In Messplan 3 brachte eine Anhebung dort nichts. Drei
Ursachen kommen in Frage:

1. **xG zieht mit nach unten.** Der Kandidat fittet auf 50 % Tore und 50 % xG. Liegt xG im Mittel
   unter den Toren, sinkt die Torerwartung mit.
2. **Der Ridge zieht zum alten Niveau.** Er zieht jede Mannschaft zum Ligadurchschnitt, und der ist
   das ungewichtete Mittel aller Spiele seit 2014.
3. **Der Fit läuft einem Anstieg hinterher.** Er gewichtet mit 500 Tagen Halbwertszeit. Schneller
   nachführen heißt aber, mehr Zufall mitzunehmen: Bei 90 Tagen zählen rund 110 Spiele, und daraus
   ist das Torniveau nur auf etwa ± 5 % genau. Gesucht werden 4 %.

Die ersten beiden sind Fehler der Konstruktion und lassen sich ohne freien Parameter beheben. Beim
dritten ist offen, ob es überhaupt geht.

**Warum die Frage dringender wird:** Seit Spieltag 9 kommt das xG der laufenden Saison nicht mehr
von Understat, sondern aus Opta-Werten, die im Mittel rund 6 % niedriger liegen. Ursache 1 wächst
dadurch mit jedem Spieltag.

## Was schon bekannt ist

Diese Daten sind für die Frage nicht frisch, und das gilt für alle:

- **Entwicklung:** Eine Anhebung um 2,2 % brachte in der Bundesliga +0,0020\*\* im exakten Ergebnis
  (Messplan 3, nachträglich angesehen). Daher kommt die Frage. Die Entwicklung dient deshalb nur der
  Auswahl.
- **Holdout der vier anderen Ligen:** Das Torniveau wurde am 09.12. gezeigt (beobachtet 2,75, F0
  2,70, F2a 2,71). Für diese Frage ist er verbraucht.
- **Bundesliga 2023 bis 2025:** gehört Messplan 2 und bleibt zu. Wie viele Tore in einer Saison
  fielen, steht außerdem in jeder Zeitung. Ganz frisch ist eine Frage nach dem Torniveau auf
  vergangenen Saisons nie.
- **Der Versuch vom 19.11.** mit schneller nachgeführtem Niveau (90, 180 und 365 Tage) brachte nichts.
  Gemessen wurde gegen die Produktion, deren Form die Torsumme aufbläht und den Fehler verdeckt.

## Teil A: Entwicklung

**Pipeline:** der Kandidat 2027/28 mit der bestätigten Matrixform F2a aus Messplan 3. Das ρ wird je
Liga für jede Variante neu geschätzt, zusammen mit dem Niveau. Form, Temperatur und Fit bleiben.
F2a ist die Grundlage, weil ein späterer Kandidat sie übernehmen soll.

**Daten:** wie in Messplan 3, also alle fünf Ligen, 2016/17 bis 2022/23, walk-forward, nur Spiele mit
Pinnacle-Schlussquote (12.679).

**Varianten.** Alle ändern nur die Torsumme. Das Verhältnis der beiden Torerwartungen bleibt; ein
eigener Faktor für Heim und Gast wäre eine Frage zum Heimvorteil. w ist das Zeitgewicht eines
Trainingsspiels, λ die Torerwartung aus dem Fit. Jeder Faktor kommt nur aus Spielen vor dem Schnitt,
wie der Fit selbst.

| | Niveau | behebt | freie Werte |
|---|---|---|---|
| N0 | wie der Kandidat | nichts | keiner |
| N1 | xG vor dem Mischen mal Σ w · Tore / Σ w · xG, w mit 500 Tagen | 1 | keiner |
| N2 | nach dem Fit beide λ mal Σ w · Tore / Σ w · (λHeim + λGast), w mit 500 Tagen | 1 und 2 | keiner |
| N3 | wie N2, aber w mit eigener Halbwertszeit H | 1, 2 und ein Stück von 3 | H |

- Außerhalb der Bundesliga gibt es kein xG. N1 ist dort gleich N0.
- H kommt aus 90, 180, 365, 500, 730 und 1.095 Tagen. Es ist ein Wert für alle fünf Ligen, damit
  nicht jede Liga ihren eigenen Zufall lernt. H = 500 ist N2.
- **Latte im Rückblick (K), keine Variante:** ein fester Faktor je Liga auf beide λ, 0,90 bis 1,15 in
  Schritten von 0,005. K wird auch aus späteren Saisons geschätzt und kennt damit die Zukunft. Er
  zeigt nur, wie viel hier überhaupt zu holen ist.

**Schätzung und Bewertung** wie in Messplan 3: Maximum-Likelihood auf dem exakten Ergebnis durch die
ganze Pipeline, ρ von −0,30 bis +0,15 in Schritten von 0,01. Jede der sieben Saisons wird mit Werten
aus den sechs anderen vorhergesagt. Bei N3 gewinnt das H mit der größten Summe über alle fünf Ligen,
jede mit ihrem besten ρ. Liegt ein Optimum am Rand, wird das berichtet, und das Gitter bleibt.

**Kennzahlen** (je Spiel gepaart, N0 minus Variante, positiv heißt: die Variante ist besser;
Bootstrap mit Standardseed):

- **Primär:** LogLoss auf dem exakten Ergebnis in der Bundesliga.
- **Daneben:** Über/Unter 2,5, 1X2-LogLoss, RPS und „beide treffen“, je Liga und gepoolt.
- **Ohne Entscheidungskraft:**
  - vorhergesagte und gefallene Tore je Spiel, je Liga und in der Bundesliga je Saison;
  - die Faktoren aus N1 bis N3 und K;
  - der Abstand zur Pinnacle-Schlussquote bei Über/Unter 2,5;
  - dieselben Varianten mit der Matrix, die live rechnet (F0, ρ = −0,15);
  - die gewählte Variante gegen den heutigen Kandidaten (F0 mit N0).

## Entscheidungsregel für Teil A

Eine Variante kommt in Frage, wenn alle vier Punkte gelten:

1. In der Bundesliga ist sie im exakten Ergebnis besser als N0, einseitig p < 0,05.
2. In den vier anderen Ligen zusammen ist sie dort nicht signifikant schlechter (zweiseitig
   p < 0,05).
3. 1X2-LogLoss und RPS sind nicht signifikant schlechter, weder in der Bundesliga noch gepoolt.
4. In der Bundesliga liegen die vorhergesagten Tore je Spiel über alle sieben Saisons näher an den
   gefallenen als bei N0.

Es gewinnt die Variante mit dem größten Gewinn in der Bundesliga. Eine Variante mit weniger freien
Werten geht vor, wenn ihr gepaarter Abstand zur besten kleiner ist als der Standardfehler dieses
Abstands.

**Kommt keine in Frage,** bleibt das Niveau, wie es ist, und ein späterer Kandidat übernimmt F2a mit
dem ρ aus Messplan 3. Das ist gut möglich: F2a hebt die Torerwartung schon nebenbei von 2,92 auf 2,99,
es ist also weniger zu holen als die +0,0020 von oben.

Was herauskommt, ist eine Auswahl und kein Nachweis.

## Teil B: Bestätigung, noch nicht festgelegt

- Teil B wird nach dem Entwicklungslauf festgelegt und braucht die Entscheidung des Users.
- Frische Bundesliga-Spiele gibt es für diese Frage erst in der Saison 2027/28.
- Am Kandidaten 2027/28 ändert Messplan 4 nichts. Eine gewählte Variante würde Teil eines späteren
  Kandidaten.

## Ablauf und Sperren

- `npm run torniveau` rechnet genau Teil A und öffnet keinen Holdout.
- Der Code liegt nur in der Auswertung (`src/eval/goalLevel.ts` und das Skript).
- Produktion, Kandidat und Live-Pipeline bleiben byte-gleich. selfCheck prüft das im Abschnitt
  „Torniveau“.

## Ergebnis Teil A (Lauf vom 27.12.2026)

Gerechnet einmal mit `npm run torniveau`, auf dem Stand von Commit 4ce6ac6. 12.679 Spiele,
davon 2.141 in der Bundesliga. N0 trifft die Werte aus Messplan 3 genau: dieselben ρ und denselben
Gewinn von F2a gegen den Kandidaten (Bundesliga +0,0028, alle fünf +0,0026\*\*).

**Keine Variante kommt in Frage. Das Niveau bleibt, wie es ist.**

| N0 minus Variante, positiv = Variante besser | Bundesliga, exaktes Ergebnis | einseitig p | vier andere | Tore je Spiel, Bundesliga (gefallen 3,05) |
|---|---|---|---|---|
| N0 | | | | 2,98 |
| N1 xG auf Torskala | +0,0004 [−0,0005; +0,0014] | 0,19 | gleich | 3,02 |
| N2 geeicht, 500 Tage | +0,0004 [−0,0006; +0,0013] | 0,22 | ±0,0000 | 3,02 |
| N3 geeicht, H = 180 | −0,0000 [−0,0021; +0,0020] | 0,51 | +0,0003 | 3,05 |
| K, im Rückblick | +0,0005 | | −0,0006\*\* | 3,05 |

- Alle drei scheitern an Punkt 1. Die Punkte 2 bis 4 erfüllen sie.
- 1X2-LogLoss, RPS und „beide treffen“ bleiben in der Bundesliga auf 0,0002 gleich. Bei Über/Unter
  bringen sie dort +0,0003 bis +0,0004, nicht signifikant.
- Das ρ der Bundesliga rückt mit dem Niveau näher an 0: von −0,21 auf −0,20 (N1 und N2) und −0,18
  (N3).
- N3 wählt H = 180 Tage, in einem der sieben Fits 365. Kein Optimum liegt am Rand.

**Zu den drei Ursachen:**

1. **xG zieht nach unten: stimmt, ist aber klein.** xG liegt in der Bundesliga 2 bis 3 % unter den
   Toren und senkt den Fit damit um gut 1 %. N1 behebt das (2,98 auf 3,02).
2. **Der Ridge zieht zum alten Niveau: widerlegt.** N2 behebt beides und kommt auf dasselbe wie N1. In
   den vier Ligen ohne xG liegt der Faktor zwischen 0,997 und 1,002.
3. **Der Fit läuft Anstiegen hinterher: das ist der Rest, und er ist nicht zu holen.** Über die Hälfte
   der Lücke von N0 stammt aus einer Saison: 2018/19 fielen 3,18 Tore je Spiel statt 2,79 im Jahr
   davor, und vorhergesagt waren 2,93. N3 trifft das Mittel über sieben Saisons genau und wird
   trotzdem nicht besser. Was das schnellere Nachführen am Niveau gewinnt, verliert es am Zufall der
   letzten Spiele.

**Was das heißt:**

- **F2a hat den Gewinn schon.** Selbst mit Blick in die Zukunft (K) wären in der Bundesliga nur noch
  +0,0005 zu holen. Mit der Matrix, die live rechnet (F0), ist es anders: Dort bringt N1 +0,0011\* und
  K +0,0023. Das passt zur Kontrolle in Messplan 3.
- **Der Kandidat, der live rechnet, sagt weiter zu wenig Tore voraus,** in jeder der sieben Saisons,
  im Mittel 2,92 gegen 3,05. Das bleibt in dieser Saison so, er ist festgeschrieben.
- **Der Rückstand auf den Markt bei Über/Unter liegt nicht am Torniveau.** Gegen die
  Pinnacle-Schlussquote (Bundesliga, 1.203 Spiele mit Quote) sinkt er vom Kandidaten zu F2a von
  0,0116 auf 0,0106, mit N1 auf 0,0103 und im Rückblick mit K auf 0,0100.
- **Für einen späteren Kandidaten** heißt das: F2a mit dem ρ aus Messplan 3 (Bundesliga −0,21), ohne
  Eingriff ins Niveau.
- **Wechselt die xG-Quelle auf Dauer,** also Opta statt Understat, ist N1 die naheliegende Eichung.
  Das wäre eine Frage an den Quellenwechsel und ein neuer Plan.

**Teil B entfällt:** Es gibt nichts zu bestätigen.
