# Saisonbetrieb 2026/27

Die Saison ist der Vorwärtstest. Alles, was hier steht, dient einem Zweck: dass die Zahl am
Saisonende etwas bedeutet.

Eingefroren am **2026-08-19**, vor dem ersten Spieltag (28.08.2026).

```
Konfigurations-Hash    8ccc38ce
Prompt-Fingerabdruck   d7212c76
Zuordnungs-Abdruck     0c522175
LLM-Modell             claude-haiku-4-5
Kalibrierungstemperatur 1,20
```

Die Temperatur ist die letzte Änderung vor dem Einfrieren. Gescannt auf Validation
(2018–2022, 1529 Spiele), Testset unangetastet: mittlerer Kalibrierungsfehler 2,62 → 1,21
Prozentpunkte, LogLoss 1,0035 → 0,9954 (p < 0,0001), und die Verbesserung trägt jede der
fünf Saisons einzeln. Details und Messtabelle in `scoreMatrix.ts`.

---

## Der Ablauf je Spieltag

Die Reihenfolge ist nicht kosmetisch.

Seit der Saison 2026/27 läuft sie automatisch in GitHub Actions. Die Begründungen unten
haben sich dadurch nicht geändert — nur die Hand, die es auslöst. Wer wissen will, wie der
Zeitplan das trifft, findet es unter [Die Automatik](#die-automatik).

**Drei Stunden vor dem ersten Anpfiff des Spieltags** — freitags also gegen 17:30.

```bash
npm run refresh-llm
```

Recherchiert Ausfälle und Rückkehrer für alle neun Partien. **Kostet rund 0,37 USD je
Aufruf, also etwa 12–13 USD je Saison** (gemessen am 2026-09-01 auf echter Last, nicht
geschätzt). Nie bei einem Seitenaufruf und nie auf Verdacht — der inhaltliche Wert hängt am
Zeitpunkt, und ein Aufruf zehn Tage vorher überschreibt den Cache mit einem leeren Befund.

Der Lauf geht in **zwei Stufen**: ein suchender Rechercheaufruf für den ganzen Spieltag,
danach drei billige Extraktionsaufrufe zu je drei Partien. Der Grund ist gemessen — die
frühere einstufige Variante hat für alle neun Partien auf einmal recherchieren *und* das
Schema füllen sollen und ist an der Zuordnung gescheitert, still und mit neun Nullbefunden.
Ausführlich in `src/llm/matchContext.ts`.

Warum genau drei Stunden, und warum nur ein suchender Aufruf:

- **Ein suchender Aufruf**, weil die Websuche linear der Kostentreiber ist: rund 0,03 USD je
  Suche, davon nur ein Drittel Gebühr und zwei Drittel Token — in der serverseitigen
  Suchschleife wird bei jeder Iteration der ganze angesammelte Kontext neu abgerechnet. Drei
  unabhängig suchende Blöcke würden dieselbe Verletztenliste dreimal bezahlen. Der Cache ist
  entsprechend gebaut — ein `matchday`, ein `fetchedAt` —, ein zweiter Aufruf überschreibt
  den ersten.
- **So spät wie vertretbar**, weil ein Spieltag sich über 45 Stunden zieht (Fr 20:30 bis
  So 17:30). Ein Aufruf am Donnerstag hätte der Freitagspartie 27 Stunden Vorlauf gelassen
  und den Sonntagsspielen 72 — ausgerechnet die Hälfte des Spieltags ohne das, was den
  Layer wertvoll macht. Bei drei Stunden sind es 3 bis 46.
- **Nicht später**, aus zwei Gründen. `forward-log` überspringt jede Partie, die schon
  angepfiffen ist, und das Log ist append-only: eine übersprungene Partie fehlt dauerhaft.
  In das Fenster müssen aber Recherche, ein Blick in die `failures` des Caches, eventuell ein
  zweiter Versuch und `forward-log` passen. Und: Aufstellungen erscheinen 60–75 Minuten vor
  Anpfiff. Drei Stunden vorher liegt verlässlich davor — jeder Spieltag sieht dasselbe
  Informationsregime, statt mal mit und mal ohne Aufstellung.

**Dieser Zeitpunkt ist Teil des Eingefrorenen.** Er steht nicht im `configHash` und kann
dort auch nicht stehen — er ist eine Handlung, kein Parameter. Er verändert den
Informationsgehalt der Eingabe aber erheblich: wer zehn Spieltage früh recherchiert und
danach spät, sammelt zwei Populationen, die kein Hash je auseinanderhalten wird.

Bis zum 16.09.2026 war das Zeitfenster der Automatik deshalb eng: drei Stunden ± 20
Minuten. **Das hat nie funktioniert.** GitHub startet geplante Läufe nicht zuverlässig — an
den ersten drei Spieltags-Freitagen 2, 3 und 2 von 36 vorgesehenen —, und kein einziger lag
im Fenster. Spieltag 1 und 2 wurden von Hand nachgeholt (121 und 31 Minuten vor Anpfiff),
Spieltag 3 fiel lautlos durch und fehlt im Vorwärts-Log komplett.

Seitdem ist **der erste Lauf zwischen 200 und 90 Minuten vor dem ersten Anpfiff** fällig.
Der Zeitpunkt streut damit um bis zu 110 Minuten statt 40. Das ist ein Zugeständnis an den
eingefrorenen Zeitpunkt, aber ein Zeitpunkt, den die Infrastruktur nie trifft, friert
nichts ein. Die Grenze, auf die es inhaltlich ankommt, bleibt hart: **nie unter 90
Minuten**, auch nicht von Hand — dann stehen die Aufstellungen.

Zusätzlich wird das **Basismodell schon ab 48 Stunden vor dem ersten Anpfiff**
protokolliert, unabhängig von der Recherche. Kommt sie später durch, ersetzt ein Nachtrag
diese Zeilen (siehe unten). Fällt sie aus, ist wenigstens die Basisvorhersage gesichert, und
die Zeilen sagen es (`llm: null`).

```bash
npm run forward-log
```

Friert beide Varianten ein, `model` und `withLlm`, für jede Partie. **Erst nach
`refresh-llm`.** Läuft es vorher, fällt `withLlm` mit `model` zusammen und die Zeilen tragen
`llm: null`.

Das ist seit dem 16.09.2026 reparabel, solange nicht angepfiffen ist: ein erneuter Lauf mit
Spielkontext schreibt für jede Partie, die bisher nur Zeilen *ohne* Kontext hatte, einen
Nachtrag (`"nachtrag": true`). `forward-eval` wertet je Partie und Konfiguration die zuletzt
geschriebene Zeile aus. Eine Zeile **mit** Kontext wird nie ersetzt — auch nicht durch
eine neuere Recherche, sonst ließe sich recherchieren, bis der Befund gefällt. Regel und
Tests: `src/eval/forwardLogRules.ts`, selfCheck-Abschnitt „Vorwaerts-Log: Nachtrag".

Vorher übersprang die Idempotenzprüfung den zweiten Lauf, weil ihr Schlüssel nicht kannte,
ob ein Kontext vorlag. Ein Spieltag mit gescheiterter Recherche war damit auch dann
verloren, wenn zwei Stunden vor Anpfiff repariert wurde.

**Nach dem Spielwochenende**

```bash
npm run refresh
npm run refresh-market
npm run forward-eval
```

`refresh` holt Ergebnisse (OpenLigaDB), xG (Understat) und die Buchmacher-Schlussquoten
(football-data). `refresh-market` holt nur die Quoten noch einmal und meldet, wenn die Quelle
nicht zu erreichen war. `forward-eval` rechnet ab: Spielkontext gegen Basismodell, beide
gegen den Buchmacher.

**Ein Ergebnis kommt nur zusammen mit seinem xG ins Repo.** Ohne zöge die eingefrorene
Formkurve Spiele der Vorsaison ins Fenster (VERBESSERUNGEN.md, Punkt 2). Fehlt einer Partie
das xG von Understat, sucht `refresh` es in dieser Reihenfolge:

1. in `data/xg_nachtrag.json`, von Hand eingetragen (unten);
2. bei football-data, Spalten `HxG` und `AxG` derselben Datei, aus der die Schlussquoten
   kommen;
3. bei FotMob. Das antwortet seit Ende November nur noch auf signierte Abrufe (401), und die
   Signatur wird nicht nachgebaut.

Findet sich nirgends etwas, bleibt diese eine Partie draußen, und die übrigen kommen trotzdem
rein. Der Lauf endet grün, nennt sie unter „warten noch auf xG“, und der nächste versucht es
wieder. Rot wird `refresh` nur bei einem echten Fehler; Ergebnisse und xG stehen danach
wieder auf dem Stand von vorher.

Solange Understat in Wartung ist (seit Anfang November), ist football-data der Normalfall. Es
liefert erst ein bis zwei Tage nach dem Spiel: in der Nacht zum Dienstag das Wochenende,
donnerstags gegen Mittag den Dienstag und Mittwoch. Dass am Samstagabend noch nichts im Repo
steht, ist also normal.

### Fehlt ein Ergebnis?

`npm run datenstand-check` vergleicht den Spielplan mit dem Repo: steht zu jeder gespielten
Partie ein Ergebnis mit xG da? Die Prüfung läuft in `ergebnisse.yml` und
`nachbereitung.yml`. Solange vor der Recherche zum nächsten Spieltag noch eine Lieferung von
football-data aussteht, bleibt sie grün. Rot heißt deshalb immer dasselbe: **jetzt muss jemand
etwas tun, von selbst kommt es nicht mehr rechtzeitig.** Die Meldung nennt die Partien, die
Frist und die Zeilen zum Einfügen. Die Regel steht in [datenstand.ts](src/data/datenstand.ts).

**Absehbar ist das einmal: in der Englischen Woche im Januar.** Schalke 04 gegen Werder
Bremen (Spieltag 16) endet am Donnerstag, 14.01.2027, gegen 22:20 Uhr. Die Recherche für
Spieltag 17 beginnt am Freitag um 17:10 Uhr, und football-data liefert erst in der Nacht zum
Dienstag wieder. Diese eine Partie ist deshalb nach dem Abpfiff von Hand einzutragen,
**spätestens am Freitag, 15.01., bis 17:00 Uhr**, wie im nächsten Abschnitt. Der Alarm meldet
sich am Freitagmorgen von selbst. Die übrigen acht Partien des Spieltags kommen am Donnerstag
automatisch.

### xG von Hand nachtragen

Nur nötig, wenn `datenstand-check` Alarm schlägt:

1. Im roten Lauf („Ergebnisse“ oder „Nachbereitung“) die Zusammenfassung öffnen. Unter
   „Datenstand“ stehen die fehlenden Partien, die Frist und die Zeilen zum Einfügen.
2. Je Partie die Spielseite auf fotmob.com öffnen (Bundesliga → Spiele → Spieltag) und
   „Erwartete Tore (xG)“ ablesen: links Heim, rechts Gast.
3. `data/xg_nachtrag.json` bearbeiten, am einfachsten über den Admin-Bereich („An die Daten
   kommen“, Link in den GitHub-Editor). Die Zeilen unter `"eintraege"` einfügen, `null`
   durch die Zahlen ersetzen (Dezimalpunkt, keine Anführungszeichen), unter `quelle` die
   Adresse der Spielseite. Committen. Für Spieltag 16 stehen die Zeilen schon in der Datei.
4. Der Commit startet `ergebnisse.yml` sofort. Wird der Lauf grün, sind Ergebnisse und xG im
   Repo. Ein Tippfehler (Komma statt Punkt, vertauschtes Heim und Gast, unbekannter Name)
   macht ihn rot, und die Meldung nennt Eintrag und Feld.

Eine Zeile mit `null` gilt als offen und stört nicht. Die Werte landen in
`xg_bundesliga.json` mit `source: "nachtrag"`, nur für Partien, die dort fehlen. Sobald
Understat eine Partie führt, gilt dessen Wert; die Datei kann stehen bleiben.

FotMob und football-data führen dieselben Opta-Werte: 8 von 9 abgelesenen sind identisch. Sie
liegen im Mittel rund 6 % unter Understat (70 gemeinsame Spiele,
[fotmobXg.ts](src/data/fotmobXg.ts)).

---

## Die Automatik

Drei Workflows in `.github/workflows/`. Sie führen genau die Skripte oben aus, committen
`data/` zurück, und der Push deployt die gehostete Instanz neu. Es gibt damit **einen
einzigen Weg, auf dem Daten entstehen** — auch der Admin-Knopf im Browser stößt nur diese
Workflows an, statt selbst zu schreiben.

| Workflow | Wann | Was |
|---|---|---|
| `spielkontext.yml` | **vom externen Taktgeber** alle 15 min, 08–18 UTC (siehe „Taktgeber“); dazu GitHubs eigener Zeitplan zu :07/:22/:37/:52 als unzuverlässige zweite Chance | prüft die Fälligkeit; im Fenster erst `refresh`, dann `refresh-llm`; ab 48 h vor Anpfiff oder im Fenster `forward-log`; bei jedem Tick `kickoff-snapshot` |
| `ergebnisse.yml` | alle 30 min, 15–22 UTC, Di–So; dazu sofort bei jedem Push auf `data/xg_nachtrag.json` | `refresh` — Ergebnisse mit xG und Schlussquoten; danach `forward-log-check` und `datenstand-check` (Alarm) |
| `nachbereitung.yml` | Mo + Di + Do + Fr, 07:00 UTC | `fetch-fixtures`, `refresh`, `refresh-market`, `forward-eval`, `forward-log-check`, `datenstand-check`, `taktgeber-check`, Vorschau aufs nächste Fenster |

**Der Alarm.** `npm run forward-log-check` wird rot, sobald eine angepfiffene Partie keine
einzige Zeile im Vorwärts-Log hat. Das ist die einzige Prüfung, die sieht, ob GitHub die
Läufe auch *ausgeführt* hat — alle anderen prüfen nur, ob der Zeitplan sie *vorsieht*. Am
Spielabend läuft sie in `ergebnisse.yml`: fällt der Freitag aus, meldet es sich noch am
Freitag, und Samstag und Sonntag sind über „Spielkontext" von Hand zu retten. Eine Lücke,
die sich nicht mehr beheben lässt, wird mit Grund in `KNOWN_GAPS`
(`src/eval/forwardLogRules.ts`) eingetragen — derzeit Spieltag 3.

Seit dem 09.12.2026 laufen die Prüfungen auch dann, wenn der Abruf davor scheitert. Vorher
fielen sie mit ihm aus: vom 02. bis 09.12. scheiterte jeder Abruf am fehlenden xG, und mit
ihm liefen in beiden Workflows weder der Alarm noch `forward-eval`, `taktgeber-check` und
`npm test`. Rot waren die Läufe zwar, aber nur wegen des Abrufs; ein Ausfall von Recherche
oder Taktgeber wäre darin untergegangen. Ein gescheiterter Abruf wird jetzt verworfen
(`git checkout -- data/`), und die Prüfungen sehen den Stand im Repo.

Seit dem 27.12.2026 wird ein Lauf nicht mehr rot, nur weil xG noch fehlt. Ob ein Ergebnis
wirklich zu spät kommt, entscheidet `datenstand-check` („Fehlt ein Ergebnis?“ oben).

Seit dem 18.11.2026 prüft derselbe Alarm auch, ob ein angepfiffener Spieltag **überhaupt
recherchiert** wurde, also ob mindestens eine Zeile einen Spielkontext trägt. Vorher fiel
das nicht auf: das Basismodell wird schon 48 Stunden vorher protokolliert, also standen
immer Zeilen im Log, und die Recherche fehlte an Spieltag 5 bis 9 ohne einen einzigen
roten Lauf. Spieltage, die sich nicht mehr nachholen lassen, stehen mit Grund in
`KNOWN_RESEARCH_GAPS`, derzeit 5 bis 9.

Seit dem 19.11.2026 meldet er außerdem jede angepfiffene Partie ohne Anpfiff-Schnappschuss
(nächster Abschnitt). Partien, deren Fenster verpasst ist, stehen mit Grund in
`KNOWN_SNAPSHOT_GAPS` (`src/data/kickoffSnapshots.ts`), und zwar je Partie statt je
Spieltag: fällt am Freitag ein Fenster aus, soll der Alarm für Samstag und Sonntag weiter
anschlagen. Derzeit 8 der 9 Partien von Spieltag 10.

### Anpfiff einfrieren

**Was bei Anpfiff auf der Seite steht, wird nie wieder verändert.** Zwischen 60 und 15
Minuten vor jedem Anpfiff hält `npm run kickoff-snapshot` genau das fest, was die Seite in
diesem Moment zeigt: 1X2, Torerwartung, das ganze Preisblatt, die Ergebnisverteilung und
den Spielkontext. Die Zeile kommt nach `data/kickoff_snapshots.jsonl`. Ab dann zeigt die
Seite für diese Partie nur noch den Schnappschuss, schon in den letzten Minuten vor
Anpfiff. Dadurch *ist* er der Stand bei Anpfiff und nicht bloß eine Annäherung daran.

- **Append-only.** Je Partie und Anstoßzeit eine Zeile, nie umgeschrieben. selfCheck prüft,
  dass keine Zeile doppelt ist und jede im Fenster geschrieben wurde. Eine von Hand
  nachgeschobene Zeile fällt also auf.
- **Nichts wird nachgeholt.** Verpasst der Taktgeber das Fenster, gibt es für die Partie
  keinen Schnappschuss. Die Seite zeigt dann die letzte Zeile aus dem Vorwärts-Log,
  gekennzeichnet als „Vorwärts-Log vom …“ und ohne Matrix. Gibt es auch die nicht, steht
  „keine Vorhersage festgehalten“ da. Nach Anpfiff wird **nie** live gerechnet.
- **Warum 15 Minuten Abstand:** der Commit muss vor Anpfiff noch deployt sein. Ein späterer
  Schnappschuss stünde erst nach Anpfiff online, und in den Minuten dazwischen zeigte die
  Seite etwas anderes als danach.
- **Taktgeber-Stunden:** 08–18 UTC reichen. Für den spätesten Anpfiff (20:30 Uhr im
  Winter, 19:30 UTC) liegen die Ticks 18:30 und 18:45 im Fenster. selfCheck rechnet für
  jede Partie des Spielplans nach, dass mindestens zwei Ticks hineinfallen. Die Stunden des
  Taktgebers deshalb nicht über 18 Uhr hinaus kürzen.
- Die Spieltage 1 bis 9 lagen vor der Regel. Sie zeigen das Vorwärts-Log, Spieltag 3
  nichts. Was dort bei Anpfiff auf der Seite stand, lässt sich nicht mehr herstellen.
- Von Spieltag 10 ist nur Bremen gegen Hamburg eingefroren. Der Taktgeber hatte noch keinen
  einzigen Lauf gestartet, und von GitHubs eigenen Läufen traf nur einer ein Fenster. Die
  übrigen acht zeigen das Vorwärts-Log und stehen in `KNOWN_SNAPSHOT_GAPS`.

Für den Freeze ist das neutral: kein `configHash`, keine Modelländerung. Der Schnappschuss
rechnet mit derselben Funktion wie die Seite (`src/data/displayPredictions.ts`).

### Taktgeber

GitHub startet geplante Läufe nicht zuverlässig. Nachgesehen über die Actions-API: von
Oktober bis Mitte November kamen statt gut 40 viertelstündlichen Läufen am Tag **2 bis 3**
an, oft Stunden zu spät. Keiner lag in einem Recherchefenster von Spieltag 5 bis 9.
Läufe über `workflow_dispatch` startet GitHub dagegen sofort. Deshalb gibt seit dem
24.11.2026 ein externer Dienst den Takt vor (im Repository vorbereitet am 18.11., der Job bei
cron-job.org fehlte bis dahin): er ruft alle 15 Minuten die GitHub-API auf und
startet `spielkontext.yml`. Ob recherchiert wird, entscheidet weiter allein
`research-due`; Fenster, Untergrenze und Idempotenz bleiben unverändert.

**1. Token anlegen** (GitHub → Settings → Developer settings → Personal access tokens →
Fine-grained tokens → *Generate new token*):

- Name: `tippki-taktgeber`
- Ablauf: höchstens ein Jahr, länger laufen fein eingeschränkte Tokens nicht. Einen
  Kalendereintrag eine Woche vorher setzen — ein abgelaufenes Token heißt: keine Recherche.
  Das jetzige läuft bis etwa November 2027, also mitten in die Hinrunde 2027/28 hinein. Am
  besten schon im Sommer 2027 erneuern.
- Repository access: *Only select repositories* → `marinino/tippki`
- Permissions → Repository permissions → **Actions: Read and write**. Sonst nichts.

Das Token kann damit nur Workflows dieses Repositorys starten und ansehen, nicht pushen
und nichts an Secrets oder Einstellungen ändern.

**2. Job bei [cron-job.org](https://cron-job.org) anlegen** (kostenlos, minutengenau):

- URL: `https://api.github.com/repos/marinino/tippki/actions/workflows/spielkontext.yml/dispatches`
- Zeitplan: benutzerdefiniert, Minuten `7,22,37,52`, Stunden `8–18`, jeden Tag,
  **Zeitzone UTC**. Dieselben Stunden wie der `cron` im Workflow, denn genau diesen
  Bereich prüft der selfCheck-Abschnitt „Recherchefenster“ gegen alle 34 Spieltage.
- Erweitert → Methode **POST**
- Header:
  - `Authorization: Bearer <das Token aus Schritt 1>`
  - `Accept: application/vnd.github+json`
  - `X-GitHub-Api-Version: 2022-11-28`
  - `Content-Type: application/json`
- Request-Body: `{"ref":"main","inputs":{"grund":"taktgeber"}}`
- Benachrichtigung bei Fehlschlag einschalten. GitHub antwortet auf einen angenommenen
  Aufruf mit **204**; 401 heißt Token falsch oder abgelaufen, 404 meist fehlende
  Berechtigung oder ein Tippfehler im Pfad.

**3. Prüfen.** In cron-job.org einmal *Test run* außerhalb eines Recherchefensters
auslösen: erwartet ist 204 und unter Actions → Spielkontext ein neuer Lauf mit „Noch zu
früh“ o. ä. **Nicht** im Fenster testen — ein Lauf dort recherchiert wirklich und schreibt
dauerhaft ins Vorwärts-Log. Commits aus dem Taktgeber tragen „(taktgeber)“ in der
Nachricht, so ist im Log sichtbar, woher eine Recherche kam.

Der *Test run* verlangt bei cron-job.org eine Bot-Prüfung (Cloudflare Turnstile). Im
Browser-Pane der Claude-Desktop-App scheitert sie mit „…konnten Ihre Testlauf-Anfrage nicht
verifizieren“. Dann den Job ohne Testlauf speichern und den nächsten echten Takt abwarten
(Minute 7, 22, 37 oder 52 UTC): danach zählt `npm run taktgeber-check` mindestens einen
Lauf. Meldet der Verlauf des Jobs 401, steht im Authorization-Header nicht
`Bearer github_pat_…`, sondern etwa noch ein Platzhalter.

**4. Überwachen.** Jeder Spielkontext-Lauf trägt seinen Grund im Titel: „Spielkontext
(taktgeber)“, „(manuell)“ oder „(planmaessig)“. `npm run taktgeber-check` zählt die
Taktgeber-Läufe der letzten 24 Stunden und wird rot, wenn kein einziger ankam. Die
Nachbereitung führt das montags, dienstags, donnerstags und freitags aus, also vor jedem
Spielwochenende. Weniger als die Hälfte der erwarteten 44 Läufe ist ein Hinweis, kein
Alarm. Lokal läuft die Prüfung ohne Token; nach dem *Test run* oder dem ersten Takt ist sie
der schnellste Weg zu sehen, ob die Aufrufe ankommen. Bis zum 24.11.2026 gab es sie nicht:
der Taktgeber kam vom 18.11. an nie an, weil der Job bei cron-job.org nie angelegt worden
war, und aufgefallen ist das erst nach Anpfiff von Spieltag 10. Seit dem 24.11.2026 läuft
er; der erste angenommene Takt war Lauf #276 um 10:37 UTC.

**Kosten.** 44 zusätzliche Läufe am Tag, je etwa eine Minute (überwiegend `npm ci`). Für
ein öffentliches Repository kostenlos. Wäre das Repository privat, fräße das rund 1300 der
2000 Freiminuten im Monat; dann die Stunden des Taktgebers auf 10–18 UTC verkürzen (das
früheste Fenster dieser Saison beginnt um 10:10) und den GitHub-Zeitplan entfernen.

### Der Spielplan wächst mit

Die DFL setzt die genauen Anstoßzeiten erst sechs bis acht Wochen im Voraus an; bis dahin
liegt bei OpenLigaDB jede Partie im Standardslot samstags 15:30. Das Recherchefenster
berechnet sich aus dem *ersten* Anpfiff eines Spieltags — steht dort samstags 15:30,
während in Wirklichkeit freitags um 20:30 eröffnet wird, recherchiert die Automatik am
Samstagmittag, also nach dem Freitagsspiel.

Deshalb läuft `fetch-fixtures` an **vier** Stellen:

1. In `spielkontext.yml` **vor** der Fälligkeitsprüfung, bei jedem der viertelstündlichen
   Ticks. Das ist die einzige Stelle, auf die es ankommt: die Entscheidung wird nie aus
   veralteten Zeiten berechnet. Schlägt der Abruf fehl, läuft der Workflow mit dem
   bisherigen Spielplan weiter, statt die Recherche ausfallen zu lassen.
2. In `ergebnisse.yml`, halbstündlich am Spielabend. OpenLigaDB liefert Ansetzungen und
   Ergebnisse aus demselben Endpunkt — der Job läuft ohnehin, es kostet nichts.
3. In `nachbereitung.yml`, montags, dienstags, donnerstags und freitags.
4. Von Hand über `npm run fetch-fixtures`.

Die Punkte 2 bis 4 halten die **Anzeige** aktuell. Die Korrektheit der Automatik hängt
allein an Punkt 1: selbst wenn der Spielplan sonst eine Woche alt wäre, würde im Fenster
mit frischen Zeiten gerechnet.

Verschiebt sich dabei eine Anstoßzeit, wird sie sofort committet und ausgeliefert — auch
wenn im selben Lauf gar nicht recherchiert wurde. Zwei Sicherungen im Skript: es bricht ab,
statt einen auf unter 90 % geschrumpften Spielplan zu schreiben, und von Hand gesetzte
Wappen in `teamLogos.json` bleiben stehen.

**Was passiert, wenn eine Ansetzung aus dem Zeitplan fällt.** Verlegt die DFL einen
Spieltagsauftakt auf 11:00, läge das Fenster außerhalb der `cron`-Zeilen, und der Spieltag
fiele stumm durch. Deshalb läuft `npm test` als letzter Schritt der Nachbereitung: der
Abschnitt „Recherchefenster" rechnet für alle 34 Spieltage nach, dass ihr ganzes Fenster im
Stundenbereich liegt. Der Lauf wird rot — Wochen bevor der betroffene Spieltag ansteht, und
ohne dass Daten verloren gehen, weil vorher schon committet wurde.

**Absetzungen.** Wird eine einzelne Partie in den Dezember verlegt, ist der nächste
Spieltag trotzdem der nächste *chronologisch* — nicht die kleinste Spieltagsnummer, die
noch etwas vor sich hat. Sonst bliebe der 5. bis Dezember der „nächste", sein Fenster läge
im Dezember, und die Spieltage 6 bis 15 liefen unrecherchiert durch. Siehe
`nextMatchdayOf` in [kickoff.ts](src/data/kickoff.ts).

Aus all dem folgt: der Zeitplan ist breiter, als der Spielplan es verlangt — seit dem
16.09.2026 täglich statt an fünf Wochentagen. Sparen lässt sich daran nichts Sinnvolles:
ein Lauf ohne Fälligkeit dauert Sekunden, und jeder zusätzliche Tick ist eine Chance mehr,
dass GitHub überhaupt einen startet.

**Warum der Zeitplan stumpf ist und die Entscheidung im Skript liegt.** Cron in GitHub
Actions feuert weder pünktlich noch zuverlässig: von viertelstündlich vorgesehenen Läufen
kamen an Spieltags-Freitagen zwei bis drei am Tag an. Deshalb läuft die Prüfung so oft wie
möglich, und [researchWindow.ts](src/data/researchWindow.ts) entscheidet: liegt der erste
Anpfiff des nächsten Spieltags zwischen 200 und 90 Minuten entfernt? Der erste Tick darin
recherchiert. Zwei Sperren stehen daneben: der Cache eines bereits recherchierten Spieltags
wird nicht überschrieben (sonst kostete jeder weitere Tick erneut Geld), und näher als 90
Minuten vor Anpfiff läuft nichts mehr, auch nicht von Hand — dann stehen die Aufstellungen.
`forward-eval` schließt außerdem jede Partie aus dem gepaarten Test aus, deren Recherche
näher als 90 Minuten an *ihrem* Anpfiff lag; das betrifft die Freitagspartie von Spieltag 2.

**Zeitzonen.** In `fixtures.json` stehen Anstoßzeiten ohne Zone (`2026-08-28T20:30:00`).
`new Date()` liest so etwas als Ortszeit der ausführenden Maschine — auf einem Runner in
UTC also zwei Stunden zu spät, im Winter eine. Deshalb geht jede Anstoßzeit durch
[parseKickoff](src/data/kickoff.ts), das den String explizit als Europe/Berlin liest, mit
korrektem Verhalten über beide Zeitumstellungen. Der selfCheck-Abschnitt „Anstoßzeiten sind
zeitzonenfest" vergleicht gegen absolute UTC-Zeitpunkte und läuft deshalb auf einem
deutschen Laptop wie auf einem UTC-Runner gleich durch. Die gefährlichste Stelle war nicht
die Anzeige, sondern die Sperre in `forward-log`, die nach Anpfiff nicht mehr protokolliert:
unter UTC hätte ein laufendes Spiel zwei Stunden lang noch zukünftig ausgesehen.

**Läuft ein Fenster aus dem Zeitplan?** Der selfCheck rechnet für alle 34 Spieltage nach,
dass das *ganze* Recherchefenster im Stundenbereich des Zeitplans liegt (08–18 UTC). Ein
Auftakt um 13:00 würde dort auffliegen, nicht erst im Oktober. Mit dem alten Bereich bis
16:59 wären 13 Spieltage angeschlagen, darunter jeder Freitagsauftakt. `nachbereitung.yml`
zeigt zusätzlich jede Woche, wann das nächste Fenster liegt.

**Was in GitHub hinterlegt sein muss:** ein einziges Secret, `ANTHROPIC_API_KEY`. Sonst
nichts — den Rest erledigt der mitgelieferte `GITHUB_TOKEN`. Außerhalb von GitHub: das
Token des Taktgebers bei cron-job.org (siehe „Taktgeber“).

**Kosten.** Rund 1150 Läufe im Monat. GitHub rechnet je Lauf mindestens eine Minute ab, für
private Repositories sind 2000 Minuten im Monat frei — also etwa 60 % des Kontingents. Wird
es eng, ist der Hebel das Stundenfenster in den `cron`-Zeilen, nicht die Taktung.

---

## Die gehostete Instanz

Was online steht, ist ein Abbild des letzten Commits — nicht mehr und nicht weniger.

Die App liest ihre Daten aus `data/`, und ein Deployment hat dort kein Schreibrecht. Beide
Aktualisierungsknöpfe sind deshalb serverseitig gesperrt (403) und in der Oberfläche gar
nicht erst sichtbar; `readOnly` in der Antwort von `/api/predictions` steuert das. Der
Schalter ist `NODE_ENV`: `next dev` zeigt die Knöpfe, ein Build nicht, und die tsx-Skripte
laufen ohnehin daran vorbei.

Das ist nicht nur eine technische Notwendigkeit. Ein öffentlich klickbarer
Recherche-Knopf würde den Cache zu einem beliebigen Zeitpunkt überschreiben — und der
Zeitpunkt gehört zum Eingefrorenen. Nebenbei gäbe er fremdes Geld aus. **Auf dem Hoster
gehört kein `ANTHROPIC_API_KEY` hinterlegt** — dort recherchiert nichts, der Key gehört in
die GitHub-Secrets.

### Admin-Modus

Ein Passwortfeld, mehr nicht. Sind `ADMIN_PASSWORD` (mindestens 20 Zeichen) und
`ADMIN_TOKEN_SECRET` (mindestens 32 Zeichen, zufällig, nicht das Passwort) gesetzt,
erscheint unter dem Kopf ein unscheinbarer „Admin"-Link; nach der Anmeldung kommen die
beiden Knöpfe zurück.

Fehlt eines davon, verschwindet der Link **ohne Meldung in der Oberfläche** — Besucher
sollen keinen Grund lesen. Der Grund steht dann im Server-Log („Admin-Modus nicht
verfuegbar: …"). Das Geheimnis signiert die Anmelde-Cookies; bis zum 16.09.2026 tat das
das Passwort selbst, und aus einem einzigen Cookie ließen sich Passwörter offline
durchprobieren. Erzeugen:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Ein neues Passwort oder ein neues Geheimnis meldet alle Sitzungen ab. Sie
schreiben dann nicht selbst, sondern stoßen den passenden Workflow an — derselbe Weg wie
bei der Automatik, nur von Hand ausgelöst. Dafür braucht die Instanz zusätzlich
`GITHUB_DISPATCH_TOKEN` (fein granuliert, nur dieses Repository, „Actions: Read and
write"). Fehlt er, sagt die Oberfläche das, und die Workflows lassen sich weiterhin auf
GitHub selbst starten.

Der Recherche-Knopf setzt `erzwingen=true` — er übergeht also das Zeitfenster und die
Idempotenzsperre. Genau dafür ist er da: wenn der planmäßige Lauf ausgefallen ist. Die
90-Minuten-Grenze vor Anpfiff bleibt trotzdem stehen, und nach Anpfiff läuft gar nichts
mehr.

Ohne vollständige Admin-Konfiguration gibt es keinen Login, keine Knöpfe und keine Anmeldemaske —
die Instanz ist dann rein zum Anschauen. Die Sperre sitzt in den Routen selbst, nicht in
der Oberfläche: wer das Flag im Browser umbiegt, sieht Knöpfe, die 403 liefern.

### An die Daten kommen

Der Reiter **Daten** erscheint nur für einen angemeldeten Admin. Er listet jede gepflegte
Datei mit Größe, einzeln herunterladbar, dazu „Alles herunterladen" als ZIP — die
historischen Saison-CSVs eingeschlossen, rund 470 kB für 1,9 MB Daten. Das ist der Weg für
Auswertungen und für eine lokale Arbeitskopie.

Bearbeitet wird **nicht** hier, sondern auf GitHub: je Datei ein Link in den Editor und
einen in die Historie. Dort gibt es Diff, Zurücknehmen und eine nachvollziehbare
Änderungsspur — alles, was ein Textfeld in dieser Oberfläche nicht hätte, dafür aber ohne
die Möglichkeit, den Spielplan mit einem Tippfehler unbemerkt unbrauchbar zu machen. Ein
Commit dort stößt ohnehin ein Deployment an, nach ein bis zwei Minuten steht die Änderung
hier.

Der Endpunkt gibt nur Namen aus einer festen Liste heraus
([dataFiles.ts](src/data/dataFiles.ts)), nie einen Pfad aus dem Request — `../../.env` ist
damit kein Dateiname, sondern ein unbekannter Eintrag.

Absichtlich ohne Zeitstempel je Datei: in der Cloud stammen die Änderungsdaten aus dem
Build und stünden für alle Dateien gleich. Was gilt, ist der Stand der Auslieferung, und
der steht einmal oben.

### Was committet wird

`data/D1_2627.csv` (Ergebnisse und Schlussquoten), `data/xg_bundesliga.json` (xG),
`data/llm_context_cache.json` (die Recherche) und `data/forward_log.jsonl` (die Evidenz).
Die Workflows erledigen das; von Hand ginge es genauso.

**`data/forward_log.jsonl` ist seit der Automatik versioniert.** Vorher stand es in
`.gitignore` — das ging, solange `forward-log` auf einem Rechner lief, der stehen bleibt.
In einem Wegwerf-Container wäre die Evidenz der Saison nach jedem Lauf weg. Versioniert
bekommt sie außerdem etwas, das eine append-only-Datei allein nicht hat: eine nachprüfbare
Historie. Wer eine einmal abgegebene Vorhersage nachträglich ändert, ändert damit auch die
Commit-Kette.

### Der Marker auf der Karte

Vier Zustände statt eines Ja/Nein, weil „reines Modell" bisher drei sehr verschiedene Fälle
zusammenwarf:

| Anzeige | Bedeutung |
|---|---|
| Modell + Kontext | recherchiert, Torerwartung korrigiert |
| recherchiert · ohne Befund | recherchiert, nichts gefunden, was die Zahlen bewegt |
| Recherche fehlgeschlagen | Lauf war da, Antwort nicht zuzuordnen — steht mit Grund in den Details |
| reines Modell | für diese Partie wurde nicht recherchiert |

Der Unterschied trägt: läuft die Automatik still ins Leere, sah das vorher aus wie ein
unauffälliger Spieltag. Und beim Beobachten der Korrekturgrößen (siehe unten) ist „inert"
etwas anderes als „hat nie stattgefunden".

**Der Marker allein reicht aber nicht.** An Spieltag 1 stand bei allen neun Partien
„recherchiert · ohne Befund" — korrekt nach dieser Tabelle, denn ein Kontext lag ja vor. Dass
die Recherche in Wahrheit keine einzige Websuche abgesetzt hatte, konnte die Karte nicht
zeigen. Deshalb steht die Suchzahl seit dem 01.09.2026 im Cache und im Log, und deshalb ist
sie in „Beobachten" der **erste** Punkt, nicht einer von mehreren.

---

## Eingefroren — nicht anfassen

**Die Faustregel: steht es im `configHash`, ist es eingefroren.** Das ist keine Konvention,
sondern mechanisch geprüft — [selfCheck.ts](src/scripts/selfCheck.ts), Abschnitt
„Konfigurations-Hash", geht jedes einzelne Feld durch und verlangt, dass es den Hash bewegt.

| Was | Wo | Wert |
|---|---|---|
| Zeitgewichtung und Ridge | `teamStrength.ts` | `PRODUCTION_MODEL_OPTIONS` = 500 d / 8 |
| Form-Fenster und -Gewicht | `xgForm.ts` | `XG_FORM_WINDOW`, `XG_FORM_WEIGHT` |
| Matrix-Parameter | `scoreMatrix.ts` | `RHO`, `DRAW_BOOST`, `MAX_GOALS` |
| Kalibrierungstemperatur | `scoreMatrix.ts` | `DEFAULT_OUTCOME_TEMPERATURE` = 1,20 |
| LLM-Dämpfung | `llmAdjustment.ts` | `DEFAULT_LLM_GAIN` = 0,6 |
| LLM-Klammer | `llmAdjustment.ts` | `DEFAULT_LLM_MAX_LOG_ADJUSTMENT` = 0,15 |
| Rechercheanweisung | `matchContext.ts` | `SYSTEM_PROMPT`, `buildMatchdayPrompt` |
| Faktengewichte | `factMapping.ts` | `ROLE_WEIGHTS`, `IMPORTANCE_SCALE`, Aggregation |
| Sprachmodell | `modelProfile.ts` / `LLM_MODEL` | `claude-haiku-4-5` |
| Extraktionsblock | `matchContext.ts` | `EXTRACTION_BLOCK_SIZE` = 3 |
| Suchbudget | `anthropicClient.ts` | `MAX_SEARCHES` = 14 |
| Modelllogik | `pipelineConfig.ts` | `MODEL_LOGIC_VERSION` = 0 |

**Ab Spieltag 11 rechnet der Kandidat 2027/28** (siehe „Umstellung ab Spieltag 11“ weiter
unten). Für ihn gelten die Werte aus `CANDIDATE_2027` in `candidate.ts`:

- Fit-Ziel halb Tore, halb xG;
- Form nur aufs Kräfteverhältnis;
- T = 1,25 zur Grundrate.

Eingefroren ist das unter `KANDIDAT_CONFIG_HASH` = `59ddd123`. Alles andere in der Tabelle gilt
für beide Pipelines, und beide Hashes nagelt selfCheck fest.

Die letzten drei Zeilen und ein breiterer Abdruck der Faktenzuordnung stehen seit dem
18.11.2026 im Hash, und zwar **verankert**: sie gehen nur ein, wenn sie vom Stand beim
Einfrieren abweichen (`HASH_ANCHOR` in [pipelineConfig.ts](src/model/pipelineConfig.ts)).
Solange nichts abweicht, bleibt der Hash bitgleich `3cc0ddad`, das Log wurde dafür also
nicht geschnitten. Vorher hätte eine Änderung an einem dieser Werte den Hash gar nicht
bewegt. selfCheck verlangt außerdem, dass der Hash `FROZEN_CONFIG_HASH` trifft, und
`forward-log` meldet sich laut, sobald er den eingefrorenen Stand verlässt. Den Anker nie
nachziehen, um eine Änderung „einzupflegen“, sonst sieht der Hash sie wieder nicht.

Dazu kommt seit der Automatik ein Wert, der **nicht** im `configHash` steht und trotzdem
eingefroren ist: `LEAD_MINUTES` = 180 in [researchWindow.ts](src/data/researchWindow.ts).
Das ist der Recherchezeitpunkt, der oben als „eine Handlung, kein Parameter" beschrieben
ist — er ist jetzt beides. Dass er in Code steht, macht ihn nachprüfbar, aber nicht
beliebig: ihn im Saisonverlauf zu verschieben erzeugt genau die zwei Populationen, vor
denen der Abschnitt oben warnt, und der Hash würde es diesmal nicht einmal anzeigen.
`TOLERANCE_MINUTES` und `HARD_FLOOR_MINUTES` sind Betriebsparameter und dürfen sich
bewegen, solange das Fenster eng bleibt.

**Warum.** Der LLM-Layer lässt sich nicht backtesten — das Modell hinter dem LLM kennt den
Ausgang alter Spiele. Das Vorwärts-Log ist die einzige ehrliche Evidenz, die es je geben
wird. Diese Parameter im Saisonverlauf an den eigenen Ergebnissen nachzuziehen verbrennt sie
genauso, wie Tunen auf dem Testset das Testset verbrennt — nur ohne Rettungsanker: ein
zweites Vorwärtsjahr kostet ein Jahr.

Dazu die Fallzahl. 306 Spiele je Saison, davon vielleicht die Hälfte mit echtem Unterschied.
Ein Effekt von 0,005 RPS — die Größenordnung, die den Marktabstand schließen würde — braucht
ein Vielfaches davon. Was nach zehn Spieltagen sichtbar wird, ist Rauschen, und ein
Parameter, der auf Rauschen gedreht wird, wird schlechter.

**Wie lange.** Nicht bis Saisonende, sondern bis genug Vorwärtsevidenz da ist, sie zu
bewegen. Realistisch zwei bis drei Saisons. 0,6 ist ein bewusst zurückhaltender Prior, kein
gefitteter Wert.

**Was passiert, wenn doch.** Der Hash ändert sich, `forward-eval` gruppiert danach und
weigert sich ohne `--pool`, darüber hinweg zu mitteln. Aus einer Saison à 306 werden zwei à
150, und keine davon löst etwas auf. Das ist kein Schutz vor der Änderung — nur davor, dass
sie unbemerkt bleibt.

---

## Frei — jederzeit änderbar

Alles, was die Vorhersage nicht verändert:

- **Auswertung** (`src/eval/`) — Metriken, Signifikanztests, Kalibrierung, Ausgabeformate,
  und wie der Backtest seine Trainingsmenge schneidet (`buildContexts` gegen
  `buildWalkForwardContexts`). Rückwirkend auf alle geloggten Zeilen anwendbar, deshalb
  harmlos.
- **UI** (`src/app/`) — Darstellung, Sortierung, was angezeigt wird.
- **Skripte und CLI-Ausgaben** (`src/scripts/`) — solange sie nichts an der Pipeline drehen.
- **Datenaktualisierung** — `refresh`, `refresh-market`, Teamnamen-Zuordnungen, Fixtures, und
  aus welcher Quelle ein fehlendes xG kommt. Werte, die schon im Feed stehen, bleiben.
- **Zeitpläne** — die `cron`-Zeilen in `.github/workflows/`, solange das Recherchefenster
  weiter getroffen wird. Der selfCheck prüft genau das.
- **Admin-Modus und Hosting** — Passwort, Token, Oberfläche. Sie verändern keine Zahl.
- **Tests** — neue Prüfungen sind immer willkommen.
- **Mehrliga-Messbasis** — `ligen/`, `npm run ligen`, `src/data/leagues.ts` und
  `src/eval/leagueBacktest.ts`. Das ist reine Auswertung über fünf Ligen, sie berührt keine
  Vorhersage (selfCheck prüft das).
  - Frei ist sie nur auf der Entwicklung 2016 bis 2022.
  - Der Holdout 2023 bis 2025 gehört festgelegten Messplänen (MESSLAUF.md).

---

## Beobachten, aber nicht nachdrehen

Diese Dinge sagen etwas über das *Verhalten* des Layers, nicht über seine Trefferquote.
Sie kosten deshalb nichts und sollten laufend angeschaut werden.

**Zuerst die Suchzahl, dann alles andere.** Das ist keine Stilfrage, sondern die Lehre aus
Spieltag 1 (siehe unten): stand die Recherche still, sind sämtliche Zahlen darunter
bedeutungslos, und sie sehen trotzdem unauffällig aus.

0. **Hat überhaupt gesucht worden?** — `usage.webSearches` und `usage.researchChars` in
   `data/llm_context_cache.json`, dieselben Zahlen in jeder Logzeile und in der
   Job-Zusammenfassung des Workflows. Zweistellige Suchzahl und ein Bericht von mehreren
   tausend Zeichen heißt: die Recherche lief. Steht dort eine Warnung mit
   `max_uses_exceeded`, war das Suchbudget zu knapp — dann sind alle Nullbefunde dieses
   Spieltags wertlos, und `MAX_SEARCHES` in [anthropicClient.ts](src/llm/anthropicClient.ts)
   gehört hoch. Zwei Riegel greifen inzwischen von selbst und schreiben dann **nichts**:
   keine einzige Websuche, oder erschöpftes Budget bei null Faktoren über den ganzen
   Spieltag. Der zweite ist der wichtigere — beim Ausfall von Spieltag 1 liefen durchaus
   einzelne Suchen, nur zu wenige. Fehlt der Cache also ganz, ist das die Automatik, die
   funktioniert hat, und nicht ihr Versagen.
1. **Größe der Korrekturen** — `homeLogAdj` / `awayLogAdj` in jeder Logzeile, in der UI als
   „Torerwartung Heim −8 %, Auswärts +6 %". Liegen sie durchweg bei 0,01, ist der Layer
   faktisch inert und die Frage nach dem richtigen Gain verfrüht. Erst nach Punkt 0 zu
   lesen: „inert" heißt nur dann etwas, wenn die Recherche nachweislich stattgefunden hat.
2. **Wie oft die Klammer greift** — schlägt sie ständig an, ist die Recherche zu
   enthusiastisch oder die Aggregation zu additiv.
3. **Qualität der Fakten** — findet das LLM die Ausfälle, die es wirklich gab? War
   „bestätigt" bestätigt? Stimmen die Quellen? Das prüfst du gegen die öffentliche Realität,
   nicht gegen Ergebnisse. Hier sitzt vermutlich der größere Hebel: ein falsch extrahierter
   Fakt ist durch keinen Gain zu retten.
3b. **Zuordnung der Antworten** — seit dem 10.09.2026 mitgeschrieben, in `usage.matching` im
   Cache und als Tabelle unter `npm run refresh-llm`. Sie beantwortet die Frage, die sich am
   Cache von Spieltag 2 nicht beantworten ließ: dort fielen drei Partien mit „keine
   zuordenbare Antwort" aus — und zwar **exakt Partie 4 bis 6, also genau ein
   Extraktionsblock**. Ob das Modell für diesen Block nichts geliefert hatte oder ob es
   geliefert hatte und wir es nur nicht zuordnen konnten, war nicht entscheidbar. Der
   Unterschied ist groß: das eine wäre ein Recherche- oder Prompt-Problem (Prompt ändern =
   neuer Fingerabdruck = gespaltenes Log), das andere eine Zeile Namensnormalisierung in
   `matchToFixtures` ohne jede Auswirkung auf die Pipeline.

   Ab jetzt steht der Grund im Klartext im Cache, samt der Namen, die das **Modell** benutzt
   hat. Steht dort „SC Freiburg" statt „Freiburg", ist die Sache in einer Zeile erledigt.
   Nicht vorher am Prompt drehen — erst den nächsten Refresh abwarten und lesen.

   **Stand 09.12.2026: repariert.** Genau dieser Fall, nur häufiger als gedacht: an den
   Spieltagen 4, 10 und 12 gingen neun Partien mit zusammen 72 Fakten verloren, weil das
   Modell offizielle Vereinsnamen schrieb („Eintracht Frankfurt“, „SV Werder Bremen“, „SC
   Paderborn“). Der Alarm blieb grün, weil er nur eine Partie mit Kontext je Spieltag
   verlangt. Die Zuordnung läuft jetzt über eine Namensliste
   ([teamAliases.ts](src/data/teamAliases.ts)), und alle neun Antworten fänden damit ihre
   Partie. Prompt, Faktenzuordnung und Hash bleiben unverändert (siehe „Vorgefallen“ unten).
   Eine Antwort mit vertauschtem Heim und Gast wird bewusst nicht zugeordnet, auch nicht über
   die Position: ihre Heimfaktoren gehörten sonst der Gastmannschaft.
4. **Verteilung von `certainty`** — offen seit dem Umbau vom 01.09.2026: im ersten
   verifizierten Lauf kamen 35 von 37 Faktoren als `reported` zurück, und `reported` dämpft
   in [factMapping.ts](src/llm/factMapping.ts) mit 0,25. Die Sicherheitsachse wirkt damit
   derzeit als gleichmäßige Viertelung statt als Unterscheidung. Ob das ehrlich ist (eine
   abgeschriebene Verletztenliste *ist* keine Vereinsmeldung) oder eine zu vorsichtige
   Formulierung im Extraktionsprompt, entscheidet sich mit ein paar Spieltagen Daten — die
   `certainty` jedes Faktors steht im Vorwärts-Log. Nicht vorher am Mapping drehen.

   **Stand 27.12.2026:** Der Anteil von `reported` kippt je Spieltag: 17 von 23 Fakten an
   Spieltag 10, keiner von 74 an Spieltag 11, dann 8 von 61, 52 von 82 und 13 von 58. Wie stark der
   Layer wirkt, hängt damit auch an der Wortwahl. Was daraus folgt, wird erst nach der Saison
   entschieden (VERBESSERUNGEN.md, Punkt 23).
5. **Abweichungen vom Markt, nach Ursache** — seit dem 18.11.2026 steht in
   `npm run predict` unter jeder Partie dieselbe Vorhersage ohne Formkurve. Wo wir deutlich
   anders liegen als der Buchmacher, zuerst dort nachsehen. Verschwindet die Abweichung ohne
   Form, ist sie nach der Validation meist unser Fehler: 54 % des gesamten Rückstands
   sitzen auf den 8 % der Spiele, in denen nur die Form uns vom Markt trennt
   (`npm run form`, Abschnitt 4; VERBESSERUNGEN.md, Punkt 6). Interessanter ist die andere
   Sorte, die auch ohne Form bleibt. Dort weiß entweder der Markt etwas, das uns fehlt
   (Ausfälle, Aufsteiger wie in VERBESSERUNGEN.md Punkt 15), oder wir wissen etwas, das er
   falsch gewichtet. Nur der zweite Fall wäre ein Weg, ihn zu schlagen. Bisher traut dort
   fast immer der Markt seinem Favoriten mehr zu als wir (89 % dieser Spiele) und liegt
   vorn, wenn auch nicht signifikant (90 Spiele). Quoten bleiben dabei Maßstab, nie
   Eingabe. Ergebnisquoten von Tipico sind wegen ihrer Marge nur Anschauung; gemessen wird
   gegen die Schlussquote.

Beobachtung ist keine Erlaubnis zum Nachdrehen. Wird ein Befund groß genug, wird er
aufgeschrieben und **nach** der Saison umgesetzt.

---

## Sonderfall: ein echter Fehler

Ein Fehler ist kein Tuning-Wunsch. Fällt in der Saison auf, dass etwas nachweislich falsch
rechnet — nicht „suboptimal", sondern falsch —, wird es repariert. Dann gilt:

1. Reparieren, Grund im Code dokumentieren.
2. Der Hash ändert sich. Das ist richtig so: es *ist* eine andere Pipeline. **Aber nur von
   selbst, wenn sich eine Zahl, der Prompt, das Modell oder die Faktenzuordnung bewegt.**
   Eine Reparatur an der *Logik* der Modellseite (`xgForm.ts`, `teamStrength.ts`,
   `predictMatch.ts`, `scoreMatrix.ts`, `predictPipeline.ts`) sieht der Hash nicht. Dann
   `MODEL_LOGIC_VERSION` in [pipelineConfig.ts](src/model/pipelineConfig.ts) um eins
   erhöhen, im selben Commit wie die Reparatur. Vergisst man das, schlägt seit dem
   27.12.2026 der selfCheck an („Modelllogik: Verhaltensabdruck“). Nach dem Hochzählen
   gehört dort eine neue Zeile in `LOGIC_FINGERPRINTS`, die alte bleibt stehen.
3. `FROZEN_CONFIG_HASH` und `KANDIDAT_CONFIG_HASH` auf die neuen Hashes setzen (selfCheck schlägt sonst an) und hier
   unter „Vorgefallen“ festhalten, ab welchem Spieltag er gilt.
4. Im Log stehen ab da zwei Gruppen. `forward-eval` wertet sie getrennt aus. Nicht `--pool`
   benutzen, um das zu übertünchen.

Die Grenze ist nicht immer scharf. Der Test: lässt sich die Änderung begründen, **ohne** auf
die Ergebnisse dieser Saison zu schauen? Dann ist es eine Reparatur. Sonst ist es Tuning.

### Vorgefallen: Spieltag 1, repariert am 01.09.2026

Der bislang einzige Anwendungsfall dieses Abschnitts, und als Muster brauchbar.

**Befund.** Der Spielkontext von Spieltag 1 war wertlos: neunmal derselbe Satz,
`foundAnything: false`, keine Quellen, in jeder Logzeile `homeLogAdj: 0`. Der gepaarte Test
hatte nichts zu vergleichen.

**Ursache**, nachgestellt und reproduziert: Bei neun Partien setzt das Modell seine
Websuchen parallel ab. Ist das Budget dafür zu knapp, läuft eine Suche durch, der Rest
kommt als `max_uses_exceeded` zurück — und dann bricht das Modell die Recherche ab und
füllt für *jede* Partie denselben Nullsatz ein, ohne den Fehlschlag zu melden. Zweiter,
davon unabhängiger Befund: achtzehn Mannschaften gleichzeitig auf neun Paarungen zuzuordnen
überfordert die Modelle ohnehin. Gleicher Tag, gleiche Nachrichtenlage, nur die Partienzahl
verändert:

| Last | Suchen | Befunde |
|---|---|---|
| 3 Partien, Haiku 4.5 | 8 | 5 Faktoren bei 1 von 3 |
| 9 Partien, Sonnet 5 | 25 | **0 von 9** |

**Reparatur.** Recherche und Extraktion getrennt (zwei Stufen, siehe oben), Rechercheanweisung
auf Ausfälle und Rückkehrer verengt, und im Extraktionsprompt wird Unsicherheit jetzt über
`certainty: reported` abgebildet statt durch Wegwerfen — der alte Prompt ließ jeden Zweifel
zum Totalverlust des Fakts führen. Dazu vier Riegel, damit dieselbe Bauart von Ausfall nicht
noch einmal lautlos bleibt: zwei Abbruchriegel statt zu schreiben (keine einzige Websuche,
oder erschöpftes Budget bei null Faktoren über den ganzen Spieltag), Suchfehler werden
gemeldet statt beim Quellensammeln übersprungen, Suchzahl und Berichtslänge stehen in Cache
und Log, und Quell-URLs werden über alle Fortsetzungsrunden gesammelt statt nur aus der
letzten Antwort.

Der zweite Riegel ist der eigentlich wichtige, und das war beim ersten Anlauf nicht klar:
ein Riegel nur auf „null Suchen" hätte diesen Ausfall **nicht** gefangen. Im nachgestellten
Fall setzte das Modell fünf Suchen parallel ab, eine lief durch, vier liefen ins Limit — die
Suchzahl war also 1 und nicht 0. Erst die Kombination aus Budgetfehler und null Faktoren
über den ganzen Spieltag beschreibt das Aufgeben eindeutig.

**Was das gekostet hat, außer Geld:** einen Spieltag Evidenz. Spieltag 1 behält seinen alten
Hash und seine neun Nullzeilen; die tragen zum gepaarten Vergleich nichts bei.

**Warum das eine Reparatur war und kein Tuning:** die Begründung steht vollständig ohne einen
Blick auf ein einziges Ergebnis dieser Saison. Der Hash hat sich entsprechend geändert
(`llmPromptFingerprint`), und `forward-eval` trennt die beiden Gruppen von selbst.

### Vorgefallen: Spieltag 3, repariert am 10.09.2026

**Befund.** Die Tipps waren offen unsinnig: Dortmund–Paderborn 0:0 mit 86 %, Hamburg–Leipzig
mit Quote 1,00 und häufigstem Ergebnis 10:0, Hoffenheim–Stuttgart mit einer Torerwartung von
21 968 : 32 944.

**Ursache.** Die Teamstärken entstanden über Saisonblöcke: ein eigener Fit je Saison, danach
nach Aktualität gemittelt mit `SEASON_RECENCY_WEIGHTS` = [0,6, 0,3, …]. Die Stufung setzt
stillschweigend voraus, dass die neueste Saison eine **fertige** Saison ist. Mitten im
Saisonverlauf stimmt das nie. Bei 18 gespielten Spielen ist der Ein-Saison-Fit gar nicht
identifiziert — er divergiert —, und 60 % der fertigen Stärke hingen daran. Bayern bekam so
den schwächsten Angriff der Liga (exp(attack) = 0,18), Werder Bremen den stärksten (15,2).

Der Zeitverlauf im Vorwärts-Log zeigt es sauber: Spieltag 1 wurde geloggt, als 2026 noch
**null** Spiele hatte — die neueste Saison war 2025, vollständig, und Bayern–Stuttgart stand
bei plausiblen 3,15 : 1,17. Mit den ersten neun Ergebnissen kippte es (Stuttgart–Köln
1,11 : 1,33), mit achtzehn brach es zusammen. Der Fehler ist am Saisonanfang am größten und
verschwindet gegen Saisonende — also genau umgekehrt zur Intuition.

Drei Nebenbefunde, alle für sich schon Fehler: `DEFAULT_MAX_SWEEPS` = 200 war zu niedrig
(der Ridge braucht 600–1600), das Flag `converged` wurde berechnet und nirgends geprüft, und
`PipelineConfig` führte `ridgePseudoMatches` und `seasonRecencyWeights` im Hash, ohne dass
sie je an `buildLeagueModel` weitergereicht wurden — der Hash beschrieb eine Konfiguration,
die so gar nicht lief.

**Reparatur.** Produktiv läuft jetzt `PRODUCTION_MODEL_OPTIONS`: ein einziger Fit über alle
Spiele mit exponentieller Zeitgewichtung (Halbwertszeit 500 Tage) und Ridge 8. Der Weg hat
das Problem bauartbedingt nicht — 18 junge Spiele sind dort 18 Spiele unter 3690, und ihr
Gewicht wächst von selbst mit dem Saisonverlauf. Dazu: Sweep-Deckel hoch, Nichtkonvergenz
wirft jetzt statt still weiterzurechnen, und die Fit-Felder der `PipelineConfig` kommen aus
derselben Quelle wie der Fit.

**Warum keine Zahl den Wechsel belegt.** `npm run tune-model` auf Validation: **0 von 39**
Kandidaten überschreiten die Annahmeschwelle. Das ist kein Zufall — `buildContexts` trainiert
ausnahmslos auf Saisons *vor* der Testsaison, die jüngste Trainingssaison ist dort also immer
vollständig, und die Lage, in der die Saisonblöcke auseinanderfliegen, kommt in **keinem**
Backtest vor. Sie kommt nur jeden Samstag vor. Der Wechsel ist deshalb strukturell begründet;
was die Messung beisteuert, ist die Auskunft, dass er im messbaren Bereich nichts kostet
(RPS 0,2040 gegen 0,2044). Die eine belastbare Aussage der Tabelle: kurze Halbwertszeiten
(≤ 250 d) sind messbar **schlechter** — „einfach aktueller rechnen" wäre die falsche Antwort
gewesen.

**Der neue Riegel.** `selfCheck` prüft ab jetzt nicht nur Bausteine gegen Referenzrechnungen,
sondern das fertige Produkt: die Torerwartungen des nächsten Spieltags auf echten Daten,
gegen eine weite Plausibilitätsschranke, plus eine zweite unabhängige Schranke darauf, dass
keine Ergebniszelle über 35 % kommt. Genau das fehlte — alle 4406 bisherigen Prüfungen liefen
grün durch, während die Startseite 10:0 anzeigte, weil jeder Baustein für sich in Ordnung war
und nur ihr Zusammenspiel auf den heutigen Daten kaputt war.

**Was das gekostet hat:** Spieltag 2 und 3 an Evidenz. Spieltag 2 wurde mit dem verzerrten
Fit geloggt und behält seinen alten Hash.

### Am selben Tag: die Messlatte auf `marketAverageClose` umgestellt

Kein Pipeline-Eingriff — die Messlatte ist Auswertung, ändert keine Vorhersage und keinen
`configHash`, und ist rückwirkend auf alle geloggten Zeilen anwendbar. Sie ändert aber, was
**jede** berichtete Vergleichszahl bedeutet, deshalb steht sie hier.

Anlass: football-data führt für 2026/27 **keine** Pinnacle-Schlussquote mehr — 0 von 18
Partien. Da `evaluateRun` Spiele ohne Messlatte überspringt (`requireBenchmark`), hätte der
Vorwärtsvergleich dieser Saison nicht „Fehler" gemeldet, sondern Fallzahl 0 — und eine leere
Auswertung sieht aus wie eine, die nur noch keine Daten hat.

| Split | pinnacleClose | marketAverageClose | marketAverageOpen |
|---|---|---|---|
| VALIDATION 2018–2022 | 1529 (100 %) | 1224 (80 %) | 1530 (100 %) |
| TEST 2023–2025 | 761 (83 %) | 918 (100 %) | 918 (100 %) |
| laufend 2026 | **0 (0 %)** | 18 (100 %) | 18 (100 %) |

Der Preis: Saison 2018 hat 0/306 Marktmittel-Schlusskurse und fällt aus der Validation, die
von 1529 auf 1224 Spiele schrumpft. **Alle früher berichteten Validation-Zahlen beziehen sich
auf die größere Menge und sind mit den neuen nicht direkt vergleichbar.**

Nicht gewählt wurde `marketAverageOpen`, obwohl es überall 100 % abdeckt: die
Eröffnungsquote ist der schwächere Gegner, weil zwischen Eröffnung und Anpfiff genau die
Information einfließt, die das Modell schlagen können muss.

Zu erwarten und **nicht** als Fortschritt zu lesen: gegen das Marktmittel ist der
1X2-Abstand kleiner (RPS Δ −0,0026, p = 0,144 statt Δ −0,0033, p = 0,039). Das Marktmittel
enthält weichere Buchmacher als Pinnacle, und die Spielmenge ist eine andere. Der
Torsummen-Markt bleibt unverändert die klare Schwachstelle (Δ −0,0212, p = 0,001).

Ein Riegel dazu im selfCheck: die **voreingestellte** Quelle muss die laufende Saison zu über
90 % abdecken. Die vorhandene Prüfung genügte nicht — ihr reichte, dass *irgendeine* Quelle
die Saison abdeckt, auch wenn die voreingestellte es nicht tut.

### Ebenfalls am selben Tag: `npm run walk-forward`

Auch das ist reine Auswertung — kein Eingriff in die Vorhersage, kein `configHash`.

`buildContexts` trainiert ausnahmslos auf Saisons **vor** der Testsaison. Die jüngste
Trainingssaison ist dort also immer vollständig, und der Zustand „mitten in einer
angefangenen Saison" — der Zustand, in dem das Modell jeden Samstag läuft — kommt kein
einziges Mal vor. `halfLifeDays` und `ridgePseudoMatches` waren damit nur auf *eine* ihrer
zwei Wirkungen gemessen: „wie weit soll die Historie zurückreichen". Die andere Hälfte,
die Reaktionsgeschwindigkeit im Saisonverlauf, hatte nie ein Messgerät.

`buildWalkForwardContexts` fittet vor jedem Spieltag neu, mit allem bis dahin Gespielten.
Schnitt vor dem **frühesten** Anpfiff des Spieltags — die getreue Nachbildung des
Echtbetriebs, wo die Automatik einmal je Spieltag läuft (ein Sonntagsspiel kennt das
Freitagsergebnis auch produktiv noch nicht). Ein Fit kostet 23 ms, ein voller Durchlauf
wenige Sekunden; die Rechenzeit war also nie der Grund, warum es das nicht gab.

**Erster Befund, auf Validation, über RPS und LogLoss gleichlautend:** der Refit im
Saisonverlauf bringt **nichts**. RPS Δ −0,0004 (p = 0,63), LogLoss Δ −0,0017 (p = 0,53) —
walk-forward ist eher minimal schlechter. Und kurze Halbwertszeiten sind auch dann
schlechter, wenn das Modell den laufenden Saisonstand wirklich sehen darf, jetzt sogar
signifikant: 250 d −0,0012 (p = 0,021), 180 d −0,0021 (p = 0,008), 90 d −0,0050 (p = 0,001).
Die produktiven 500 d + Ridge 8 liegen im flachen Feld an der Spitze.

Das ist eine echte Antwort und nicht die erwartete: der laufende Saisonstand trägt zur
**Stärkeschätzung** praktisch nichts bei. Die aktuelle Information kommt über die
Formkurve, und die läuft ohnehin ausschließlich auf dieser Saison.

**Der Nachweis, dass das Werkzeug taugt:** mit der alten Saisonblock-Einstellung läuft
`buildContexts` an der Saisongrenze anstandslos durch — genau deshalb blieb der Fehler
wochenlang unsichtbar. Derselbe Aufbau walk-forward bricht ab mit

> `Fit fuer Saison 2018 (18 Spiele) ist nach 20000 Sweeps nicht konvergiert`

**18 Spiele** — exakt der Saisonstand, bei dem diese Woche die Tipps zerbrachen. Beides ist
im selfCheck festgenagelt, zusammen mit dem Nachweis, dass kein Spiel in einen Fit fließt,
das zum Vorhersagezeitpunkt noch nicht gespielt war (ein Datenleck sieht aus wie ein
besseres Modell und wäre sonst nicht zu bemerken).

---

### Vorgefallen: Umstellung auf den Kandidaten ab Spieltag 11, beschlossen am 19.11.2026

Kein Fehler, sondern eine bewusste Ausnahme vom Freeze, auf Wunsch des Betreibers.

**Was sich ändert:**
- Ab Spieltag 11 rechnen Seite, Vorwärts-Log, Anpfiff-Schnappschuss, `npm run predict` und die
  Simulation mit dem Kandidaten 2027/28 (`src/model/candidate.ts`, MESSLAUF.md Messplan 2).
- Seine Bestandteile:
  - Fit auf 50 % Tore und 50 % xG;
  - Form nur auf das Kräfteverhältnis, die Torsumme bleibt;
  - Temperatur T = 1,25 zur Grundrate der Spiele vor der Saison.
- Neuer Hash `59ddd123` (`KANDIDAT_CONFIG_HASH`). Die eingefrorene Pipeline behält `3cc0ddad`.
- Geschaltet wird nach Spieltag, nicht nach Datum (`src/model/livePipeline.ts`). Spieltag 10
  bleibt deshalb ganz beim alten Stand, auch Nachträge und verlegte Partien. Sein Basismodell
  wurde am 18.11. unter `3cc0ddad` protokolliert. Wann der Code auf `main` landet, ist damit
  gleichgültig, solange es vor dem Basis-Log für Spieltag 11 geschieht, also vor Mittwoch,
  25.11.2026, 20:30.

**Was sich nicht ändert:**
- Der LLM-Layer bleibt eingefroren: Gain, Klammer, Prompt, Faktenzuordnung, Modell. Ab
  Spieltag 11 legt er sich auf die Torerwartungen des Kandidaten.
- Messplan 2 vergleicht weiter den Kandidaten mit der eingefrorenen Pipeline 2026. Beide werden
  walk-forward nachgerechnet, egal welche live lief.

**Warum das vertretbar ist:**
- Die Begründung kommt ohne ein Ergebnis dieser Saison aus: Bundesliga-Validation und vier
  weitere Ligen (MESSLAUF.md, „Mehrliga-Messbasis“). Dort gewinnt der Kandidat in allen fünf
  Ligen beim exakten Ergebnis und in vier bei der Torsumme.
- Der Preis für das Vorwärts-Log ist klein. In der Gruppe `3cc0ddad` haben nur 7 Partien
  Spielkontext, alle von Spieltag 4, weil die Spieltage 5 bis 9 ohne Recherche blieben. Dazu
  kommt Spieltag 10.
- Auch die gehen nicht verloren. Das Log speichert die recherchierten Fakten je Partie, und die
  Umrechnung in Torerwartung ist eingefroren. „Kandidat mit Spielkontext“ lässt sich deshalb für
  jede recherchierte Partie ehrlich nachrechnen.

**Geprüft vor dem Merge:**
- `npm test` ist grün, mit dem neuen Abschnitt „Kandidat 2027/28 festgeschrieben“.
- Live rechnet der Kandidat Zelle für Zelle wie `candidateMatrix`.
- Eine Kopie von `main` als Referenz und eine Prüfkopie des neuen Stands, die schreiben durfte:
  - Seite und `npm run predict` sind für Spieltag 10 identisch mit `main`.
  - Das Vorwärts-Log schreibt für Spieltag 10 nichts (alles unter `3cc0ddad` vorhanden) und für
    Spieltag 11 neun Zeilen unter `59ddd123`.
  - Der Anpfiff-Schnappschuss friert eine Partie von Spieltag 10 unter `3cc0ddad` ein, eine von
    Spieltag 11 unter `59ddd123`. Ein zweiter Lauf schreibt nichts.

**Im Log stehen ab da zwei Gruppen.** `forward-eval` wertet sie getrennt aus, wie nach jedem
Schnitt. Nicht `--pool` benutzen.

### Vorgefallen: xG-Ausfall und Namenszuordnung, repariert am 09.12.2026

Zwei Fehler im Datenweg, beide ohne Änderung am Hash. Das ist hier richtig und keine
Lücke im Verfahren: Zahl, Prompt, Modell und Faktenzuordnung bleiben, wie sie sind.

**xG.** Vom 02.12. an scheiterte jeder Ergebnislauf. Understat war in Wartung, und der
FotMob-Rückfall rief vor jeder Prüfung die ganze Liga ab, was seit Ende November mit 401
endet. Spieltag 12 kam deshalb nicht ins Repo. Jetzt fragt der Lauf FotMob nur noch, wenn
nach der Nachtragsdatei wirklich etwas fehlt („xG von Hand nachtragen“ oben). Spieltag 12
ist mit abgelesenen Opta-Werten nachgetragen, bevor das Basismodell von Spieltag 13
protokolliert wird.

**Namen.** Siehe Punkt 3b unter „Beobachten“. Ab Spieltag 13 bekommen damit mehr Partien
Spielkontext. Wie ein Kontext in Torerwartung umgerechnet wird, bleibt gleich, und für
jede Partie stehen weiter beide Varianten im Log. Der gepaarte Vergleich bleibt deshalb
gültig, er wird nur breiter. Die neun verlorenen Partien sind nicht nachzuholen: ihr
Anpfiff ist vorbei, und ihre Zeilen tragen zum Vergleich nichts bei.

**Warum Reparatur und kein Tuning:** beide Begründungen kommen ohne ein Ergebnis dieser
Saison aus. Verloren gingen Daten, nicht Treffer.

### Vorgefallen: Spieltag 14 ohne Spieltag 13, repariert am 27.12.2026

Vom 12. bis 26.12. war wieder jeder Ergebnislauf rot, und diesmal trug niemand nach. Spieltag
13 und 14 kamen nicht ins Repo. Dabei stand ihr xG jeweils in der Nacht zum Dienstag darauf bei
football-data, in derselben Datei wie die Schlussquoten, in zwei Spalten, die niemand las. Die
Datei wurde erst nach der xG-Prüfung abgerufen, und die brach vorher ab.

**Der Schaden.** Spieltag 14 ist ohne die Ergebnisse von Spieltag 13 protokolliert,
recherchiert und eingefroren. Je Partie liegt der am stärksten betroffene Ausgang im Mittel
3,9 Prozentpunkte neben dem Wert mit vollständigen Daten, am weitesten bei Leipzig gegen
Dortmund (Heimsieg 49,4 statt 38,5 %). Das bleibt so stehen: das Log hält fest, was
vorhergesagt war, und nachgerechnet wird nichts. Getroffen hat der unvollständige Stand auf
diesen neun Partien zufällig sogar besser (RPS 0,1586 gegen 0,1726). Das ist kein Argument für
ihn, sondern zeigt, wie wenig neun Partien sagen.

**Die Reparatur** steht oben unter „Nach dem Spielwochenende“ und „Fehlt ein Ergebnis?“.
Spieltag 13 und 14 sind damit nachgeholt, bevor Spieltag 15 protokolliert wird. Modell,
Parameter und Hash sind unverändert, und das xG kommt aus derselben Quelle wie beim Eintragen
von Hand.

**Die Lehre.** Ein Lauf, der wochenlang rot ist, weil er wartet, meldet nichts mehr. Warten ist
jetzt grün, und Rot heißt, dass jemand etwas tun muss.

## Am Saisonende

`npm run forward-eval` über die volle Saison. Erwartungshaltung: die Zahl wird das
Konfidenzintervall nicht verlassen. Das ist kein Scheitern, sondern die Fallzahl — 306 Spiele
sind ein Anfang, keine Antwort. Der Wert liegt darin, dass die Zahl **ehrlich** ist und mit
der nächsten Saison zusammengelegt werden kann.

Danach, genau einmal: `npm run kandidat -- --bestaetigung` (MESSLAUF.md, Messplan 2).

- Der Lauf entscheidet, ob der am 19.11.2026 festgeschriebene Kandidat oder die Klammer B1 zur
  Saison 2027/28 produktiv wird.
- Vorher verweigert das Skript, ebenso bei verändertem Kandidaten.
- Seit Spieltag 11 rechnet der Kandidat live (siehe „Umstellung ab Spieltag 11“). Der Lauf
  entscheidet deshalb, ob er 2027/28 bleibt. Fällt er durch, geht die Saison 2027/28 mit der
  Klammer B1 oder der eingefrorenen Pipeline 2026 los.

Erst dann werden die eingefrorenen Parameter wieder angefasst.
