const areaFields = ['neighbourhood', 'suburb', 'city_district', 'locality', 'city'];
const areaKey = (value) => typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, ' ') : '';

export function validPickupPoint({ lat, lng }) {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180;
}

function usableAddress(value) {
  const address = typeof value === 'string' ? value.trim() : '';
  return address && address.length <= 500 ? address : null;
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
    (local ? preferred : other).push({ label, address, ...point });
  }
  return [...preferred, ...other].slice(0, 5);
}

export async function reversePickup({ lat, lng }) {
  const result = await lookup('https://us1.locationiq.com/v1/reverse', { lat, lon: lng, format: 'json' });
  return usableAddress(result?.display_name);
}
