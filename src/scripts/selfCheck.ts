// Ersatz fuer das fehlende Testframework: node:assert/strict plus ein tsx-Skript.
// Deckt die Stellen ab, an denen ein Fehler still bleibt und trotzdem alle Zahlen
// verschiebt -- allen voran den Fall, dass eine Buchmacherquote in das Modell
// zurueckkriecht, das sie schlagen soll.
//
//   npm run check
//
// Die Abschnitte liegen nach Thema getrennt unter src/checks/. Der erste Fehler bricht ab.

import "../checks/modell";
import "../checks/festschreibung";
import "../checks/auswertung";
import "../checks/spielkontext";
import "../checks/daten";
import "../checks/betrieb";
import "../checks/app";
import { report } from "../checks/harness";

report();
