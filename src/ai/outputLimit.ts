// The output limit a server names when it refuses max_tokens. Cloud APIs cap the answer far below the budgets VibeBasic
// sends (DeepSeek 8K, many OpenAI models 16K), and answer a larger max_tokens with HTTP 400 instead of lowering it.

/**
 * The largest max_tokens the server says it takes, from its 400/422 about max_tokens; undefined for any other error or
 * when the message names no limit. Shapes seen:
 * - DeepSeek: "Invalid max_tokens value, the valid range of max_tokens is [1, 8192]"
 * - OpenAI: "max_tokens is too large: 65536. This model supports at most 16384 completion tokens, whereas you provided 65536."
 * - Groq and others: "`max_tokens` must be less than or equal to `32768`", "max_tokens must be <= 8192"
 * - Anthropic style: "max_tokens: 65536 > 8192, which is the maximum allowed number of output tokens"
 * - vLLM: "... is too large: 65536. This model's maximum context length is 32768 tokens and your request has 1200 input
 *   tokens (65536 > 32768 - 1200)."
 */
function parseOutputLimit(message: string): { tokens: number; requestOnly: boolean } | undefined {
  if (!/\b(400|422)\b/.test(message) || !/max_tokens|max_completion_tokens|max_new_tokens|output tokens|completion tokens/i.test(message)) return undefined;
  const num = (s: string) => Number(s.replace(/[,_]/g, ''));
  const n = '(\\d[\\d,_]*)';
  const context = new RegExp(`\\(\\s*${n}\\s*>\\s*${n}\\s*-\\s*${n}\\s*\\)`).exec(message);
  if (context) {
    const tokens = valid(num(context[2]) - num(context[3]));
    return tokens === undefined ? undefined : { tokens, requestOnly: true };
  }
  const patterns = [
    new RegExp(`range of \\S+ is \\[\\s*\\d+\\s*,\\s*${n}\\s*\\]`, 'i'),
    new RegExp(`at most \`?${n}`, 'i'),
    new RegExp(`less than or equal to \`?${n}`, 'i'),
    new RegExp(`<=\\s*\`?${n}`),
    new RegExp(`${n}\\s*>\\s*${n},? which is the maximum`, 'i'),
    new RegExp(`maximum (?:allowed |value |of |is |allowed value is |output tokens? (?:is |of )?)*:?\\s*\`?${n}`, 'i'),
  ];
  for (const p of patterns) {
    const m = p.exec(message);
    if (m) {
      const tokens = valid(num(m[m.length - 1]));
      return tokens === undefined ? undefined : { tokens, requestOnly: false };
    }
  }
  return undefined;
}

const valid = (x: number): number | undefined => Number.isFinite(x) && x >= 1 ? Math.floor(x) : undefined;

export const serverOutputLimit = (message: string): number | undefined => parseOutputLimit(message)?.tokens;

/** "baseUrl|model" → the model-wide output limit its server named in this session. */
const limits = new Map<string, number>();

/** The limit learnt for this server and model, if any. */
export const learnedOutputLimit = (server: string): number | undefined => limits.get(server);

/**
 * Returns the lower limit to retry with and remembers it for the session when it applies to the whole model.
 * Returns undefined when the error names no limit or the named limit would not lower the previous budget.
 */
export function retryOutputLimit(server: string, sent: number, message: string): number | undefined {
  const limit = parseOutputLimit(message);
  if (!limit || limit.tokens >= sent) return undefined;
  if (!limit.requestOnly) limits.set(server, Math.min(limit.tokens, limits.get(server) ?? limit.tokens));
  return limit.tokens;
}

/** Forgets every learnt limit (tests). */
export const resetOutputLimits = (): void => limits.clear();
