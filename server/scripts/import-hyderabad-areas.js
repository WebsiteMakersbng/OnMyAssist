import { readFile } from 'node:fs/promises';
import { pool } from '../src/db.js';
import { inTransaction } from '../src/requests.js';
import { isValidPostalCode } from '../../shared/pickup-area.mjs';

const catalogPath = new URL('../../shared/hyderabad-postal-areas.json', import.meta.url);
const apply = process.argv.includes('--apply');

try {
  const { codes } = JSON.parse(await readFile(catalogPath, 'utf8'));
  const entries = Object.entries(codes).sort(([left], [right]) => left.localeCompare(right));
  if (entries.some(([code, { area }]) => !isValidPostalCode(code) || !area?.trim() || area.length > 80)) {
    throw new Error('The Hyderabad postal catalog has an invalid PIN code or area name.');
  }

  const summary = await inTransaction(async (db) => {
    const missing = [];
    const existingCodes = [];
    const changedAreas = new Set();
    for (const [code, { area }] of entries) {
      const [[mapping]] = await db.execute(
        `SELECT area_id FROM area_postal_codes WHERE postal_code = ?${apply ? ' FOR UPDATE' : ''}`, [code]
      );
      if (mapping) existingCodes.push(code);
      else missing.push([code, area]);
    }
    let createdAreas = 0;
    for (const [code, name] of apply ? missing : []) {
      const [[area]] = await db.execute('SELECT id FROM areas WHERE name = ? FOR UPDATE', [name]);
      let areaId = area?.id;
      if (!areaId) {
        const [result] = await db.execute('INSERT INTO areas (name) VALUES (?)', [name]);
        areaId = result.insertId;
        createdAreas += 1;
      }
      await db.execute('INSERT INTO area_postal_codes (postal_code, area_id) VALUES (?, ?)', [code, areaId]);
      changedAreas.add(areaId);
    }
    for (const id of changedAreas) {
      await db.execute('UPDATE areas SET postal_coverage_revision = postal_coverage_revision + 1 WHERE id = ?', [id]);
    }
    return { catalogCodes: entries.length, existingCodes: existingCodes.length, missingCodes: missing.length, createdAreas };
  }, { repeatableRead: apply, deadlockRetries: apply ? 1 : 0 });

  console.log(apply ? 'Hyderabad and Secunderabad PIN codes imported.' : 'Preview only. Pass --apply to import.');
  console.log(summary);
} catch (error) {
  console.error(`Postal catalog import failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
