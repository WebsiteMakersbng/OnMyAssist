// Splits a service's admin-defined fields into the pages of the booking flow.

const WHERE_WORDS = /address|location|destination|where/i;

function stepFor(field) {
  if (field.type === 'date' || field.type === 'time') return 'when';
  if (field.type === 'location') return 'where';
  if (field.type === 'phone' || field.type === 'email') return 'details';
  return WHERE_WORDS.test(`${field.key} ${field.label}`) ? 'where' : 'details';
}

const PAGES = [
  { id: 'where', title: 'Location', heading: 'Where should we come?' },
  { id: 'when', title: 'Schedule', heading: 'When do you need it?' },
  { id: 'details', title: 'Details', heading: 'A few more details' }
];

// A page with nothing to ask is left out.
export function buildSteps(service, areas) {
  const pages = PAGES.map((page) => {
    const fields = service.formFields.filter((field) => stepFor(field) === page.id);
    const asksArea = page.id === 'where' && areas.length > 0;
    return {
      ...page,
      fields,
      asksArea,
      // Names under which the server reports problems for this page.
      keys: [...(asksArea ? ['areaId'] : []), ...fields.map((field) => field.key)]
    };
  }).filter((page) => page.keys.length > 0);

  return [
    { id: 'service', title: 'Service', heading: 'Which service do you need?', fields: [], keys: [] },
    ...pages,
    { id: 'review', title: 'Review', heading: 'Check and send', fields: [], keys: [] }
  ];
}

// The unfinished booking is kept for this browser tab, so a refresh does not lose it.
const DRAFT_KEY = 'oma.booking';

export function readDraft() {
  try {
    return JSON.parse(window.sessionStorage.getItem(DRAFT_KEY)) || {};
  } catch {
    return {};
  }
}

export function saveDraft(draft) {
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Storage can be blocked; the booking still works without it.
  }
}

export function clearDraft() {
  try {
    window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // Nothing to clear.
  }
}
