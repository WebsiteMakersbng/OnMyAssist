export const DRIVER_ASSIST_SLUG = 'driver-assist';
export const driverBookingEnabled = () => process.env.DRIVER_ASSIST_STRUCTURED_BOOKING === 'true';

export function validDriverHourlyRate({ rate_unit, rate_amount, duration_minutes }) {
  return rate_unit === 'hour' && Number.isInteger(rate_amount) && rate_amount > 0 && rate_amount <= 10_000_000 &&
    Number.isInteger(duration_minutes / 60) && duration_minutes >= 60 && duration_minutes <= 65535 &&
    rate_amount * (duration_minutes / 60) <= 4294967295;
}

const catalog = {
  timing: [
    ['pickup_now', 'Pickup now'],
    ['schedule', 'Schedule']
  ],
  tripType: [
    ['round_trip', 'Round trip'],
    ['one_way', 'One way']
  ],
  rider: [
    ['for_me', 'For me'],
    ['add_contact', 'Add a contact']
  ],
  tripArea: [
    ['in_city', 'In City'],
    ['mini_outstation', 'Mini Outstation'],
    ['outstation', 'Outstation']
  ],
  driverPreference: [
    ['on_demand', 'On demand driver'],
    ['favorite', 'Select your favorite driver']
  ]
};

const groups = Object.keys(catalog);
const defaults = {
  ...Object.fromEntries(Object.entries(catalog).map(([group, choices]) => [group, {
    defaultId: choices[0][0],
    choices: choices.map(([id, label]) => ({ id, label, visible: true }))
  }])),
  mapPickup: { enabled: true, pinRequired: false }
};

function storedSettings(row) {
  const raw = row.driver_booking_settings;
  return (typeof raw === 'string' ? JSON.parse(raw) : raw) ?? defaults;
}

export const vehicleGroups = ['carTypes', 'transmissions'];

const vehicleDefaults = {
  carTypes: [['hatchback', 'Hatchback'], ['sedan', 'Sedan'], ['suv', 'SUV']],
  transmissions: [['manual', 'Manual'], ['automatic', 'Automatic']]
};

export function vehicleOptionsFromRow(row) {
  const { vehicleOptions } = storedSettings(row);
  return vehicleOptions ?? Object.fromEntries(vehicleGroups.map((group) => [
    group, vehicleDefaults[group].map(([id, label]) => ({ id, label, visible: true, imageId: null }))
  ]));
}

export function tripCategoriesFromRow(row) {
  return storedSettings(row).tripArea.choices;
}

function tripCategoryImageUrl(row, id, imageId, admin) {
  if (imageId) return `/api/${admin ? 'admin/' : ''}services/${row.id}/trip-category-images/${imageId}`;
  return catalog.tripArea.some(([builtIn]) => builtIn === id) ? `/images/trip-category/outline/${id}.png` : null;
}

export function serializeTripArea(row, admin = false) {
  const { defaultId, choices } = storedSettings(row).tripArea;
  return {
    defaultId,
    choices: choices.filter(({ visible }) => admin || visible).map(({ id, label, description, ratePerKmPaise, visible, imageId }) => ({
      id, label, description, ratePerKmPaise, ...(admin && { visible }),
      imageUrl: tripCategoryImageUrl(row, id, imageId, admin)
    }))
  };
}

export function serializeVehicleOptions(row, admin = false) {
  const options = vehicleOptionsFromRow(row);
  const prefix = admin ? '/api/admin/services' : '/api/services';
  return {
    ...(!admin && { revision: row.driver_booking_revision }),
    ...Object.fromEntries(vehicleGroups.map((group) => [group, options[group]
      .filter(({ visible }) => admin || visible)
      .map(({ id, label, visible, imageId }) => ({
        id, label, ...(admin && { visible }),
        imageUrl: imageId ? `${prefix}/${row.id}/vehicle-images/${imageId}` : null
      }))]))
  };
}

export function driverBookingMode(row) {
  if (!validDriverHourlyRate(row)) return 'unavailable';
  if (!driverBookingEnabled()) return 'legacy';
  try {
    const { errors } = validateDriverBookingSettings(storedSettings(row), { requirePricing: true });
    return Object.keys(errors).length ? 'unavailable' : 'structured';
  } catch {
    return 'unavailable';
  }
}

