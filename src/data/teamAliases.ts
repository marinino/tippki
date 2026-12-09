// Vereinsnamen, wie sie ausserhalb unserer Dateien geschrieben werden, auf unsere Namen
// zurueckfuehren (football-data.co.uk, wie in fixtures.json und der Ergebnis-CSV).
//
// Anlass: matchToFixtures (src/llm/anthropicClient.ts) verglich die Antworten des Modells
// nur normalisiert-exakt mit unseren Namen. Der Prompt verlangt unsere Namen, aber das Modell
// schreibt oft die offiziellen: "Eintracht Frankfurt" statt "Ein Frankfurt", "SV Werder
// Bremen", "FC Schalke 04", "SC Paderborn". An den Spieltagen 4, 10 und 12 fielen so neun
// recherchierte und bezahlte Partien als "keine zuordenbare Antwort" aus, und der Alarm blieb
// gruen, weil er nur eine Partie mit Kontext je Spieltag verlangt.
//
// Die Namen kommen aus den Zuordnungen, die es ohnehin gibt (OpenLigaDB, Understat, FotMob),
// plus einer kurzen Liste gaengiger Schreibweisen. Was sich darueber nicht eindeutig
// aufloesen laesst, bleibt ungeloest: lieber eine Partie ohne Kontext als die Ausfaelle der
// falschen Mannschaft.

import { FOTMOB_TO_UNDERSTAT } from "./fotmobXg";
import { OPENLIGADB_TO_OUR_NAME } from "./openligaTeamNames";
import { OUR_NAME_TO_UNDERSTAT } from "./understatTeamNames";

// Schreibweisen, die in keiner der Zuordnungen stehen. Nur solche, die unter allen
// Bundesligisten eindeutig sind: "Borussia" allein waere Dortmund oder Gladbach und gehoert
// deshalb nicht hierher.
const EXTRA_ALIASES: Record<string, readonly string[]> = {
  "Bayern Munich": ["FC Bayern", "Bayern", "Bayern München", "FC Bayern Munich"],
  Dortmund: ["BVB", "BVB 09", "Borussia Dortmund 09"],
  "M'gladbach": ["Gladbach", "Mönchengladbach", "Bor. Mönchengladbach", "Borussia M'gladbach"],
  Leverkusen: ["Bayer Leverkusen", "Bayer 04"],
  "Ein Frankfurt": ["Frankfurt", "SG Eintracht Frankfurt"],
  "FC Koln": ["Köln", "1. FC Köln"],
  "Werder Bremen": ["Werder"],
  "RB Leipzig": ["Leipzig", "RasenBallsport Leipzig"],
  Hamburg: ["HSV"],
  "St Pauli": ["FC St. Pauli", "St. Pauli"],
  Heidenheim: ["1. FC Heidenheim 1846", "FC Heidenheim"],
  Hoffenheim: ["TSG 1899 Hoffenheim", "1899 Hoffenheim"],
  Mainz: ["Mainz 05", "FSV Mainz 05"],
  Paderborn: ["SC Paderborn"],
  Elversberg: ["SV Elversberg"],
  Stuttgart: ["VfB"],
  "Schalke 04": ["Schalke"],
  Wolfsburg: ["VfL Wolfsburg"],
  Bochum: ["VfL Bochum", "VfL Bochum 1848"],
  Hertha: ["Hertha BSC"],
  "Fortuna Dusseldorf": ["Fortuna Düsseldorf"],
  Darmstadt: ["SV Darmstadt 98"],
  Ingolstadt: ["FC Ingolstadt 04"],
  Nurnberg: ["1. FC Nürnberg"],
  "Greuther Furth": ["SpVgg Greuther Fürth"],
  Bielefeld: ["Arminia Bielefeld", "DSC Arminia Bielefeld"],
  "Holstein Kiel": ["KSV Holstein"],
};

// Kuerzere Namen nehmen am Teilstring-Vergleich nicht teil ("bvb", "hsv", "koln"): als
// ganzer Name sind sie eindeutig, als Bruchstueck eines laengeren nicht verlaesslich.
const MIN_CONTAINMENT_LENGTH = 5;

