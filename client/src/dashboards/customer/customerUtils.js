import { localizedLabels, localeBcp47, t } from '../../i18n.js';

export const CUSTOMER_SECTIONS = ['current', 'history', 'contacts', 'profile'];

export const CUSTOMER_ROUTE_META = {
  '': {
    get documentTitle() { return t('title.customerDashboard'); },
    get title() { return t('meta.customerTitle'); },
    get intro() { return t('meta.customerIntro'); }
  },
  current: {
    get documentTitle() { return t('title.currentBookings'); },
    get title() { return t('nav.currentBookings'); },
    get intro() { return t('meta.currentIntro'); }
  },
  history: {
    get documentTitle() { return t('title.bookingHistory'); },
    get title() { return t('nav.bookingHistory'); },
    get intro() { return t('meta.historyIntro'); }
  },
  contacts: {
    get documentTitle() { return t('title.savedContacts'); },
    get title() { return t('nav.savedContacts'); },
    get intro() { return t('meta.contactsIntro'); }
  },
  profile: {
    get documentTitle() { return t('title.yourProfile'); },
    get title() { return t('profile.yourProfile'); },
    get intro() { return t('profile.accountText'); }
  }
};

export const ALL_STATUSES = ['new', 'assigned', 'accepted', 'in_progress', 'completed', 'cancelled'];

// AUD-061: values resolve through the active locale dictionary.
export const STATUS_LABELS = localizedLabels(ALL_STATUSES, 'status');
export const CURRENT_STATUSES = ['new', 'assigned', 'accepted', 'in_progress'];
export const HISTORY_STATUSES = ['completed', 'cancelled'];

export const PAYMENT_FILTER_OPTIONS = [
  { value: '', get label() { return t('payment.all'); } },
  { value: 'online_pending', get label() { return t('payment.online_pending'); } },
  { value: 'paid', get label() { return t('payment.paid'); } },
  { value: 'offline_due', get label() { return t('payment.offline_due'); } }
];

export const PAYMENT_FILTER_VALUES = ['online_pending', 'paid', 'offline_due'];

export const CONTACT_SORT_OPTIONS = [
  { value: 'name_asc', get label() { return t('contacts.sortNameAsc'); } },
  { value: 'name_desc', get label() { return t('contacts.sortNameDesc'); } },
  { value: 'newest', get label() { return t('contacts.sortNewest'); } }
];

export const CONTACT_SORT_VALUES = ['name_asc', 'name_desc', 'newest'];

export const CURRENT_PARAM_KEYS = ['q', 'status', 'payment', 'month'];
export const HISTORY_PARAM_KEYS = ['q', 'status', 'month'];
export const CONTACT_PARAM_KEYS = ['q', 'city', 'sort'];

export const VALID_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const KOLKATA_YEAR_MONTH_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit'
});

const monthShort = (value) => new Intl.DateTimeFormat(localeBcp47(), { month: 'short', timeZone: 'UTC' }).format(value);

const monthYear = (value) => new Intl.DateTimeFormat(localeBcp47(), { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(value);

export function isFinished(request) {
  return request?.status === 'completed' || request?.status === 'cancelled';
}

const KOLKATA_HOUR = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Kolkata',
  hour: 'numeric',
  hour12: false
});

export function customerGreeting(displayName, now = new Date()) {
  const hourValue = Number(KOLKATA_HOUR.format(now));
  const salutation = Number.isFinite(hourValue)
    ? (hourValue >= 5 && hourValue < 12
        ? t('greeting.morning')
        : hourValue >= 12 && hourValue < 17
          ? t('greeting.afternoon')
          : t('greeting.evening'))
    : t('greeting.welcomeBack');
  const firstName = typeof displayName === 'string' ? displayName.trim().split(/\s+/)[0] : '';
  return firstName ? `${salutation}, ${firstName}` : salutation;
}

export function initialsOf(name) {
  if (typeof name !== 'string') return '?';
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function kolkataMonthKey(instant) {
  if (!instant) return '';
  const date = instant instanceof Date ? instant : new Date(instant);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = KOLKATA_YEAR_MONTH_PARTS.formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  return year && month ? `${year}-${month}` : '';
}

export function formatMonthShortLabel(monthKey) {
  if (!VALID_MONTH_RE.test(monthKey)) return monthKey;
  const [year, month] = monthKey.split('-').map(Number);
  return monthShort(new Date(Date.UTC(year, month - 1, 1)));
}

export function formatMonthOptionLabel(monthKey) {
  if (!VALID_MONTH_RE.test(monthKey)) return monthKey;
  const [year, month] = monthKey.split('-').map(Number);
  return monthYear(new Date(Date.UTC(year, month - 1, 1)));
}

export function recentKolkataMonths(now = new Date(), count = 6) {
  const currentKey = kolkataMonthKey(now);
  if (!VALID_MONTH_RE.test(currentKey)) return [];
  const [year, month] = currentKey.split('-').map(Number);
  const months = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const utc = new Date(Date.UTC(year, month - 1 - offset, 1));
    const key = utc.toISOString().slice(0, 7);
    months.push({
      key,
      label: monthShort(utc),
      fullLabel: monthYear(utc)
    });
  }
  return months;
}

