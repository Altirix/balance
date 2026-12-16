import { LOG_LEVELS, type LogLevel } from './config';

/**
 * Log function of the API and the worker. Messages are fixed texts with codes and counts only: no titles,
 * names, amounts, or IDs (06 Privacy). Errors are logged with `safeErrorLabel`.
 */
export type Log = (at: LogLevel, message: string) => void;

export function makeLog(level: LogLevel, write: (line: string) => void = console.log): Log {
  const min = LOG_LEVELS.indexOf(level);
  return (at, message) => {
    if (level !== 'silent' && LOG_LEVELS.indexOf(at) >= min) {
      write(JSON.stringify({ level: at, msg: message }));
    }
  };
}

export const silentLog: Log = () => undefined;