// Zwei Schreibweisen je Name, damit "Mönchengladbach", "Moenchengladbach" und
// "Monchengladbach" alle denselben Schluessel treffen. Danach nur noch Kleinbuchstaben und
// Ziffern: "M'gladbach" und "Mgladbach" sind derselbe Name.
function normalizedVariants(name: string): string[] {
  const lower = name.toLowerCase();
  const digraph = lower
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss");
  const plain = lower
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss");
  const variants = [digraph, plain].map((s) => s.replace(/[^a-z0-9]/g, ""));
  return [...new Set(variants)].filter((s) => s.length > 0);
}

interface AliasIndex {
  // Normalisierter Name -> unsere Namen. Mehr als einer heisst: mehrdeutig, kein Treffer.
  exact: Map<string, Set<string>>;
  // Alle normalisierten Namen je Team, fuer den Teilstring-Vergleich.
  byTeam: Map<string, string[]>;
}

function buildIndex(): AliasIndex {
  const understatToOur = new Map<string, string>();
  for (const [our, understat] of Object.entries(OUR_NAME_TO_UNDERSTAT)) understatToOur.set(understat, our);

  const pairs: [alias: string, our: string][] = [];
  const ourNames = new Set([...Object.keys(OUR_NAME_TO_UNDERSTAT), ...Object.values(OPENLIGADB_TO_OUR_NAME)]);
  for (const our of ourNames) pairs.push([our, our]);
  for (const [openliga, our] of Object.entries(OPENLIGADB_TO_OUR_NAME)) pairs.push([openliga, our]);
  for (const [understat, our] of understatToOur) pairs.push([understat, our]);
  for (const [fotmob, understat] of Object.entries(FOTMOB_TO_UNDERSTAT)) {
    const our = understatToOur.get(understat);
    if (our) pairs.push([fotmob, our]);
  }
  for (const [our, aliases] of Object.entries(EXTRA_ALIASES)) {
    for (const alias of aliases) pairs.push([alias, our]);
  }

  const exact = new Map<string, Set<string>>();
  const byTeam = new Map<string, string[]>();
  for (const [alias, our] of pairs) {
    for (const key of normalizedVariants(alias)) {
      if (!exact.has(key)) exact.set(key, new Set());
      exact.get(key)!.add(our);
      const list = byTeam.get(our) ?? [];
      if (!list.includes(key)) list.push(key);
      byTeam.set(our, list);
    }
  }
  return { exact, byTeam };
}

let index: AliasIndex | null = null;

// Unser Name fuer `name`, oder null, wenn er sich nicht eindeutig zuordnen laesst.
//
// Zuerst exakt ueber alle bekannten Schreibweisen. Erst wenn das nichts findet, ueber
// Teilstrings ("SC Paderborn 07 e.V." enthaelt "paderborn"), und auch dann nur, wenn genau
// eine Mannschaft passt: "Bayer" steckt in Bayer Leverkusen UND in Bayern Munich und bleibt
// deshalb ungeloest.
export function resolveTeamName(name: string): string | null {
  if (!index) index = buildIndex();
  const variants = normalizedVariants(name);

  for (const v of variants) {
    const hits = index.exact.get(v);
    if (hits && hits.size === 1) return [...hits][0];
  }

  const candidates = new Set<string>();
  for (const [team, keys] of index.byTeam) {
    const fits = keys.some((key) =>
      variants.some(
        (v) =>
          (key.length >= MIN_CONTAINMENT_LENGTH && v.includes(key)) ||
          (v.length >= MIN_CONTAINMENT_LENGTH && key.includes(v))
      )
    );
    if (fits) candidates.add(team);
  }
  return candidates.size === 1 ? [...candidates][0] : null;
}

// Meint `name` unsere Mannschaft `ourName`? Gleiche Schreibweise (bis auf Gross- und
// Kleinschreibung, Satzzeichen und Umlaute) zaehlt immer, wie vor dem 09.12.2026. So bleibt
// auch ein Aufsteiger zuordenbar, der noch in keiner Zuordnung steht. Sonst entscheidet
// resolveTeamName.
export function isSameTeam(name: string, ourName: string): boolean {
  const ours = new Set(normalizedVariants(ourName));
  if (normalizedVariants(name).some((v) => ours.has(v))) return true;
  return resolveTeamName(name) === ourName;
}

// Nennt `name` erkennbar eine ANDERE Mannschaft als `ourName`? Ein Name, der sich nicht
// aufloesen laesst, widerspricht nicht -- er ist nur unbekannt.
export function namesOtherTeam(name: string, ourName: string): boolean {
  return resolveTeamName(name) !== null && !isSameTeam(name, ourName);
}
