/**
 * Structured logger. Writes JSON lines to stderr only: on the stdio transport stdout is
 * reserved for MCP protocol frames. Every line is passed through the redactor.
 *
 * Callers must never log response bodies, headers or health values; log identifiers,
 * HTTP status codes, durations and counters only.
 */
import { redactor as defaultRedactor, type Redactor } from '../security/redact.js';

export type LogLevel = 'error' | 'warn' | 'info' | 'debug';

const LEVEL_ORDER: Record<LogLevel, number> = { error: 0, warn: 1, info: 2, debug: 3 };

export type LogFields = Record<string, string | number | boolean | null | undefined>;

export interface Logger {
  error(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  debug(message: string, fields?: LogFields): void;
}

export interface LogSink {
  write(line: string): unknown;
}

export interface LoggerOptions {
  level: LogLevel;
  sink?: LogSink;
  redactor?: Redactor;
  now?: () => Date;
}

export function createLogger(options: LoggerOptions): Logger {
  const sink: LogSink = options.sink ?? process.stderr;
  const redact = options.redactor ?? defaultRedactor;
  const now = options.now ?? (() => new Date());
  const threshold = LEVEL_ORDER[options.level];

  const emit = (level: LogLevel, message: string, fields?: LogFields): void => {
    if (LEVEL_ORDER[level] > threshold) return;
    const record: Record<string, unknown> = { ts: now().toISOString(), level, msg: message };
    if (fields) {
      for (const [key, value] of Object.entries(fields)) {
        if (value !== undefined) record[key] = value;
      }
    }
    let line: string;
    try {
      line = JSON.stringify(record);
    } catch {
      line = JSON.stringify({ ts: record.ts, level, msg: 'unserializable log record' });
    }
    sink.write(`${redact.redactString(line)}\n`);
  };

  return {
    error: (m, f) => {
      emit('error', m, f);
    },
    warn: (m, f) => {
      emit('warn', m, f);
    },
    info: (m, f) => {
      emit('info', m, f);
    },
    debug: (m, f) => {
      emit('debug', m, f);
    },
  };
}

/** A logger that discards everything. Useful in tests. */
export const silentLogger: Logger = {
  error: () => undefined,
  warn: () => undefined,
  info: () => undefined,
  debug: () => undefined,
};