export function buildStatusDonutData(requests) {
  const list = requests ?? [];
  const total = list.length;
  const counts = Object.fromEntries(ALL_STATUSES.map((status) => [status, 0]));
  for (const request of list) {
    if (Object.hasOwn(counts, request.status)) counts[request.status] += 1;
  }
  const slices = ALL_STATUSES.map((status) => {
    const count = counts[status];
    const share = total > 0 ? Math.round((count / total) * 100) : 0;
    const targetPath = HISTORY_STATUSES.includes(status) ? '/dashboard/customer/history' : '/dashboard/customer/current';
    return {
      status,
      label: STATUS_LABELS[status],
      count,
      share,
      to: `${targetPath}?status=${status}`
    };
  });
  return { total, slices };
}

export function buildMonthlyBarData(requests, now = new Date()) {
  const list = requests ?? [];
  const windowMonths = recentKolkataMonths(now, 6);
  const byMonth = new Map(
    windowMonths.map((entry) => [
      entry.key,
      { ...entry, active: 0, completed: 0, cancelled: 0, total: 0 }
    ])
  );
  for (const request of list) {
    const key = kolkataMonthKey(request.createdAt);
    const bucket = byMonth.get(key);
    if (!bucket) continue;
    if (request.status === 'completed') bucket.completed += 1;
    else if (request.status === 'cancelled') bucket.cancelled += 1;
    else bucket.active += 1;
    bucket.total += 1;
  }
  const months = windowMonths.map(({ key }) => {
    const bucket = byMonth.get(key);
    const finished = bucket.completed + bucket.cancelled;
    const onlyActive = bucket.active > 0 && finished === 0;
    const to = onlyActive
      ? `/dashboard/customer/current?month=${key}`
      : `/dashboard/customer/history?month=${key}`;
    const currentTo = bucket.active > 0 ? `/dashboard/customer/current?month=${key}` : null;
    return {
      ...bucket,
      finished,
      to,
      currentTo
    };
  });
  const maxCount = Math.max(1, ...months.map((entry) => entry.total));
  const inWindowTotal = months.reduce((sum, entry) => sum + entry.total, 0);
  return {
    months,
    maxCount,
    inWindowTotal,
    hasOlderBookingsOnly: list.length > 0 && inWindowTotal === 0
  };
}

export function summarizeOverview(requests, contacts) {
  const pendingPayments = requests
    ? requests.filter((request) => !isFinished(request) && request.paymentStatus === 'online_pending')
    : [];
  const current = requests ? requests.filter((request) => !isFinished(request)) : null;
  const history = requests ? requests.filter(isFinished) : null;
  const confirmedCount = current
    ? current.filter((request) => request.status === 'accepted' || request.status === 'in_progress').length
    : null;
  const awaitingPaymentCount = current
    ? current.filter((request) => request.paymentStatus === 'online_pending').length
    : null;
  const completedCount = history ? history.filter((request) => request.status === 'completed').length : null;
  const cancelledCount = history ? history.filter((request) => request.status === 'cancelled').length : null;
  const distinctCitiesCount = contacts
    ? new Set(contacts.map((contact) => contact.city.trim().toLowerCase()).filter(Boolean)).size
    : null;

  return {
    pendingPayments,
    currentCount: current?.length ?? null,
    confirmedCount,
    awaitingPaymentCount,
    historyCount: history?.length ?? null,
    completedCount,
    cancelledCount,
    contactsCount: contacts?.length ?? null,
    distinctCitiesCount
  };
}

function asSearchParams(searchParams) {
  if (searchParams instanceof URLSearchParams) return searchParams;
  return new URLSearchParams(searchParams || '');
}

export function firstQueryValue(searchParams, key) {
  return asSearchParams(searchParams).get(key) ?? '';
}