export function driverBookingSettingsFromRow(row, admin = false) {
  const settings = storedSettings(row);
  const revision = row.driver_booking_revision;
  if (admin) return {
    ...settings,
    tripArea: serializeTripArea(row, true),
    revision,
    vehicleOptions: serializeVehicleOptions(row, true)
  };

  return {
    ...Object.fromEntries(groups.map((group) => [group, group === 'tripArea' ? serializeTripArea(row) : {
      defaultId: settings[group].defaultId,
      choices: settings[group].choices.filter(({ visible }) => visible).map(({ id, label }) => ({ id, label }))
    }])),
    mapPickup: settings.mapPickup,
    revision
  };
}

// Fold each character independently so casing does not depend on its neighbors.
export function foldLabel(label) {
  return Array.from(label, (character) => (
    character === 'ı' ? character : character.toLowerCase().toUpperCase()
  )).join('');
}

export function validateDriverBookingSettings(raw, { requirePricing = false } = {}) {
  const errors = {};
  const settings = {};

  for (const group of groups) {
    const key = `driverBookingSettings.${group}`;
    const { defaultId, choices } = raw?.[group] ?? {};
    const builtIns = new Set(catalog[group].map(([id]) => id));
    const ids = new Set();
    if (!Array.isArray(choices) || !choices.every((choice) => {
      const id = choice?.id;
      if (ids.has(id) || (!builtIns.has(id) &&
        !(group === 'tripArea' && typeof id === 'string' && /^custom_[a-z0-9_]{1,50}$/.test(id)))) return false;
      ids.add(id);
      return true;
    }) || [...builtIns].some((id) => !ids.has(id))) {
      errors[key] = group === 'tripArea'
        ? 'Keep every built-in category and use a unique ID for each added category.'
        : 'Keep every built in choice exactly once.';
      continue;
    }

    const normalized = choices.map(({ id, label, visible }) => ({
      id,
      label: typeof label === 'string' ? label.trim() : '',
      visible
    }));
    if (group === 'tripArea') {
      const rates = new Set();
      normalized.forEach((choice, index) => {
        const { description, ratePerKmPaise } = choices[index];
        const path = `${key}.${choice.id}`;
        const needsPricing = requirePricing || !builtIns.has(choice.id);
        if (description != null || needsPricing) {
          if (typeof description !== 'string' || !description.trim() || Array.from(description.trim()).length > 240) {
            errors[`${path}.description`] = 'Enter a description of 1 to 240 characters.';
          } else choice.description = description.trim();
        }
        if (ratePerKmPaise != null || needsPricing) {
          if (!Number.isInteger(ratePerKmPaise) || ratePerKmPaise < 1 || ratePerKmPaise > 1_000_000_000) {
            errors[`${path}.ratePerKmPaise`] = 'Enter a rate from ₹0.01 to ₹1,00,00,000 per km.';
          } else if (rates.has(ratePerKmPaise)) {
            errors[`${path}.ratePerKmPaise`] = 'Enter a different rate for each category.';
          } else {
            rates.add(ratePerKmPaise);
            choice.ratePerKmPaise = ratePerKmPaise;
          }
        }
      });
    }
    const visible = normalized.filter((choice) => choice.visible === true);
    const labels = new Set(visible.map(({ label }) => foldLabel(label)));

    if (normalized.some((choice) => !choice.label || Array.from(choice.label).length > 60)) {
      errors[key] = 'Enter a label of 1 to 60 characters for every choice.';
    } else if (normalized.some((choice) => typeof choice.visible !== 'boolean')) {
      errors[key] = 'Set visibility for every choice.';
    } else if (group === 'driverPreference' && !visible.some(({ id }) => id === 'on_demand')) {
      errors[key] = 'Keep On demand driver visible.';
    } else if (!visible.length) {
      errors[key] = 'Keep at least one choice visible.';
    } else if (labels.size !== visible.length) {
      errors[key] = 'Use a different label for each visible choice.';
    } else if (!visible.some(({ id }) => id === defaultId)) {
      errors[key] = 'Choose a visible default.';
    }
    settings[group] = { defaultId, choices: normalized };
  }

  const { enabled, pinRequired } = raw?.mapPickup ?? {};
  if (typeof enabled !== 'boolean' || typeof pinRequired !== 'boolean' || (!enabled && pinRequired)) {
    errors['driverBookingSettings.mapPickup'] = 'A required pin needs map pickup to be enabled.';
  }
  settings.mapPickup = { enabled, pinRequired };
  return { errors, settings };
}

// Favourite selection stored on a booking snapshot (spec 0016): the list
// form is canonical for new submissions; an older singular
// favoriteEmployeeId reads as a one element list.
export function favoriteIdsFromSnapshot(snapshot) {
  const valid = (value) => Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
  if (Array.isArray(snapshot?.favoriteEmployeeIds)) {
    const ids = snapshot.favoriteEmployeeIds.map(valid).filter((id) => id != null);
    return [...new Set(ids)];
  }
  const singular = valid(snapshot?.favoriteEmployeeId);
  return singular == null ? [] : [singular];
}

