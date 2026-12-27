import type { LeagueModel } from "./teamStrength";

// Basis-Torerwartungen ohne Formeffekt. Getrennt herausgezogen, damit der Backtest sie
// einmal pro Spiel berechnen und danach beliebig viele Formgewichte darauf durchprobieren
// kann, ohne das Modell neu zu fitten.
export function baseLambdas(
  model: LeagueModel,
  homeTeam: string,
  awayTeam: string
): { lambdaHome: number; lambdaAway: number; homeIsEstimated: boolean; awayIsEstimated: boolean } {
  const homeIsEstimated = !model.teams.has(homeTeam);
  const awayIsEstimated = !model.teams.has(awayTeam);
  const home = model.teams.get(homeTeam) ?? model.promotedTeamDefault;
  const away = model.teams.get(awayTeam) ?? model.promotedTeamDefault;

  return {
    lambdaHome: model.avgHomeGoals * Math.exp(home.attack) * Math.exp(away.defense),
    lambdaAway: model.avgAwayGoals * Math.exp(away.attack) * Math.exp(home.defense),
    homeIsEstimated,
    awayIsEstimated,
  };
}
