require('./helpers/bootstrap');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const analytics = require('../src/utils/analytics');

describe('fillDailySeries', () => {
  test('expands sparse rows to one entry per day with zero-filled gaps', () => {
    const series = analytics.fillDailySeries(
      [
        { date: '2026-12-22', member_count: 100, messages_count: 5, commands_count: 2, joins: 3, leaves: 1 },
        { date: '2026-12-24', member_count: 104, messages_count: 7, commands_count: 1, joins: 2, leaves: 0 },
      ],
      4,
      '2026-12-24',
    );
    assert.deepEqual(
      series.map((d) => d.date),
      ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'],
    );
    assert.equal(series[0].messages_count, 0);
    assert.equal(series[0].member_count, null, 'no snapshot before the first known day');
    assert.equal(series[2].member_count, 100, 'gap day carries the last known count');
    assert.equal(series[2].memberCountKnown, false);
    assert.equal(series[3].member_count, 104);
    assert.equal(series[3].memberCountKnown, true);
  });

  test('member_count 0 means no snapshot, not an empty guild', () => {
    const series = analytics.fillDailySeries(
      [
        { date: '2026-12-23', member_count: 50 },
        { date: '2026-12-24', member_count: 0, joins: 4 },
      ],
      2,
      '2026-12-24',
    );
    assert.equal(series[1].member_count, 50);
    assert.equal(series[1].memberCountKnown, false);
    assert.equal(series[1].joins, 4);
  });

  test('accepts Date objects and string counts from mysql2', () => {
    const series = analytics.fillDailySeries(
      [{ date: new Date(2026, 11, 24), member_count: '42', messages_count: '9' }],
      1,
      '2026-12-24',
    );
    assert.equal(series[0].member_count, 42);
    assert.equal(series[0].messages_count, 9);
  });

  test('empty input is an all-zero series (graceful empty state)', () => {
    const series = analytics.fillDailySeries([], 7, '2026-12-24');
    assert.equal(series.length, 7);
    assert.ok(series.every((d) => d.messages_count === 0 && d.member_count === null));
  });
});

describe('summarizeDaily', () => {
  test('totals, net growth, member change, peaks and averages', () => {
    const series = analytics.fillDailySeries(
      [
        { date: '2026-12-23', member_count: 100, messages_count: 10, commands_count: 4, joins: 5, leaves: 2 },
        { date: '2026-12-24', member_count: 103, messages_count: 30, commands_count: 6, joins: 1, leaves: 1 },
      ],
      2,
      '2026-12-24',
    );
    const s = analytics.summarizeDaily(series);
    assert.equal(s.joins, 6);
    assert.equal(s.leaves, 3);
    assert.equal(s.net, 3);
    assert.equal(s.messages, 40);
    assert.equal(s.commands, 10);
    assert.equal(s.avgMessagesPerDay, 20);
    assert.equal(s.memberStart, 100);
    assert.equal(s.memberEnd, 103);
    assert.equal(s.memberChange, 3);
    assert.equal(s.peakMessagesDay.date, '2026-12-24');
    assert.equal(s.hasData, true);
  });

  test('all-zero series reports hasData false and no peaks', () => {
    const s = analytics.summarizeDaily(analytics.fillDailySeries([], 30, '2026-12-24'));
    assert.equal(s.hasData, false);
    assert.equal(s.peakMessagesDay, null);
    assert.equal(s.memberEnd, null);
    assert.equal(s.memberChange, null);
  });
});

describe('mergeChannelActivity', () => {
  test('merges message and command counts per channel, ranked by total', () => {
    const merged = analytics.mergeChannelActivity(
      [
        { channel_id: 'a', messages: 10 },
        { channel_id: 'b', messages: 3 },
      ],
      [
        { channel_id: 'a', uses: 2 },
        { channel_id: 'c', uses: 20 },
      ],
      10,
    );
    assert.deepEqual(
      merged.map((c) => c.channel_id),
      ['c', 'a', 'b'],
    );
    assert.deepEqual(merged[1], { channel_id: 'a', messages: 10, commands: 2, total: 12 });
  });

  test('either side may be empty; zero-activity channels drop out', () => {
    assert.deepEqual(analytics.mergeChannelActivity([], [{ channel_id: 'x', uses: 1 }]).length, 1);
    assert.deepEqual(analytics.mergeChannelActivity([{ channel_id: 'x', messages: 0 }], []), []);
    assert.deepEqual(analytics.mergeChannelActivity(null, null), []);
  });

  test('limit is honoured', () => {
    const rows = Array.from({ length: 15 }, (_, i) => ({ channel_id: String(i), messages: i + 1 }));
    assert.equal(analytics.mergeChannelActivity(rows, [], 10).length, 10);
  });
});

