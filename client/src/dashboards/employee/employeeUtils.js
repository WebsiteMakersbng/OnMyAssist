// Driver (employee) dashboard subpages, mirrors the customer redesign (spec 0010).
// Pure helpers over the GET /employee/assignments groups
// ({ pending, active, history }), each item { id, status, note, assignedAt,
// respondedAt, request }. Charts and filters derive from the loaded groups,
// exactly like the customer overview derives from /customer/requests.
import {
  clearSectionQueryParams,
  customerGreeting,
  formatMonthOptionLabel,
  kolkataMonthKey,
  PAYMENT_FILTER_OPTIONS,
  PAYMENT_FILTER_VALUES,
  recentKolkataMonths,
  VALID_MONTH_RE
} from '../customer/customerUtils.js';

export {
  clearSectionQueryParams,
  customerGreeting,
  formatMonthOptionLabel,
  kolkataMonthKey,
  PAYMENT_FILTER_OPTIONS,
  recentKolkataMonths,
  VALID_MONTH_RE
};

export const EMPLOYEE_SECTIONS = ['offers', 'current', 'availability', 'history'];

export const EMPLOYEE_ROUTE_META = {
  '': {
    documentTitle: 'Driver dashboard: OnMyAssist',
    title: 'Your assignments',
    intro: 'See new offers, current jobs, and assignment activity at a glance.'
  },
  offers: {
    documentTitle: 'New offers: OnMyAssist',
    title: 'New offers',
    intro: 'Assignments waiting for your answer. Accept or decline each offer.'
  },
  current: {
    documentTitle: 'Current jobs: OnMyAssist',
    title: 'Current jobs',
    intro: 'Jobs you accepted. Start the job, then mark it completed when done.'
  },
  availability: {
    documentTitle: 'Availability: OnMyAssist',
    title: 'Availability',
    intro: 'Go online for the services you are ready to take.'
  },
  history: {
    documentTitle: 'Job history: OnMyAssist',
    title: 'Job history',
    intro: 'Past assignments and your replies, newest first.'
  }
};

export const OUTCOME_LABELS = {
  offers: 'New offers',
  accepted: 'Accepted',
  in_progress: 'In progress',
  completed: 'Completed',
  declined: 'Declined',
  withdrawn: 'Withdrawn'
};

export const ALL_OUTCOMES = ['offers', 'accepted', 'in_progress', 'completed', 'declined', 'withdrawn'];
export const CURRENT_OUTCOMES = ['accepted', 'in_progress'];
export const HISTORY_OUTCOMES = ['completed', 'declined', 'withdrawn'];

// Colour stage per outcome, reusing the shared dispatch palette in admin.css.
export const OUTCOME_STAGE = {
  offers: 'assigned',
  accepted: 'accepted',
  in_progress: 'in_progress',
  completed: 'completed',
  declined: 'new',
  withdrawn: 'cancelled'
};

export const OFFERS_PARAM_KEYS = ['q', 'payment', 'month'];
export const CURRENT_JOB_PARAM_KEYS = ['q', 'status', 'payment', 'month'];
export const HISTORY_JOB_PARAM_KEYS = ['q', 'status', 'month'];

// Group-aware outcome, matching the server grouping in loadEmployeeAssignments:
// pending offers, accepted/in-progress current jobs, and past assignments
// (completed trips, offers the driver declined, offers withdrawn by dispatch).
export function outcomeOf(item) {
  if (!item) return 'withdrawn';
  if (item.group === 'pending') return 'offers';
  if (item.group === 'active') {
    return item.request?.status === 'in_progress' ? 'in_progress' : 'accepted';
  }
  if (item.request?.status === 'completed') return 'completed';
  if (item.status === 'declined') return 'declined';
  return 'withdrawn';
}

