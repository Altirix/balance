import { LOG_LEVELS, type LogLevel } from '@balance/api/store';

/**
 * Log function of the worker. Messages are fixed texts with codes and counts only: no titles,
 * names, amounts, or IDs (06 Privacy). Errors are logged with `safeErrorLabel`.
 */
export type Log = (at: LogLevel, message: string) => void;

/** JSON line logger with a minimum level, like the API's. */
export function makeLog(level: LogLevel, write: (line: string) => void = console.log): Log {
  const min = LOG_LEVELS.indexOf(level);
  return (at, message) => {
    if (level !== 'silent' && LOG_LEVELS.indexOf(at) >= min) {
      write(JSON.stringify({ level: at, msg: message }));
    }
  };
}

/** A logger that drops everything. */
export const silentLog: Log = () => undefined;
