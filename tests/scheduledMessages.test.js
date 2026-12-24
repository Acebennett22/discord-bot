require('./helpers/bootstrap');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
  isValidTimeZone,
  zonedTimeToUtc,
  nextRunAfter,
  missedRunDecision,
  validateScheduledInput,
  localDateTime,
  MISSED_RECURRING_MS,
  MISSED_ONCE_MS,
} = require('../src/utils/scheduledMessages');

const NY = 'America/New_York';
const wall = (year, month, day, hour, minute = 0) => ({ year, month, day, hour, minute, second: 0 });

describe('zonedTimeToUtc', () => {
  test('standard vs daylight offset (America/New_York 09:00)', () => {
    assert.equal(zonedTimeToUtc(wall(2026, 1, 15, 9), NY).toISOString(), '2026-01-15T14:00:00.000Z');
    assert.equal(zonedTimeToUtc(wall(2026, 7, 15, 9), NY).toISOString(), '2026-07-15T13:00:00.000Z');
  });

  test('half-hour and southern-hemisphere zones', () => {
    assert.equal(zonedTimeToUtc(wall(2026, 1, 15, 9), 'Asia/Kolkata').toISOString(), '2026-01-15T03:30:00.000Z');
    // Sydney is on daylight time (UTC+11) in January.
    assert.equal(zonedTimeToUtc(wall(2026, 1, 15, 9), 'Australia/Sydney').toISOString(), '2026-01-14T22:00:00.000Z');
    assert.equal(zonedTimeToUtc(wall(2026, 7, 15, 9), 'Australia/Sydney').toISOString(), '2026-07-14T23:00:00.000Z');
  });

  test('DST spring-forward gap shifts forward past the missing hour', () => {
    // 2026-03-08 02:30 does not exist in New York (clocks jump 02:00 -> 03:00).
    const utc = zonedTimeToUtc(wall(2026, 3, 8, 2, 30), NY);
    assert.equal(utc.toISOString(), '2026-03-08T07:30:00.000Z'); // 03:30 EDT
    assert.deepEqual(localDateTime(utc, NY), { date: '2026-03-08', time: '03:30' });
  });

  test('DST fall-back fold picks the first occurrence', () => {
    // 2026-11-01 01:30 happens twice in New York; first is EDT (UTC-4).
    const utc = zonedTimeToUtc(wall(2026, 11, 1, 1, 30), NY);
    assert.equal(utc.toISOString(), '2026-11-01T05:30:00.000Z');
    assert.deepEqual(localDateTime(utc, NY), { date: '2026-11-01', time: '01:30' });
  });

  test('UTC is identity; invalid zones are rejected', () => {
    assert.equal(zonedTimeToUtc(wall(2026, 5, 1, 12), 'UTC').toISOString(), '2026-05-01T12:00:00.000Z');
    assert.equal(isValidTimeZone('America/New_York'), true);
    assert.equal(isValidTimeZone('UTC'), true);
    assert.equal(isValidTimeZone('Not/AZone'), false);
    assert.equal(isValidTimeZone(''), false);
    assert.equal(isValidTimeZone(null), false);
  });
});

describe('nextRunAfter', () => {
  test('daily preserves wall time across spring forward (23h day)', () => {
    const anchor = new Date('2026-03-07T14:00:00Z'); // Sat 09:00 EST
    const next = nextRunAfter({ recurrence: 'daily', timezone: NY, anchor }, anchor);
    assert.equal(next.toISOString(), '2026-03-08T13:00:00.000Z'); // Sun 09:00 EDT
  });

  test('daily preserves wall time across fall back (25h day)', () => {
    const anchor = new Date('2026-10-31T13:00:00Z'); // Sat 09:00 EDT
    const next = nextRunAfter({ recurrence: 'daily', timezone: NY, anchor }, anchor);
    assert.equal(next.toISOString(), '2026-11-01T14:00:00.000Z'); // Sun 09:00 EST
  });

  test('daily 02:30 on gap day shifts to 03:30, next day back to 02:30', () => {
    const anchor = zonedTimeToUtc(wall(2026, 3, 7, 2, 30), NY);
    const gapDay = nextRunAfter({ recurrence: 'daily', timezone: NY, anchor }, anchor);
    assert.deepEqual(localDateTime(gapDay, NY), { date: '2026-03-08', time: '03:30' });
    // The scheduler anchors on send_at (the shifted 03:30 gap-day run)
    // but passes the stored local_time, which restores 02:30 next day
    // instead of drifting the schedule to 03:30 forever.
    const dayAfter = nextRunAfter(
      { recurrence: 'daily', timezone: NY, anchor: gapDay, localTime: '02:30' },
      gapDay,
    );
    assert.deepEqual(localDateTime(dayAfter, NY), { date: '2026-03-09', time: '02:30' });
  });

  test('weekly keeps the local weekday, skipping missed weeks in one step', () => {
    const anchor = new Date('2026-01-05T09:00:00Z'); // Monday 09:00 London
    const next = nextRunAfter(
      { recurrence: 'weekly', timezone: 'Europe/London', anchor },
      new Date('2026-01-20T00:00:00Z'), // Tuesday, two Mondays missed
    );
    assert.equal(next.toISOString(), '2026-01-26T09:00:00.000Z'); // next Monday
  });

  test('strictly after `from`: an exact occurrence rolls to the next period', () => {
    const anchor = new Date('2026-01-15T14:00:00Z');
    assert.equal(
      nextRunAfter({ recurrence: 'daily', timezone: NY, anchor }, new Date('2026-01-15T13:59:00Z')).toISOString(),
      '2026-01-15T14:00:00.000Z',
    );
    assert.equal(
      nextRunAfter({ recurrence: 'daily', timezone: NY, anchor }, anchor).toISOString(),
      '2026-01-16T14:00:00.000Z',
    );
    assert.equal(nextRunAfter({ recurrence: 'once', timezone: NY, anchor }, anchor), null);
  });

  test('long backlog advances in one call, never one step per missed run', () => {
    const anchor = new Date('2026-01-01T14:00:00Z'); // daily 09:00 NY
    const next = nextRunAfter(
      { recurrence: 'daily', timezone: NY, anchor },
      new Date('2026-06-15T12:00:00Z'), // ~5.5 months later, 08:00 EDT
    );
    assert.equal(next.toISOString(), '2026-06-15T13:00:00.000Z'); // today 09:00 EDT
  });
});