export function flattenAssignments(data) {
  if (!data) return null;
  return [
    ...(data.pending ?? []).map((item) => ({ ...item, group: 'pending' })),
    ...(data.active ?? []).map((item) => ({ ...item, group: 'active' })),
    ...(data.history ?? []).map((item) => ({ ...item, group: 'history' }))
  ];
}

function outcomeTargetPath(outcome) {
  if (outcome === 'offers') return '/dashboard/employee/offers';
  if (CURRENT_OUTCOMES.includes(outcome)) return '/dashboard/employee/current';
  return '/dashboard/employee/history';
}

export function buildOutcomeDonutData(data) {
  const all = flattenAssignments(data) ?? [];
  const total = all.length;
  const counts = Object.fromEntries(ALL_OUTCOMES.map((outcome) => [outcome, 0]));
  for (const item of all) counts[outcomeOf(item)] += 1;
  const slices = ALL_OUTCOMES.map((outcome) => {
    const count = counts[outcome];
    const share = total > 0 ? Math.round((count / total) * 100) : 0;
    const base = outcomeTargetPath(outcome);
    const to = outcome === 'offers' ? base : `${base}?status=${outcome}`;
    return { outcome, label: OUTCOME_LABELS[outcome], count, share, to, stage: OUTCOME_STAGE[outcome] };
  });
  return { total, slices };
}

export function buildMonthlyAssignmentData(data, now = new Date()) {
  const all = flattenAssignments(data) ?? [];
  const windowMonths = recentKolkataMonths(now, 6);
  const byMonth = new Map(
    windowMonths.map((entry) => [
      entry.key,
      { ...entry, offers: 0, current: 0, completed: 0, closed: 0, open: 0, finished: 0, total: 0 }
    ])
  );
  for (const item of all) {
    const bucket = byMonth.get(kolkataMonthKey(item.assignedAt));
    if (!bucket) continue;
    const outcome = outcomeOf(item);
    if (outcome === 'offers') bucket.offers += 1;
    else if (outcome === 'accepted' || outcome === 'in_progress') bucket.current += 1;
    else if (outcome === 'completed') bucket.completed += 1;
    else bucket.closed += 1;
    bucket.total += 1;
  }
  const months = windowMonths.map(({ key }) => {
    const bucket = byMonth.get(key);
    bucket.open = bucket.offers + bucket.current;
    bucket.finished = bucket.completed + bucket.closed;
    const to = bucket.finished > 0
      ? `/dashboard/employee/history?month=${key}`
      : bucket.current > 0
        ? `/dashboard/employee/current?month=${key}`
        : bucket.offers > 0
          ? `/dashboard/employee/offers?month=${key}`
          : `/dashboard/employee/history?month=${key}`;
    return {
      ...bucket,
      to,
      offersTo: bucket.offers > 0 ? `/dashboard/employee/offers?month=${key}` : null,
      currentTo: bucket.current > 0 ? `/dashboard/employee/current?month=${key}` : null
    };
  });
  const maxCount = Math.max(1, ...months.map((entry) => entry.total));
  const inWindowTotal = months.reduce((sum, entry) => sum + entry.total, 0);
  return {
    months,
    maxCount,
    inWindowTotal,
    hasOlderAssignmentsOnly: all.length > 0 && inWindowTotal === 0
  };
}

export function summarizeEmployeeOverview(data, services) {
  const all = flattenAssignments(data);
  const pending = data?.pending ?? null;
  const active = data?.active ?? null;
  const history = data?.history ?? null;
  return {
    firstPending: pending?.[0] ?? null,
    pendingCount: pending?.length ?? null,
    currentCount: active?.length ?? null,
    inProgressCount: active
      ? active.filter((item) => item.request?.status === 'in_progress').length
      : null,
    acceptedCount: active
      ? active.filter((item) => item.request?.status !== 'in_progress').length
      : null,
    historyCount: history?.length ?? null,
    completedCount: all ? all.filter((item) => outcomeOf(item) === 'completed').length : null,
    closedCount: all
      ? all.filter((item) => outcomeOf(item) === 'declined' || outcomeOf(item) === 'withdrawn').length
      : null,
    totalAssignments: all?.length ?? null,
    servicesCount: services?.length ?? null,
    onlineCount: services ? services.filter((service) => service.isOnline).length : null
  };
}

