import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { query } from './db.js';
import { DRIVER_ASSIST_SLUG, driverBookingMode, foldLabel, tripCategoriesFromRow, vehicleGroups, vehicleOptionsFromRow } from './driver-booking.js';

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');

function staticPng(bytes) {
  if (!bytes.subarray(0, 8).equals(pngSignature)) return false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    if (offset + length + 12 > bytes.length) return false;
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') return false;
    if (type === 'IEND') return length === 0 && offset + 12 === bytes.length;
    offset += length + 12;
  }
  return false;
}

export async function normalizeVehicleCrop(input) {
  if (typeof input !== 'string' || input.length > 699052 ||
      input.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input)) return null;
  const bytes = Buffer.from(input, 'base64');
  if (bytes.length > 512 * 1024 || bytes.toString('base64') !== input || !staticPng(bytes)) return null;
  const image = sharp(bytes, { limitInputPixels: 256 * 256, failOn: 'warning' });
  let raw;
  try {
    const { format, width, height, pages } = await image.metadata();
    if (format !== 'png' || width !== 256 || height !== 256 || (pages ?? 1) !== 1) return null;
    raw = await image.toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  } catch (error) {
    if (error.code) throw error;
    return null;
  }
  const { width, height, channels } = raw.info;
  return sharp(raw.data, { raw: { width, height, channels } }).webp({ quality: 80 }).toBuffer();
}

export async function prepareVehicleOptions(raw, errors) {
  const options = {};
  for (const group of vehicleGroups) {
    const path = `driverBookingSettings.vehicleOptions.${group}`;
    const list = raw?.[group];
    if (!Array.isArray(list) || !list.some((choice) => choice?.visible === true)) {
      errors[path] = 'Keep at least one visible choice.';
      continue;
    }
    const labels = new Set();
    options[group] = [];
    for (const [index, choice] of list.entries()) {
      const key = `${path}.${index}`;
      const label = typeof choice?.label === 'string' ? choice.label.trim() : '';
      const folded = foldLabel(label);
      if (!label || Array.from(label).length > 60) errors[`${key}.label`] = 'Enter a name of 1 to 60 characters.';
      else if (labels.has(folded)) errors[`${key}.label`] = 'Use a different name for each choice.';
      labels.add(folded);
      if (typeof choice?.visible !== 'boolean') errors[`${key}.visible`] = 'Set visibility for this choice.';
      let image = choice?.image;
      if (image !== undefined && image !== null) {
        image = await normalizeVehicleCrop(image);
        if (!image) errors[`${key}.image`] = 'Upload a static 256 by 256 PNG crop up to 512 KiB.';
      }
      options[group].push({ id: choice?.id, label, visible: choice?.visible, image });
    }
  }
  return options;
}

export function planVehicleSave(previous, proposed, errors) {
  const images = new Map();
  let termsChanged = false;
  const options = {};
  for (const group of vehicleGroups) {
    const remaining = new Map(previous[group].map((choice) => [choice.id, choice]));
    options[group] = proposed[group].map(({ id, label, visible, image }, index) => {
      const saved = remaining.get(id);
      if (id !== undefined && !remaining.delete(id)) {
        errors[`driverBookingSettings.vehicleOptions.${group}.${index}.id`] = 'Reload the saved choices and try again.';
      }
      if (!saved || saved.label !== label || saved.visible !== visible) termsChanged = true;
      const imageId = image === undefined ? saved?.imageId ?? null : image ? randomUUID() : null;
      if (image) images.set(imageId, image);
      return { id: id ?? randomUUID(), label, visible, imageId };
    });
    if (remaining.size) termsChanged = true;
  }
  const kept = new Set(Object.values(options).flat().map(({ imageId }) => imageId));
  const removed = Object.values(previous).flat().map(({ imageId }) => imageId)
    .filter((id) => id && !kept.has(id));
  return { options, images, removed, termsChanged };
}

export async function planTripCategoryImages(previous, choices, input, errors) {
  const saved = new Map(previous.map(({ id, imageId }) => [id, imageId]));
  const images = new Map();
  const categories = [];
  for (const [index, choice] of choices.entries()) {
    const previousId = saved.get(choice.id);
    const upload = input[index].image;
    let imageId = previousId;
    if (upload === null) {
      imageId = undefined;
    } else if (upload !== undefined) {
      const image = await normalizeVehicleCrop(upload);
      if (image) {
        imageId = randomUUID();
        images.set(imageId, image);
      } else {
        errors[`driverBookingSettings.tripArea.${choice.id}.image`] = 'Upload a static 256 by 256 PNG crop up to 512 KiB.';
      }
    }
    categories.push(imageId ? { ...choice, imageId } : choice);
  }
  const kept = new Set(categories.map(({ imageId }) => imageId));
  const removed = [...saved.values()].filter((id) => id && !kept.has(id));
  return { categories, images, removed };
}

export function vehicleImageHandler(admin = false, tripCategory = false) {
  return async (req, res, next) => {
    const serviceId = Number(req.params.id);
    const { imageId } = req.params;
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    const missing = () => res.status(404).json({ error: 'Image not found' });
    if (!Number.isInteger(serviceId) || serviceId < 1 || serviceId > 4294967295 ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(imageId)) return missing();
    try {
      const [row] = await query(
        `SELECT s.*, i.contents FROM services s JOIN driver_vehicle_images i ON i.service_id = s.id
         WHERE s.id = ? AND s.slug = ? AND i.id = ?`,
        [serviceId, DRIVER_ASSIST_SLUG, imageId]
      );
      if (!row) return missing();
      if (!admin) {
        const mode = driverBookingMode(row);
        if (!row.is_active || mode === 'unavailable') return missing();
      }
      const choices = tripCategory ? tripCategoriesFromRow(row) : Object.values(vehicleOptionsFromRow(row)).flat();
      if (!choices.some((choice) => choice.imageId === imageId && (admin || choice.visible))) return missing();
      return res.type('image/webp').send(row.contents);
    } catch (error) {
      return next(error);
    }
  };
}
