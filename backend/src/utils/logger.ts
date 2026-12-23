import { SystemLog } from '@techsphere/shared';

const MAX_MEMORY_LOGS = 250;
const memoryLogs: SystemLog[] = [];

export function logEvent(
  level: SystemLog['level'],
  service: SystemLog['service'],
  message: string,
  details?: Record<string, unknown>
): SystemLog {
  const entry: SystemLog = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    level,
    service,
    message,
    details,
    createdAt: new Date().toISOString(),
  };

  memoryLogs.unshift(entry);
  if (memoryLogs.length > MAX_MEMORY_LOGS) {
    memoryLogs.pop();
  }

  const prefix = `[${entry.createdAt}] [${level.toUpperCase()}] [${service}]`;
  if (level === 'error') {
    console.error(prefix, message, details ?? '');
  } else if (level === 'warn') {
    console.warn(prefix, message, details ?? '');
  } else {
    console.log(prefix, message);
  }

  return entry;
}

export function getRecentLogs(limit = 100): SystemLog[] {
  return memoryLogs.slice(0, limit);
}
