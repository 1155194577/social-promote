export function needsRefresh(expiresAt: number, scheduledAt: number, currentTime: number) {
  const leadTime = scheduledAt > currentTime ? 100 : 40;
  return expiresAt <= Math.max(scheduledAt, currentTime) + leadTime;
}
