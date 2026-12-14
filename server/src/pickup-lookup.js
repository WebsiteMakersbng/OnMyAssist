import { isValidPostalCode, validatePickupAreaText } from '../../shared/pickup-area.mjs';

// Only an Indian PIN code from the structured address counts (spec
// 0019); anything else reads as no usable code.
function usablePostalCode(address) {
  if (String(address?.country_code ?? '').toLowerCase() !== 'in') return null;
  const code = typeof address?.postcode === 'string' ? address.postcode.trim() : '';
  return isValidPostalCode(code) ? code : null;
}

const localityFields = ['neighbourhood', 'suburb', 'quarter', 'locality', 'city_district'];
const areaFields = [...localityFields, 'city'];
const areaKey = (value) => typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, ' ') : '';

export function validPickupPoint({ lat, lng }) {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180;
}

function usableAddress(value) {
  const address = typeof value === 'string' ? value.trim() : '';
  return address && address.length <= 500 ? address : null;
}

function pickupAreaNames(address, placeName) {
  return [placeName, ...localityFields.map((field) => address?.[field])]
    .map(validatePickupAreaText)
    .filter(({ ok }) => ok)
    .map(({ text }) => text);
}

function providerNumber(value) {
  return typeof value === 'string' && value.trim() ? Number(value) : value;
}

async function lookup(url, params) {
  const key = process.env.LOCATIONIQ_SEARCH_TOKEN?.trim();
  if (!key) throw new Error('Pickup lookup is unconfigured');
  const upstream = new URL(url);
  upstream.search = new URLSearchParams({ ...params, key });
  const response = await fetch(upstream, {
    signal: AbortSignal.timeout(5000),
    redirect: 'error'
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Pickup lookup failed');
  return response.json();
}

export async function searchPickup(query, areaName) {
  const response = await lookup('https://api.locationiq.com/v1/autocomplete', {
    q: query,
    countrycodes: 'in',
    viewbox: '78.20,17.25,78.75,17.65',
    bounded: 0,
    limit: 10
  });
  if (response === null) return [];
  if (!Array.isArray(response)) throw new Error('Unexpected pickup results');

  const area = areaKey(areaName);
  const preferred = [];
  const other = [];
  for (const entry of response) {
    const address = usableAddress(entry?.display_name);
    const point = { lat: providerNumber(entry?.lat), lng: providerNumber(entry?.lon) };
    if (!address || !validPickupPoint(point)) continue;
    const label = usableAddress(entry.display_place) ?? address;
    const local = area && areaFields.some((field) => areaKey(entry.address?.[field]) === area);
    const placeName = entry.class === 'place' && localityFields.includes(entry.type)
      ? entry.address?.name ?? entry.display_place : undefined;
    (local ? preferred : other).push({ label, address, ...point, areaNames: pickupAreaNames(entry.address, placeName) });
  }
  return [...preferred, ...other].slice(0, 5);
}

export async function reversePickup({ lat, lng }) {
  const result = await lookup('https://us1.locationiq.com/v1/reverse', { lat, lon: lng, format: 'json', addressdetails: 1 });
  return { address: usableAddress(result?.display_name), areaNames: pickupAreaNames(result?.address), postalCode: usablePostalCode(result?.address) };
}
