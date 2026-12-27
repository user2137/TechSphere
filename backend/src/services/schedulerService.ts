import cron from 'node-cron';
import { env } from '../config/env';
import { logEvent } from '../utils/logger';
import { collectorService } from './collectorService';
import { retentionService } from './retentionService';

let ingestionTask: cron.ScheduledTask | null = null;
let retentionTask: cron.ScheduledTask | null = null;

export function startScheduler(): void {
  if (!env.ENABLE_CRON) {
    logEvent('info', 'publisher', 'Scheduled ingestion is disabled (ENABLE_CRON=false).');
    return;
  }

  if (cron.validate(env.INGESTION_CRON)) {
    ingestionTask = cron.schedule(env.INGESTION_CRON, async () => {
      logEvent('info', 'publisher', 'Triggering scheduled news ingestion & publishing cycle.');
      await collectorService.runIngestion(4);
    });
    logEvent('info', 'publisher', `Ingestion scheduler started with cron "${env.INGESTION_CRON}"`);
  } else {
    logEvent('error', 'publisher', `Invalid INGESTION_CRON expression: ${env.INGESTION_CRON}`);
  }

  if (cron.validate(env.RETENTION_CLEANUP_CRON)) {
    retentionTask = cron.schedule(env.RETENTION_CLEANUP_CRON, async () => {
      logEvent('info', 'retention', 'Triggering scheduled article retention cleanup.');
      await retentionService.runCleanup(env.RETENTION_DAYS, false, 100);
    });
    logEvent('info', 'retention', `Retention cleanup scheduler started with cron "${env.RETENTION_CLEANUP_CRON}"`);
  } else {
    logEvent('error', 'retention', `Invalid RETENTION_CLEANUP_CRON expression: ${env.RETENTION_CLEANUP_CRON}`);
  }
}

export function stopScheduler(): void {
  if (ingestionTask) {
    ingestionTask.stop();
    ingestionTask = null;
  }
  if (retentionTask) {
    retentionTask.stop();
    retentionTask = null;
  }
}