export function parseCurrentFilters(searchParams) {
  const params = asSearchParams(searchParams);
  const qRaw = params.get('q') ?? '';
  const q = qRaw.trim();
  const statusRaw = params.get('status') ?? '';
  const paymentRaw = params.get('payment') ?? '';
  const monthRaw = params.get('month') ?? '';
  const status = CURRENT_STATUSES.includes(statusRaw) ? statusRaw : '';
  const payment = PAYMENT_FILTER_VALUES.includes(paymentRaw) ? paymentRaw : '';
  const month = VALID_MONTH_RE.test(monthRaw) ? monthRaw : '';
  return {
    qRaw,
    q,
    status,
    payment,
    month,
    hasActiveFilters: Boolean(q || status || payment || month)
  };
}

export function parseHistoryFilters(searchParams) {
  const params = asSearchParams(searchParams);
  const qRaw = params.get('q') ?? '';
  const q = qRaw.trim();
  const statusRaw = params.get('status') ?? '';
  const monthRaw = params.get('month') ?? '';
  const status = HISTORY_STATUSES.includes(statusRaw) ? statusRaw : '';
  const month = VALID_MONTH_RE.test(monthRaw) ? monthRaw : '';
  return {
    qRaw,
    q,
    status,
    month,
    hasActiveFilters: Boolean(q || status || month)
  };
}

export function parseContactFilters(searchParams) {
  const params = asSearchParams(searchParams);
  const qRaw = params.get('q') ?? '';
  const q = qRaw.trim();
  const cityRaw = (params.get('city') ?? '').trim();
  const cityKey = cityRaw.toLowerCase();
  const sortRaw = params.get('sort') ?? '';
  const sort = CONTACT_SORT_VALUES.includes(sortRaw) ? sortRaw : 'name_asc';
  return {
    qRaw,
    q,
    cityRaw,
    cityKey,
    sort,
    hasActiveFilters: Boolean(q || cityKey || sort !== 'name_asc')
  };
}

function answerValue(answers, targetKey) {
  if (Array.isArray(answers)) {
    const found = answers.find((entry) => entry?.key === targetKey);
    return found?.value != null ? String(found.value) : '';
  }
  if (answers && typeof answers === 'object' && answers[targetKey] != null) {
    return String(answers[targetKey]);
  }
  return '';
}

export function bookingMatchesQuery(request, q) {
  if (!q) return true;
  const needle = q.toLowerCase();
  const trip = request.driverBookingSnapshot?.trip;
  const candidates = [
    request.reference,
    request.serviceName,
    request.area?.name,
    trip?.pickupAddress,
    trip?.pickupApartment,
    trip?.pickupLandmark,
    trip?.destination,
    trip?.riderContact?.name,
    trip?.riderContact?.phone,
    answerValue(request.answers, 'pickup_address'),
    answerValue(request.answers, 'pickup_apartment'),
    answerValue(request.answers, 'pickup_landmark'),
    answerValue(request.answers, 'destination'),
    request.employee?.displayName
  ];
  return candidates.some((value) => typeof value === 'string' && value.toLowerCase().includes(needle));
}

export function filterCurrentBookings(requests, filters) {
  const active = (requests ?? []).filter((request) => !isFinished(request));
  const preStatus = active.filter((request) => {
    if (filters.q && !bookingMatchesQuery(request, filters.q)) return false;
    if (filters.payment && request.paymentStatus !== filters.payment) return false;
    if (filters.month && kolkataMonthKey(request.createdAt) !== filters.month) return false;
    return true;
  });
  const counts = { all: preStatus.length };
  for (const status of CURRENT_STATUSES) counts[status] = 0;
  for (const request of preStatus) counts[request.status] = (counts[request.status] || 0) + 1;
  const visible = filters.status ? preStatus.filter((request) => request.status === filters.status) : preStatus;
  return { active, preStatus, counts, visible };
}

export function historyMonthOptions(finishedRequests, selectedMonth = '') {
  const keys = new Set();
  for (const request of finishedRequests ?? []) {
    const key = kolkataMonthKey(request.createdAt);
    if (VALID_MONTH_RE.test(key)) keys.add(key);
  }
  if (VALID_MONTH_RE.test(selectedMonth)) keys.add(selectedMonth);
  return [...keys]
    .sort((left, right) => right.localeCompare(left))
    .map((key) => ({ value: key, label: formatMonthOptionLabel(key) }));
}

