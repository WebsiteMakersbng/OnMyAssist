import { pool } from '../src/db.js';
import { runRetentionSweep } from '../src/retention.js';

try {
  const counts = await runRetentionSweep();
  console.log('Retention sweep completed:', JSON.stringify(counts));
} catch (error) {
  console.error(`Retention sweep failed: ${error.code || error.name || 'Error'}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
