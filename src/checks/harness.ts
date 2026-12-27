// Ersatz fuer das fehlende Testframework: zaehlt Abschnitte und Checks fuer selfCheck.ts.

import assert from "node:assert/strict";

let sectionCount = 0;
let checkCount = 0;

export function section(name: string, body: () => void): void {
  sectionCount++;
  const before = checkCount;
  body();
  console.log(`  ✓ ${name.padEnd(38)} ${checkCount - before} Checks`);
}

export function check(fn: () => void): void {
  checkCount++;
  fn();
}

// Fuer Schleifen, die viele Vergleiche ohne eigenes check() machen.
export function countChecks(n: number): void {
  checkCount += n;
}

export function closeTo(actual: number, expected: number, tolerance: number, message: string): void {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message}: ${actual} weicht um mehr als ${tolerance} von ${expected} ab`
  );
}

export function report(): void {
  console.log(`\n${checkCount} Checks in ${sectionCount} Abschnitten bestanden.\n`);
}
