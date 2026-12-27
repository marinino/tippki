// Wert eines Arguments der Form --name=wert, sonst undefined.
export function flag(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
}

// Steht der Schalter --name (ohne Wert) in der Kommandozeile?
export function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}
