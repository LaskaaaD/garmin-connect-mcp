/**
 * Secret redaction. Every string that can leave the process (logs on stderr, tool errors,
 * doctor output) passes through a Redactor. Redaction cannot be disabled, also not in debug mode.
 */

const REDACTED = '[REDACTED]';
const MIN_EXACT_SECRET_LENGTH = 8;

const PATTERNS: readonly [RegExp, string][] = [
  // Authorization header values in any serialized form.
  [/(authorization["']?\s*[:=]\s*["']?)[^"',\s}]+(\s+[^"',\s}]+)?/gi, `$1${REDACTED}`],
  // Scheme + credential pairs.
  // Authentication schemes are case-insensitive (RFC 9110).
  [/\b(ApiKey|Bearer)\s+[A-Za-z0-9._~+/=%-]+/gi, `$1 ${REDACTED}`],
  // JSON Web Tokens (three base64url segments, the first one starting with a JSON brace).
  [/\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g, REDACTED],
];

/**
 * Keys whose values are always masked. Matched after lower-casing and removing "-" and "_",
 * so accessToken, refresh_token, x-api-key, client_secret and Set-Cookie are all covered.
 */
const SENSITIVE_KEY = /(authorization|apikey|token|password|passwd|secret|cookie)$/;

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key.toLowerCase().replace(/[-_]/g, ''));
}

export class Redactor {
  readonly #secrets = new Set<string>();

  /** Registers an exact secret value (API key, access token) that must never be printed. */
  addSecret(value: string | null | undefined): void {
    if (typeof value === 'string' && value.length >= MIN_EXACT_SECRET_LENGTH) {
      // Also the URL-encoded form, in case the value ends up in a URL or a form body.
      for (const form of secretForms(value)) this.#secrets.add(form);
    }
  }

  removeSecret(value: string): void {
    for (const form of secretForms(value)) this.#secrets.delete(form);
  }

  redactString(input: string): string {
    let output = input;
    for (const secret of this.#secrets) {
      if (output.includes(secret)) {
        output = output.split(secret).join(REDACTED);
      }
    }
    for (const [pattern, replacement] of PATTERNS) {
      output = output.replace(pattern, replacement);
    }
    return output;
  }

  /** Deep-redacts a JSON-like value: sensitive keys are masked and all strings are scrubbed. */
  redactValue(value: unknown, depth = 0): unknown {
    if (depth > 20) return REDACTED;
    if (typeof value === 'string') return this.redactString(value);
    if (Array.isArray(value)) return value.map((item) => this.redactValue(item, depth + 1));
    if (value !== null && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        out[key] = isSensitiveKey(key) ? REDACTED : this.redactValue(item, depth + 1);
      }
      return out;
    }
    return value;
  }
}

function secretForms(value: string): string[] {
  const encoded = encodeURIComponent(value);
  return encoded === value ? [value] : [value, encoded];
}

/** Process-wide redactor shared by the logger and the error sanitizer. */
export const redactor = new Redactor();