// Priority window length (spec 0016): five minutes for Pickup now and
// trips starting less than one hour away, thirty minutes at one hour
// or more. An absent schedule uses the Pickup now rule.
export function favoriteWindowMinutes(scheduleAt, nowMs) {
  const scheduleMs = scheduleAt ? Date.parse(scheduleAt) : NaN;
  return Number.isFinite(scheduleMs) && scheduleMs - nowMs >= 3_600_000 ? 30 : 5;
}

export function driverBookingConflict(driverBookingSettings, quote, ratePerKmPaise) {
  return {
    status: 409,
    body: {
      error: 'Driver Assist booking options or pricing changed. Review the current terms before sending.',
      code: 'driver_booking_review_required',
      driverBookingSettings,
      quote: quote ?? null,
      ratePerKmPaise: ratePerKmPaise ?? null
    }
  };
}

export function validateDriverBooking(settings, booking) {
  const errors = {};
  const choices = {};
  for (const group of groups) {
    const choice = settings[group].choices.find(({ id }) => id === booking.choices?.[group]);
    if (choice) choices[group] = { id: choice.id, label: choice.label };
    else errors[`driverBooking.${group}`] = 'Select an available choice.';
  }
  if (Object.keys(booking.choices ?? {}).some((group) => !Object.hasOwn(catalog, group))) {
    errors['driverBooking.choices'] = 'Send only the Driver Assist choice groups.';
  }

  const pin = booking.pickupPin;
  if (pin === undefined) {
    if (settings.mapPickup.pinRequired) errors['driverBooking.pickupPin'] = 'Confirm a pickup pin.';
  } else if (!settings.mapPickup.enabled) {
    errors['driverBooking.pickupPin'] = 'Map pickup is unavailable. Enter the pickup address.';
  } else if (!Number.isFinite(pin?.lat) || Math.abs(pin.lat) > 90 ||
             !Number.isFinite(pin?.lng) || Math.abs(pin.lng) > 180) {
    errors['driverBooking.pickupPin'] = 'Confirm valid pickup coordinates.';
  }

  // Favourite-driver preference (AUD-045, spec 0016): the chosen driver
  // ids ride in the snapshot as favoriteEmployeeIds. The singular
  // favoriteEmployeeId stays readable for older clients and drafts.
  // Sending both forms in one payload is a field error. checkBooking
  // validates each id against the customer's favourites list (and
  // employee eligibility) with database access.
  const hasSingular = booking.favoriteEmployeeId !== undefined;
  const hasList = booking.favoriteEmployeeIds !== undefined;
  if (hasSingular && hasList) {
    errors['driverBooking.favoriteEmployeeIds'] = 'Choose favourite drivers in one way only, then try again.';
    errors['driverBooking.favoriteEmployeeId'] = errors['driverBooking.favoriteEmployeeIds'];
  }
  const validId = (value) => (
    (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value.trim())))
    && Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null
  );
  let favoriteEmployeeIds = null;
  if (choices.driverPreference?.id === 'favorite' && !errors['driverBooking.favoriteEmployeeIds']) {
    if (hasList) {
      const raw = booking.favoriteEmployeeIds;
      const parsed = Array.isArray(raw) ? raw.map(validId) : null;
      if (!parsed || parsed.some((id) => id == null)) {
        const message = 'Choose your favourite drivers from the saved list.';
        errors['driverBooking.favoriteEmployeeIds'] = message;
        errors['driverBooking.favoriteEmployeeId'] = message;
      } else {
        favoriteEmployeeIds = [...new Set(parsed)];
      }
    } else if (hasSingular) {
      const id = validId(booking.favoriteEmployeeId);
      if (id != null) favoriteEmployeeIds = [id];
    }
    if (!errors['driverBooking.favoriteEmployeeIds'] && !favoriteEmployeeIds?.length) {
      const message = 'Choose at least one of your favourite drivers.';
      errors['driverBooking.favoriteEmployeeIds'] = message;
      errors['driverBooking.favoriteEmployeeId'] = message;
    }
  }

  return {
    errors,
    snapshot: {
      revision: settings.revision,
      choices,
      ...(favoriteEmployeeIds?.length && { favoriteEmployeeIds }),
      ...(pin && { pickupPin: { lat: pin.lat, lng: pin.lng } })
    }
  };
}
