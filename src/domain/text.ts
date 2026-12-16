/**
 * Text that comes from Garmin (activity names, notes) is user- or third-party-authored and
 * may contain prompt injection. It is shortened, stripped of control and bidirectional
 * formatting characters, and every path that carries such text is listed in the response's
 * `untrustedTextFields`, so agents can treat it as data.
 */

// Removed: control characters (Cc), every format character (Cf: zero-width, bidi controls,
// soft hyphen, Unicode tag characters U+E0000–U+E007F, interlinear annotation), private-use
// and unassigned code points, line/paragraph separators, variation selectors, the
// combining grapheme joiner and invisible Hangul fillers. These can hide instructions from a
// human reader while a model still reads them.
const UNSAFE =
  // eslint-disable-next-line no-misleading-character-class -- each listed code point is removed on its own
  /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u034f\u115f\u1160\u180b-\u180f\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/gu;

export const NAME_MAX_CHARS = 100;
export const NOTE_MAX_CHARS = 500;

export function sanitizeText(value: string | null | undefined, maxChars = NAME_MAX_CHARS): string | null {
  if (value === null || value === undefined) return null;
  const cleaned = value.normalize('NFC').replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned.length === 0) return null;
  const chars = Array.from(cleaned);
  return chars.length <= maxChars ? cleaned : `${chars.slice(0, maxChars - 1).join('')}…`;
}

/**
 * Collects untrusted text values while a response is being built. The JSON paths listed in
 * `untrustedTextFields` are found afterwards by locating these values in the final response,
 * so they stay correct when a tool reshapes normalized data (for example a composite report
 * that keeps only the last activity).
 */
export class UntrustedText {
  readonly #paths = new Set<string>();
  readonly #values = new Set<string>();

  /** Sanitizes `value` and, when it is non-empty, records it as untrusted. */
  take(path: string, value: string | null | undefined, maxChars = NAME_MAX_CHARS): string | null {
    const text = sanitizeText(value, maxChars);
    if (text !== null) {
      this.#paths.add(path);
      this.#values.add(text);
    }
    return text;
  }

  /** The sanitized untrusted strings seen so far. */
  values(): ReadonlySet<string> {
    return this.#values;
  }

  /** Paths as recorded during normalization, array indices collapsed. */
  paths(): string[] {
    return collapse(this.#paths);
  }
}

function collapse(paths: Iterable<string>): string[] {
  return [...new Set([...paths].map((p) => p.replace(/\[\d+\]/g, '[]')))].sort();
}

/**
 * JSON paths (array indices collapsed) at which any of `values` occurs as a string in `root`.
 * `root` maps top-level names (data, sections, ...) to values.
 */
export function pathsOfValues(root: Record<string, unknown>, values: ReadonlySet<string>): string[] {
  const found = new Set<string>();
  if (values.size === 0) return [];
  const walk = (value: unknown, path: string): void => {
    if (typeof value === 'string') {
      if (values.has(value)) found.add(path);
    } else if (Array.isArray(value)) {
      value.forEach((item, i) => {
        walk(item, `${path}[${String(i)}]`);
      });
    } else if (value !== null && typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) walk(v, `${path}.${k}`);
    }
  };
  for (const [key, value] of Object.entries(root)) walk(value, key);
  return collapse(found);
}