describe('SVG chart geometry', () => {
  test('line points scale to the box and skip unknown (null) days', () => {
    const chart = analytics.svgLine([null, 10, 20], { width: 100, height: 50, padding: 0 });
    assert.equal(chart.dots.length, 2);
    assert.equal(chart.dots[0].index, 1);
    assert.equal(chart.min, 10);
    assert.equal(chart.max, 20);
    assert.equal(chart.dots[1].y, 0, 'max value touches the top');
    assert.equal(chart.dots[0].y, 50, 'min value touches the bottom');
    assert.match(chart.points, /^\d/);
  });

  test('flat and empty lines do not divide by zero', () => {
    const flat = analytics.svgLine([5, 5, 5]);
    assert.equal(flat.dots.length, 3);
    assert.ok(flat.dots.every((d) => Number.isFinite(d.y)));
    assert.deepEqual(analytics.svgLine([null, null]).dots, []);
    assert.deepEqual(analytics.svgLine([]).points, '');
  });

  test('grouped bars share one scale and zero days render height 0', () => {
    const { groups, max } = analytics.svgBarGroups(
      [
        [10, 0],
        [5, 20],
      ],
      { width: 100, height: 50, padding: 0 },
    );
    assert.equal(max, 20);
    assert.equal(groups[0][0].height, 25);
    assert.equal(groups[0][1].height, 0);
    assert.equal(groups[1][1].height, 50);
    assert.ok(groups[0][0].x < groups[1][0].x, 'second series sits right of the first in each group');
  });

  test('default geometry keeps dots, bars and tick labels inside the viewBox', () => {
    for (const days of [7, 30, 90]) {
      const values = Array.from({ length: days }, (_, i) => (i * 137) % 5000);
      const line = analytics.svgLine(values);
      for (const d of line.dots) {
        assert.ok(d.x - 2.5 >= 0 && d.x + 2.5 <= 720, `dot x in bounds (${days}d)`);
        assert.ok(d.y - 2.5 >= 0 && d.y + 2.5 <= 180, `dot y in bounds (${days}d)`);
      }
      assert.ok(line.plot.left >= 40, 'left gutter reserved for tick labels');
      assert.ok(180 - line.plot.bottom >= 20, 'bottom gutter reserved for date labels');
      const bars = analytics.svgBarGroups([values, values.map((v) => v / 2)], { height: 120 });
      for (const bar of bars.groups.flat()) {
        assert.ok(bar.x >= bars.plot.left && bar.x + bar.width <= bars.plot.right + 0.1);
        assert.ok(bar.y >= bars.plot.top && bar.y + bar.height <= bars.plot.bottom + 0.1);
      }
      for (const t of [...line.ticks, ...bars.ticks]) {
        assert.ok(t.y >= 0 && t.y <= 180);
        assert.ok(t.label.length <= 6, `tick label stays short: ${t.label}`);
      }
    }
  });

  test('tick labels compact big counts', () => {
    assert.equal(analytics.chartTickLabel(950), '950');
    assert.equal(analytics.chartTickLabel(12345), '12.3k');
    assert.equal(analytics.chartTickLabel(3400000), '3.4M');
  });

  test('all-zero bars stay flat instead of NaN', () => {
    const { groups, max } = analytics.svgBarGroups([
      [0, 0],
      [0, 0],
    ]);
    assert.equal(max, 0);
    assert.ok(groups.flat().every((b) => b.height === 0 && Number.isFinite(b.y)));
  });
});

describe('message counter batching', () => {
  test('recordMessage accumulates in memory; a disabled DB keeps the counts for retry', async () => {
    const before = analytics.pendingCounterCount();
    analytics.recordMessage('guild-1', 'chan-1', new Date('2026-12-24T10:00:00Z'));
    analytics.recordMessage('guild-1', 'chan-1', new Date('2026-12-24T10:01:00Z'));
    analytics.recordMessage('guild-1', null, new Date('2026-12-24T10:02:00Z'));
    analytics.recordMessage(null, 'chan-1');
    assert.equal(analytics.pendingCounterCount(), before + 3);
    // No initDatabase() in tests: flush must not drop the counts.
    const result = await analytics.flushCounters();
    assert.equal(result.flushed, 0);
    assert.equal(result.pending, before + 3);
    assert.equal(analytics.pendingCounterCount(), before + 3);
  });

  test('clampDays only allows the dashboard ranges', () => {
    assert.equal(analytics.clampDays(7), 7);
    assert.equal(analytics.clampDays('90'), 90);
    assert.equal(analytics.clampDays(14), 30);
    assert.equal(analytics.clampDays(undefined), 30);
    assert.equal(analytics.clampDays('junk'), 30);
  });
});
