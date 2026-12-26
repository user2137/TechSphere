import 'dotenv/config';
import { enrichMissingArticleImages } from '../services/imageEnrichmentService';

function parseNumericArg(prefix: string, fallback: number): number {
  const arg = process.argv.find((a) => a.startsWith(prefix));
  if (!arg) return fallback;
  const val = Number(arg.slice(prefix.length));
  return Number.isFinite(val) && val > 0 ? Math.floor(val) : fallback;
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const maxScan = parseNumericArg('--max-scan=', 100);
  const maxAttempts = parseNumericArg('--limit=', 40);
  const batchSize = parseNumericArg('--batch-size=', 4);
  const delayMs = parseNumericArg('--delay-ms=', 300);

  console.log(
    `[enrich-images] Mode: ${apply ? 'APPLY (will write & replicate enriched articles)' : 'DRY-RUN (no writes)'}`
  );
  console.log(
    `[enrich-images] maxScan=${maxScan} maxAttempts=${maxAttempts} batchSize=${batchSize} delayMs=${delayMs}`
  );

  const report = await enrichMissingArticleImages({
    dryRun: !apply,
    maxScan,
    maxAttempts,
    batchSize,
    delayMs,
  });

  console.log('\n[enrich-images] Summary:');
  console.log(`  Scanned:            ${report.scanned}`);
  console.log(`  Skipped (valid):    ${report.skippedValid}`);
  console.log(`  Skipped (bad URL):  ${report.skippedInvalidUrl}`);
  console.log(`  Attempted:          ${report.attempted}`);
  console.log(`  Would enrich:       ${report.wouldEnrich}`);
  console.log(`  Enriched & saved:   ${report.enriched}`);
  console.log(`  Failed / no image:  ${report.failed}`);

  for (const item of report.details) {
    console.log(
      `  [${item.status}] ${item.sourceName} | ${item.title.slice(0, 60)}${
        item.imageUrl ? ` -> ${item.imageUrl}` : item.reason ? ` (${item.reason})` : ''
      }`
    );
  }
}

main().catch((err) => {
  console.error('[enrich-images] Fatal error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