describe('missedRunDecision', () => {
  const now = new Date('2026-01-15T12:00:00Z');
  const row = (recurrence, overdueMs) => ({ recurrence, send_at: new Date(now.getTime() - overdueMs) });

  test('recently missed sends once; stale skips (no burst)', () => {
    assert.equal(missedRunDecision(row('daily', 60_000), now), 'send');
    assert.equal(missedRunDecision(row('daily', MISSED_RECURRING_MS), now), 'send');
    assert.equal(missedRunDecision(row('daily', MISSED_RECURRING_MS + 1), now), 'skip');
    assert.equal(missedRunDecision(row('weekly', MISSED_RECURRING_MS + 1), now), 'skip');
    assert.equal(missedRunDecision(row('once', MISSED_RECURRING_MS + 1), now), 'send');
    assert.equal(missedRunDecision(row('once', MISSED_ONCE_MS + 1), now), 'skip');
    // Legacy rows without a recurrence column read as one-offs.
    assert.equal(missedRunDecision({ send_at: new Date(now.getTime() - MISSED_ONCE_MS - 1) }, now), 'skip');
  });
});

describe('validateScheduledInput', () => {
  const now = new Date('2026-01-15T12:00:00Z');
  const base = {
    channelId: '123456789012345678',
    content: 'Hello server',
    recurrence: 'once',
    timezone: NY,
    date: '2026-01-16',
    time: '09:00',
  };

  test('valid one-off converts local wall time to UTC', () => {
    const result = validateScheduledInput(base, { now });
    assert.equal(result.ok, true);
    assert.equal(result.value.sendAt.toISOString(), '2026-01-16T14:00:00.000Z');
    assert.equal(result.value.embedJson, null);
    assert.equal(result.value.content, 'Hello server');
  });

  test('embed-only announcement with color', () => {
    const result = validateScheduledInput(
      { ...base, content: '', embedTitle: 'News', embedDescription: 'Big update', embedColor: '#ff0000' },
      { now },
    );
    assert.equal(result.ok, true);
    assert.equal(result.value.content, null);
    assert.deepEqual(JSON.parse(result.value.embedJson), { title: 'News', description: 'Big update', color: 0xff0000 });
  });

  test('recurring first run in the past rolls forward; one-off errors', () => {
    const daily = validateScheduledInput(
      { ...base, recurrence: 'daily', date: '2026-01-15', time: '06:00' }, // 06:00 EST = 11:00Z, past
      { now },
    );
    assert.equal(daily.ok, true);
    assert.equal(daily.value.sendAt.toISOString(), '2026-01-16T11:00:00.000Z');

    const once = validateScheduledInput({ ...base, date: '2026-01-15', time: '06:00' }, { now });
    assert.equal(once.ok, false);
    assert.match(once.error, /past/);
  });

  test('rejects bad channel, empty message, bad color, bad timezone, bad date', () => {
    assert.equal(validateScheduledInput({ ...base, channelId: 'nope' }, { now }).ok, false);
    assert.equal(validateScheduledInput({ ...base, content: '  ' }, { now }).ok, false);
    assert.equal(validateScheduledInput({ ...base, embedTitle: 'T', embedColor: 'red' }, { now }).ok, false);
    assert.equal(validateScheduledInput({ ...base, timezone: 'Mars/Olympus' }, { now }).ok, false);
    assert.equal(validateScheduledInput({ ...base, date: '2026-02-31' }, { now }).ok, false);
    assert.equal(validateScheduledInput({ ...base, recurrence: 'hourly' }, { now }).ok, false);
    assert.equal(validateScheduledInput({ ...base, content: 'x'.repeat(2001) }, { now }).ok, false);
  });
});
