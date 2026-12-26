import { mulberry32, hashString } from "./prng";
import type { LogLevel, LogLine } from "./types";

/**
 * Expands a repeating log pattern into individual lines with seeded jitter.
 * `messages` are cycled so repeated lines are not byte identical.
 */
export function repeatLogs(opts: {
  service: string;
  level: LogLevel;
  from: number;
  to: number;
  every: number;
  messages: string[];
  afterFix?: boolean;
}): LogLine[] {
  const rand = mulberry32(hashString(`${opts.service}:${opts.messages[0]}:${opts.from}`));
  const lines: LogLine[] = [];
  let i = 0;
  for (let t = opts.from; t <= opts.to; t += opts.every) {
    const jitter = (rand() - 0.5) * opts.every * 0.6;
    lines.push({
      t: Math.round((t + jitter) * 100) / 100,
      service: opts.service,
      level: opts.level,
      message: opts.messages[i % opts.messages.length],
      afterFix: opts.afterFix,
    });
    i++;
  }
  return lines;
}

export function log(t: number, service: string, level: LogLevel, message: string, afterFix = false): LogLine {
  return { t, service, level, message, afterFix: afterFix || undefined };
}
