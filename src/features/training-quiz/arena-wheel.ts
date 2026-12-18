export const WHEEL_DURATION_MS = 3000;
export const WHEEL_REVEAL_MS = 2000;
export const WHEEL_EXIT_MS = 160;
export const WHEEL_SPEED = 1.2; // degrees per millisecond while awaiting the server

/** Land on the authoritative sector within the time left in the three-second spin. */
export function wheelLanding(angle: number, selected: number, slice: number, elapsed: number) {
  const duration = Math.max(280, WHEEL_DURATION_MS - elapsed);
  const target = -(selected + 0.5) * slice;
  const distance = WHEEL_SPEED * duration / 2;
  const end = target + 360 * Math.ceil((angle + distance - target) / 360);
  return { end, duration };
}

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
