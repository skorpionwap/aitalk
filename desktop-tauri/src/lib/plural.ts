/** Plural românesc cu număr: «1 agent activ», «2 agenți activi», «20 de agenți activi». */
export function plural(n: number, singular: string, pluralForma: string): string {
  if (n === 1) return `1 ${singular}`;
  const r = n % 100;
  const de = n !== 0 && (r === 0 || r >= 20) ? "de " : "";
  return `${n} ${de}${pluralForma}`;
}
