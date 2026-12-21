/** Câte linii s-au adăugat și șters între două texte (cea mai lungă subsecvență comună).
 *  Peste pragul de celule, mijlocul diferit se numără integral ca înlocuit. */
export function countChangedLines(oldText: string, newText: string): { added: number; removed: number } {
  const lines = (t: string) => (t === "" ? [] : t.replace(/\n$/, "").split("\n"));
  let a = lines(oldText), b = lines(newText);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  a = a.slice(start, a.length - end);
  b = b.slice(start, b.length - end);
  if (!a.length || !b.length || a.length * b.length > 4_000_000) return { added: b.length, removed: a.length };
  let prev = new Int32Array(b.length + 1), cur = new Int32Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    [prev, cur] = [cur, prev];
  }
  const common = prev[b.length];
  return { added: b.length - common, removed: a.length - common };
}
