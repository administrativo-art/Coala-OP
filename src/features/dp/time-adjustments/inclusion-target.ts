export function inclusionTargetId(adjustmentId: string, count: number, index: number) {
  return adjustmentId + (count === 1 ? '' : '_' + (index + 1)) + '_inclusion';
}

export function isInclusionTarget(id: string) {
  return id.endsWith('_inclusion');
}
