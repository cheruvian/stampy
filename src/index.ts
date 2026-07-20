export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogRecord {
  level: LogLevel;
  callsite?: LogCallsite;
  arguments: readonly unknown[];
}

export interface FullLogCallsite {
  id: number;
  file: string;
  line: number;
  column: number;
}

export type LogCallsite = number | FullLogCallsite;

export type LogSink = (record: LogRecord) => void;

const consoleSink: LogSink = ({ level, callsite, arguments: args }) => {
  const prefix = callsite === undefined ? [] : [formatCallsite(callsite)];
  console[level](...prefix, ...args);
};

export function formatCallsite(callsite: LogCallsite): string {
  return typeof callsite === "number"
    ? `[#${callsite.toString(36)}]`
    : `[${callsite.file}:${callsite.line}:${callsite.column}]`;
}

export class Logger {
  readonly #sink: LogSink;

  constructor(sink: LogSink = consoleSink) {
    this.#sink = sink;
  }

  debug(...args: unknown[]): void { this.#write("debug", undefined, args); }
  info(...args: unknown[]): void { this.#write("info", undefined, args); }
  warn(...args: unknown[]): void { this.#write("warn", undefined, args); }
  error(...args: unknown[]): void { this.#write("error", undefined, args); }

  /** Used by the compiler transform. Application code should call the level methods. */
  __emit(level: LogLevel, callsite: LogCallsite, ...args: unknown[]): void {
    this.#write(level, callsite, args);
  }

  #write(level: LogLevel, callsite: LogCallsite | undefined, args: readonly unknown[]): void {
    this.#sink({
      level,
      arguments: args,
      ...(callsite === undefined ? {} : { callsite }),
    });
  }
}

export const log = new Logger();
