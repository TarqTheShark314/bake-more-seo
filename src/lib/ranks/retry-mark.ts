/** Written on the failed check and on the $0 spend note. Not a purchase. */
export const RANK_402_RETRY_MARK = "Superseded by a one-time operator retry.";

export function isOperatorRetryNote(error: string | null | undefined): boolean {
  return Boolean(error && error.includes(RANK_402_RETRY_MARK));
}

export function isRankInsufficientFunds(error: string | null | undefined): boolean {
  if (!error) return false;
  return /\bHTTP 402\b/i.test(error) || /insufficient funds/i.test(error);
}
