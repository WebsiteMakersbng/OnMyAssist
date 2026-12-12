// Batch 9 user-depth tables (AUD-044 ratings, AUD-045 favourite drivers).
// Both tables arrive through the setup.js migration; until it runs, the
// cached information_schema probes below report them missing so endpoints
// degrade to 503 (writes) or empty data (reads) instead of failing lists,
// matching the Batch 6/7/8 probe pattern.
import { config } from './config.js';
import { query } from './db.js';

function tableProbe(table) {
  let probe = null;
  return () => {
    if (!probe) {
      probe = (async () => {
        const rows = await query(
          `SELECT TABLE_NAME AS name FROM information_schema.TABLES
           WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
          [config.db.database, table]
        );
        return rows.length > 0;
      })().catch((error) => {
        probe = null;
        throw error;
      });
    }
    return probe;
  };
}

export const hasRatingsTable = tableProbe('ratings');
export const hasFavouritesTable = tableProbe('customer_favourites');

export const RATING_TAGS = ['punctual', 'clean_driving', 'polite', 'phone_quiet'];

export function validateRatingBody(body) {
  const errors = {};
  const stars = Number(body?.stars);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
    errors.stars = 'Choose a rating from 1 to 5 stars.';
  }
  let tags = [];
  if (body?.tags !== undefined) {
    if (!Array.isArray(body.tags) || body.tags.some((tag) => !RATING_TAGS.includes(tag))) {
      errors.tags = 'Choose from the available rating tags.';
    } else {
      tags = [...new Set(body.tags)];
    }
  }
  const note = String(body?.note ?? '').trim();
  if (note.length > 500) errors.note = 'Keep the note under 500 characters.';
  return { errors, values: { stars, tags, note: note || null } };
}

export function ratingFromRow(row) {
  if (!row) return null;
  let tags = row.tags ?? [];
  if (typeof tags === 'string') {
    try {
      tags = JSON.parse(tags);
    } catch {
      tags = [];
    }
  }
  return {
    stars: Number(row.stars),
    tags: Array.isArray(tags) ? tags : [],
    note: row.note ?? null,
    createdAt: row.created_at ?? null
  };
}

export function ratingSummary(count, average) {
  const n = Number(count ?? 0);
  return {
    count: n,
    average: n > 0 && Number.isFinite(Number(average)) ? Math.round(Number(average) * 100) / 100 : null
  };
}