function asSearchParams(searchParams) {
  if (searchParams instanceof URLSearchParams) return searchParams;
  return new URLSearchParams(searchParams || '');
}

function parseMonth(params) {
  const monthRaw = params.get('month') ?? '';
  return VALID_MONTH_RE.test(monthRaw) ? monthRaw : '';
}

export function parseOffersFilters(searchParams) {
  const params = asSearchParams(searchParams);
  const qRaw = params.get('q') ?? '';
  const paymentRaw = params.get('payment') ?? '';
  const payment = PAYMENT_FILTER_VALUES.includes(paymentRaw) ? paymentRaw : '';
  const month = parseMonth(params);
  return {
    qRaw,
    q: qRaw.trim(),
    payment,
    month,
    hasActiveFilters: Boolean(qRaw.trim() || payment || month)
  };
}

export function parseCurrentJobFilters(searchParams) {
  const params = asSearchParams(searchParams);
  const qRaw = params.get('q') ?? '';
  const statusRaw = params.get('status') ?? '';
  const paymentRaw = params.get('payment') ?? '';
  const status = CURRENT_OUTCOMES.includes(statusRaw) ? statusRaw : '';
  const payment = PAYMENT_FILTER_VALUES.includes(paymentRaw) ? paymentRaw : '';
  const month = parseMonth(params);
  return {
    qRaw,
    q: qRaw.trim(),
    status,
    payment,
    month,
    hasActiveFilters: Boolean(qRaw.trim() || status || payment || month)
  };
}

