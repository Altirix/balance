import { LOG_LEVELS, type LogLevel } from './config';

/** Fixed texts with codes and counts only (06 Privacy); errors via `safeErrorLabel`. */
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
