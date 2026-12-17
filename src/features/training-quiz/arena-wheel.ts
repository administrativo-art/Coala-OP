export const WHEEL_DURATION_MS = 3000;

/** One trajectory drives the wheel, the pointer and the mechanical clicks. */
export function wheelSpin(labels: string[], winner: string) {
  const available = [...new Set([...labels, winner])];
  const copies = Math.ceil(6 / available.length);
  const sectors = Array.from({ length: copies }, () => available).flat();
  const selected = sectors.indexOf(winner);
  const slice = 360 / sectors.length;
  const start = -slice / 2;
  const end = 5 * 360 - (selected + 0.5) * slice;
  const distance = end - start;
  const ticks: number[] = [];
  for (let crossing = slice / 2; crossing < distance; crossing += slice) {
    ticks.push(WHEEL_DURATION_MS / 1000 * (1 - Math.sqrt(1 - crossing / distance)));
  }
  return { sectors, selected, slice, start, end, ticks };
}
