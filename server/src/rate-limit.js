// Fixed per-minute request limiters, shared by payments and the public/auth
// routes. One window counter is cleared when the clock minute rolls over, the
// same pattern payments used inline. Over-limit responses are generic 429s so
// callers cannot tell which counter tripped.

function refillWindow(state) {
  const currentMinute = Math.floor(Date.now() / 60_000);
  if (state.minute !== currentMinute) {
    state.minute = currentMinute;
    state.counters.clear();
  }
}

function tooMany(res, message) {
  return res.set('Retry-After', String(60 - (Math.floor(Date.now() / 1000) % 60)))
    .status(429).json({ error: message });
}

export function limitPerMinute(limit, keyOf, message = 'Too many requests. Try again in a moment.') {
  const state = { minute: undefined, counters: new Map() };
  return (req, res, next) => {
    refillWindow(state);
    const key = keyOf(req);
    const count = (state.counters.get(key) ?? 0) + 1;
    if (count > limit) return tooMany(res, message);
    state.counters.set(key, count);
    return next();
  };
}

// Counts only failed attempts (401 by default), so successful sign-ins never
// consume the budget while password guessing is throttled per minute.
export function limitFailedPerMinute(limit, keyOf, message = 'Too many attempts. Try again in a moment.', isFailure = (res) => res.statusCode === 401) {
  const state = { minute: undefined, counters: new Map() };
  return (req, res, next) => {
    refillWindow(state);
    const key = keyOf(req);
    if ((state.counters.get(key) ?? 0) >= limit) return tooMany(res, message);
    res.on('finish', () => {
      if (isFailure(res)) state.counters.set(key, (state.counters.get(key) ?? 0) + 1);
    });
    return next();
  };
}