export function filterHistoryBookings(requests, filters) {
  const finished = (requests ?? []).filter(isFinished);
  const preStatus = finished.filter((request) => {
    if (filters.q && !bookingMatchesQuery(request, filters.q)) return false;
    if (filters.month && kolkataMonthKey(request.createdAt) !== filters.month) return false;
    return true;
  });
  const counts = { all: preStatus.length };
  for (const status of HISTORY_STATUSES) counts[status] = 0;
  for (const request of preStatus) counts[request.status] = (counts[request.status] || 0) + 1;
  const visible = filters.status ? preStatus.filter((request) => request.status === filters.status) : preStatus;
  const monthOptions = historyMonthOptions(finished, filters.month);
  const activeInSelectedMonth = filters.month
    ? (requests ?? []).filter((request) => !isFinished(request) && kolkataMonthKey(request.createdAt) === filters.month).length
    : 0;
  return { finished, preStatus, counts, visible, monthOptions, activeInSelectedMonth };
}

export const byContactNameAscThenId = (left, right) => (
  left.name.localeCompare(right.name, 'en') || left.id.localeCompare(right.id, 'en')
);

export function contactCityOptions(contacts, selectedCityKey = '', rawSelectedCity = '') {
  const ordered = [...(contacts ?? [])].sort(byContactNameAscThenId);
  const byKey = new Map();
  for (const contact of ordered) {
    const trimmed = String(contact.city ?? '').trim();
    const key = trimmed.toLowerCase();
    if (key && !byKey.has(key)) byKey.set(key, trimmed);
  }
  if (selectedCityKey && !byKey.has(selectedCityKey)) {
    byKey.set(selectedCityKey, (rawSelectedCity || selectedCityKey).trim());
  }
  return [...byKey.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((left, right) => (
      left.label.localeCompare(right.label, 'en', { sensitivity: 'base' }) ||
      left.label.localeCompare(right.label, 'en')
    ));
}

export function filterAndSortContacts(contacts, filters) {
  const list = contacts ?? [];
  const cityOptions = contactCityOptions(list, filters.cityKey, filters.cityRaw);
  const needle = filters.q ? filters.q.toLowerCase() : '';
  const filtered = list.filter((contact) => {
    if (filters.cityKey && String(contact.city ?? '').trim().toLowerCase() !== filters.cityKey) return false;
    if (needle) {
      const matches = [contact.name, contact.phone, contact.city]
        .some((value) => typeof value === 'string' && value.toLowerCase().includes(needle));
      if (!matches) return false;
    }
    return true;
  });

  const sorted = [...filtered].sort((left, right) => {
    if (filters.sort === 'name_desc') {
      return right.name.localeCompare(left.name, 'en') || left.id.localeCompare(right.id, 'en');
    }
    if (filters.sort === 'newest') {
      const rightTime = Date.parse(right.createdAt);
      const leftTime = Date.parse(left.createdAt);
      const diff = (Number.isFinite(rightTime) ? rightTime : 0) - (Number.isFinite(leftTime) ? leftTime : 0);
      return diff || left.id.localeCompare(right.id, 'en');
    }
    return byContactNameAscThenId(left, right);
  });

  return { contacts: sorted, cityOptions };
}

export function clearSectionQueryParams(searchParams, keys) {
  const next = new URLSearchParams(searchParams);
  let changed = false;
  for (const key of keys) {
    if (next.has(key)) {
      next.delete(key);
      changed = true;
    }
  }
  return { next, changed };
}

export function reconcileCustomerHash({ hash, section, searchParams, requests, submitted }) {
  if (!requests) return { action: 'none' };
  if (hash === '#current-bookings') {
    return { action: 'redirect', to: '/dashboard/customer/current', clearMissing: true };
  }
  if (hash === '#booking-history') {
    return { action: 'redirect', to: '/dashboard/customer/history', clearMissing: true };
  }
  const match = /^#booking-(\d+)$/.exec(hash || '');
  if (!match) {
    return { action: 'none', clearMissing: true };
  }
  const id = Number(match[1]);
  const found = requests.find((request) => request.id === id) ?? (submitted?.id === id ? submitted : null);
  if (!found) {
    return { action: 'missing', id };
  }
  const targetSection = isFinished(found) ? 'history' : 'current';
  if (section !== targetSection) {
    return { action: 'redirect', to: `/dashboard/customer/${targetSection}#booking-${id}`, clearMissing: true };
  }
  if (targetSection === 'current') {
    const filters = parseCurrentFilters(searchParams);
    const { visible } = filterCurrentBookings(requests, filters);
    if (!visible.some((request) => request.id === id)) {
      return { action: 'clear-filters', targetSection, id, keys: CURRENT_PARAM_KEYS };
    }
  } else {
    const filters = parseHistoryFilters(searchParams);
    const { visible } = filterHistoryBookings(requests, filters);
    if (!visible.some((request) => request.id === id)) {
      return { action: 'clear-filters', targetSection, id, keys: HISTORY_PARAM_KEYS };
    }
  }
  return { action: 'focus', id };
}