export function parseHistoryJobFilters(searchParams) {
  const params = asSearchParams(searchParams);
  const qRaw = params.get('q') ?? '';
  const statusRaw = params.get('status') ?? '';
  const status = HISTORY_OUTCOMES.includes(statusRaw) ? statusRaw : '';
  const month = parseMonth(params);
  return {
    qRaw,
    q: qRaw.trim(),
    status,
    month,
    hasActiveFilters: Boolean(qRaw.trim() || status || month)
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

export function assignmentMatchesQuery(item, q) {
  if (!q) return true;
  const needle = q.toLowerCase();
  const request = item?.request ?? {};
  const trip = request.driverBookingSnapshot?.trip;
  const candidates = [
    request.reference,
    request.serviceName,
    request.area?.name,
    request.customer?.displayName,
    request.customer?.username,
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
    item?.note
  ];
  return candidates.some((value) => typeof value === 'string' && value.toLowerCase().includes(needle));
}

function inMonth(item, month) {
  return !month || kolkataMonthKey(item.assignedAt) === month;
}

export function filterOffers(pending, filters) {
  const list = (pending ?? []).map((item) => ({ ...item, group: 'pending' }));
  const visible = list.filter((item) => {
    if (filters.q && !assignmentMatchesQuery(item, filters.q)) return false;
    if (filters.payment && item.request?.paymentStatus !== filters.payment) return false;
    if (!inMonth(item, filters.month)) return false;
    return true;
  });
  return { pending: list, visible };
}

export function filterCurrentJobs(active, filters) {
  const list = (active ?? []).map((item) => ({ ...item, group: 'active' }));
  const preStatus = list.filter((item) => {
    if (filters.q && !assignmentMatchesQuery(item, filters.q)) return false;
    if (filters.payment && item.request?.paymentStatus !== filters.payment) return false;
    if (!inMonth(item, filters.month)) return false;
    return true;
  });
  const counts = { all: preStatus.length, accepted: 0, in_progress: 0 };
  for (const item of preStatus) {
    const outcome = outcomeOf(item);
    if (outcome === 'accepted' || outcome === 'in_progress') counts[outcome] += 1;
  }
  const visible = filters.status
    ? preStatus.filter((item) => outcomeOf(item) === filters.status)
    : preStatus;
  return { active: list, preStatus, counts, visible };
}

export function historyMonthOptions(historyItems, selectedMonth = '') {
  const keys = new Set();
  for (const item of historyItems ?? []) {
    const key = kolkataMonthKey(item.assignedAt);
    if (VALID_MONTH_RE.test(key)) keys.add(key);
  }
  if (VALID_MONTH_RE.test(selectedMonth)) keys.add(selectedMonth);
  return [...keys]
    .sort((left, right) => right.localeCompare(left))
    .map((key) => ({ value: key, label: formatMonthOptionLabel(key) }));
}

export function countAssignmentsInMonth(data, month, groups) {
  if (!month) return 0;
  const all = flattenAssignments(data) ?? [];
  return all.filter((item) => groups.includes(item.group) && kolkataMonthKey(item.assignedAt) === month).length;
}

export function filterJobHistory(data, filters) {
  const history = (data?.history ?? []).map((item) => ({ ...item, group: 'history' }));
  const preStatus = history.filter((item) => {
    if (filters.q && !assignmentMatchesQuery(item, filters.q)) return false;
    if (!inMonth(item, filters.month)) return false;
    return true;
  });
  const counts = { all: preStatus.length, completed: 0, declined: 0, withdrawn: 0 };
  for (const item of preStatus) counts[outcomeOf(item)] += 1;
  const visible = filters.status
    ? preStatus.filter((item) => outcomeOf(item) === filters.status)
    : preStatus;
  return {
    history,
    preStatus,
    counts,
    visible,
    monthOptions: historyMonthOptions(history, filters.month),
    openInSelectedMonth: filters.month ? countAssignmentsInMonth(data, filters.month, ['pending', 'active']) : 0
  };
}

const LEGACY_SECTION_HASHES = {
  '#job-offers': 'offers',
  '#current-jobs': 'current',
  '#availability': 'availability',
  '#job-history': 'history'
};

// One-shot reconciliation of legacy single-page hashes, mirroring
// reconcileCustomerHash: section hashes redirect to their subpage, and
// #offer-<assignmentId> / #job-<assignmentId> deep links focus the card on
// its owning subpage (clearing filters that hide it) or report it missing.
export function reconcileEmployeeHash({ hash, section, searchParams, data }) {
  if (!data) return { action: 'none' };
  const legacySection = LEGACY_SECTION_HASHES[hash];
  if (legacySection) {
    return { action: 'redirect', to: `/dashboard/employee/${legacySection}`, clearMissing: true };
  }
  const match = /^#(offer|job)-(\d+)$/.exec(hash || '');
  if (!match) return { action: 'none', clearMissing: true };
  const [, kind, rawId] = match;
  const id = Number(rawId);
  const group = kind === 'offer' ? 'pending' : 'active';
  const targetSection = kind === 'offer' ? 'offers' : 'current';
  const found = (data[group] ?? []).some((item) => item.id === id);
  if (!found) return { action: 'missing', kind, id };
  if (section !== targetSection) {
    return { action: 'redirect', to: `/dashboard/employee/${targetSection}#${kind}-${id}`, clearMissing: true };
  }
  const filters = targetSection === 'offers'
    ? parseOffersFilters(searchParams)
    : parseCurrentJobFilters(searchParams);
  const { visible } = targetSection === 'offers'
    ? filterOffers(data.pending, filters)
    : filterCurrentJobs(data.active, filters);
  if (!visible.some((item) => item.id === id)) {
    return {
      action: 'clear-filters',
      targetSection,
      kind,
      id,
      keys: targetSection === 'offers' ? OFFERS_PARAM_KEYS : CURRENT_JOB_PARAM_KEYS
    };
  }
  return { action: 'focus', kind, id };
}
