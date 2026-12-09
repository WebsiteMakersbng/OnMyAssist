export const VEHICLE_GROUPS = { carType: 'carTypes', transmission: 'transmissions' };

export function syncVehicleDraft(saved, options, rateAmount) {
  if (!options) return saved;
  const selections = {};
  const pending = { ...saved?.pending };
  for (const [key, group] of Object.entries(VEHICLE_GROUPS)) {
    const previous = saved?.selections[key];
    const choice = options[group].find(({ id }) => id === previous?.id);
    if (choice) {
      selections[key] = { id: choice.id, label: choice.label };
      if (previous.label !== choice.label) pending[key] = 'renamed';
    } else if (previous) pending[key] = 'unavailable';
  }
  const next = {
    revision: options.revision,
    selections,
    pending,
    reviewedRateAmount: saved?.reviewedRateAmount ?? rateAmount,
    ratePending: Boolean(saved && (saved.ratePending || saved.reviewedRateAmount !== rateAmount))
  };
  return JSON.stringify(next) === JSON.stringify(saved) ? saved : next;
}

export function vehiclePayload(draft, rateAmount) {
  return {
    revision: draft.revision,
    carTypeId: draft.selections.carType?.id ?? '',
    transmissionId: draft.selections.transmission?.id ?? '',
    reviewedRateAmount: rateAmount
  };
}
