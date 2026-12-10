/** Deliberately constrained token shortcuts, not free-form AI inference. */
export function parseTokenCommand(command: string): { input_tokens: number; output_tokens: number } | null {
  const match = /^\s*(\d+)\s*(?:input|in)\s*[,/]?\s*(\d+)\s*(?:output|out)\s*$/i.exec(command);
  if (!match) return null;
  const input_tokens = Number(match[1]), output_tokens = Number(match[2]);
  if (![input_tokens, output_tokens].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000) || input_tokens + output_tokens === 0) return null;
  return { input_tokens, output_tokens };
}
