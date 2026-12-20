function normalTail(z: number) {
  const t = 1 / (1 + 0.2316419 * z);
  return Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI) *
    t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
}

export function compareConversions(a: number, nA: number, b: number, nB: number) {
  const rateA = nA ? a / nA : null;
  const rateB = nB ? b / nB : null;
  const lift = rateA && rateB !== null ? (rateB / rateA - 1) * 100 : null;
  if (rateA === null || rateB === null || Math.min(a, b, nA - a, nB - b) < 5) {
    return { rateA, rateB, lift, confidence: null, winner: null };
  }
  const pooled = (a + b) / (nA + nB);
  const z = Math.abs(rateB - rateA) / Math.sqrt(pooled * (1 - pooled) * (1 / nA + 1 / nB));
  const confidence = Math.max(0, 1 - 2 * normalTail(z)) * 100;
  return { rateA, rateB, lift, confidence, winner: confidence >= 95 ? (rateB > rateA ? "B" : "A") : null };
}
