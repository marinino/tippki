// Der Spielplan der laufenden Saison (data/fixtures.json, geschrieben von fetch-fixtures).

import { readFileSync } from "fs";
import { join } from "path";

export interface Fixture {
  homeTeam: string;
  awayTeam: string;
  // Deutsche Ortszeit ohne Zone. Nie mit new Date() lesen, sondern mit parseKickoff (kickoff.ts).
  date: string;
  matchday: number;
}

export function loadFixtures(): Fixture[] {
  return JSON.parse(readFileSync(join(process.cwd(), "data", "fixtures.json"), "utf-8"));
}
