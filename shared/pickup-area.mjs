// Typed pickup area rules (spec 0017), shared by the booking client and
// the server so both sides normalize and match areas identically.

const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/;

export function normalizePickupAreaName(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

// Validates raw typed text before trimming: control characters (tabs and
// line breaks included) are rejected outright. The trimmed text must be
// 2 to 120 Unicode code points.
export function validatePickupAreaText(raw) {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Enter your pickup area.' };
  }
  if (CONTROL_RE.test(raw)) {
    return { ok: false, error: 'Enter your pickup area without line breaks or control characters.' };
  }
  const text = raw.trim();
  const points = [...text].length;
  if (points < 2 || points > 120) {
    return { ok: false, error: 'Enter a pickup area of 2 to 120 characters.' };
  }
  return { ok: true, text };
}

// Exact normalized match against the catalog rows ({id, name}). Exactly
// one match yields the canonical area; zero or several matches need a
// coverage review, so the result is pending with the trimmed text.
export function resolvePickupArea(areas, text) {
  const wanted = normalizePickupAreaName(text);
  const matches = (areas ?? []).filter((area) => normalizePickupAreaName(area?.name) === wanted);
  if (matches.length === 1) {
    return { status: 'matched', areaId: matches[0].id, label: matches[0].name };
  }
  return { status: 'pending', areaId: null, label: String(text ?? '').trim() };
}

// PIN-code coverage (spec 0019): a six digit Indian postal code. Each
// code maps to one dispatch area; a code with no mapping is unsupported.
export const POSTAL_CODE_RE = /^[1-9][0-9]{5}$/;

export function isValidPostalCode(value) {
  return typeof value === 'string' && POSTAL_CODE_RE.test(value.trim());
}

// Validates an admin-supplied code list: every entry must be a trimmed
// string matching the PIN format, with no repeats inside the list.
// Returns the ascending codes on success.
export function validatePostalCodes(raw) {
  if (raw === undefined) return { ok: true, codes: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'PIN codes must be a list of six digit codes.' };
  }
  const codes = [];
  const seen = new Set();
  for (const entry of raw) {
    if (typeof entry !== 'string' || !POSTAL_CODE_RE.test(entry.trim())) {
      return { ok: false, error: 'Enter PIN codes as six digits, for example 500001.' };
    }
    const code = entry.trim();
    if (seen.has(code)) {
      return { ok: false, error: `PIN code ${code} is listed twice.` };
    }
    seen.add(code);
    codes.push(code);
  }
  codes.sort();
  return { ok: true, codes };
}

// Service-name search for the public pages (spec 0017 AC-1): case
// insensitive substring match on displayed names after trimming and
// collapsing spaces. An empty search matches everything.
export function filterServicesByName(services, search) {
  const wanted = normalizePickupAreaName(search);
  if (!wanted) return [...(services ?? [])];
  return (services ?? []).filter((service) =>
    normalizePickupAreaName(service?.name).includes(wanted));
}
