import cron from 'node-cron';
import { env } from '../config/env';
import { logEvent } from '../utils/logger';
import { collectorService } from './collectorService';

let scheduledTask: cron.ScheduledTask | null = null;

export function startScheduler(): void {
  if (!env.ENABLE_CRON) {
    logEvent('info', 'publisher', 'Scheduled ingestion is disabled (ENABLE_CRON=false).');
    return;
  }

  if (!cron.validate(env.INGESTION_CRON)) {
    logEvent('error', 'publisher', `Invalid INGESTION_CRON expression: ${env.INGESTION_CRON}`);
    return;
  }

  scheduledTask = cron.schedule(env.INGESTION_CRON, async () => {
    logEvent('info', 'publisher', 'Triggering scheduled news ingestion & publishing cycle.');
    await collectorService.runIngestion(4);
  });

  logEvent('info', 'publisher', `Scheduler started with cron "${env.INGESTION_CRON}"`);
}

export function stopScheduler(): void {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }
}
