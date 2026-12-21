export function collapseKeyword(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

export function countWords(text: string): string[] {
  return text
    .split(/\s+/)
    .map((word) => word.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ""))
    .filter((word) => word.length > 0);
}

export function countSentences(text: string): number {
  const parts = text.split(/[.!?]+/).map((part) => part.trim()).filter((part) => part.length > 0);
  return parts.length === 0 ? 1 : parts.length;
}

export function countSyllables(word: string): number {
  const letters = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!letters) return 1;
  const runs = letters.match(/[aeiouy]+/g);
  let count = runs ? runs.length : 0;
  if (letters.endsWith("e") && count > 1) count -= 1;
  return Math.max(1, count);
}

export function fleschReadingEase(text: string): number | null {
  const words = countWords(text);
  if (words.length === 0) return null;
  const sentences = countSentences(text);
  const syllables = words.reduce((sum, word) => sum + countSyllables(word), 0);
  const raw = 206.835 - 1.015 * (words.length / sentences) - 84.6 * (syllables / words.length);
  return Math.round(Math.min(100, Math.max(0, raw)));
}
