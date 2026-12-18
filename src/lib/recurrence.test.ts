import { describe, expect, it } from 'vitest';
import { expandEvent } from './recurrence';
import type { CalendarEvent } from './types';

const base: CalendarEvent = {
  id: 'e', space_id: 's', owner_id: 'o', type: 'personal', title: 't', description: null,
  location: null, url: null, starts_at: '', ends_at: '', all_day: false, timezone: 'UTC',
  recurrence_freq: null, recurrence_interval: 1, recurrence_until: null, recurrence_exdates: [],
  visibility: 'default', version: 1, created_at: '', updated_at: '', updated_by: null,
  event_participants: [], event_access: [], event_reminders: [],
};
const ev = (p: Partial<CalendarEvent>): CalendarEvent => ({ ...base, ...p });
const iso = (o: { start: Date }) => o.start.toISOString();

describe('expandEvent (must match private.event_occurrences in SQL)', () => {
  it('single event overlapping the window', () => {
    const e = ev({ starts_at: '2027-01-10T10:00:00Z', ends_at: '2027-01-10T11:00:00Z' });
    expect(expandEvent(e, new Date('2027-01-10T10:30:00Z'), new Date('2027-01-11'))).toHaveLength(1);
    expect(expandEvent(e, new Date('2027-01-10T11:00:00Z'), new Date('2027-01-11'))).toHaveLength(0);
  });

  it('monthly clamps to month end without drifting', () => {
    const e = ev({ starts_at: '2027-01-31T09:00:00Z', ends_at: '2027-01-31T10:00:00Z', recurrence_freq: 'monthly' });
    expect(expandEvent(e, new Date('2027-01-01'), new Date('2027-05-01')).map(iso)).toEqual([
      '2027-01-31T09:00:00.000Z', '2027-02-28T09:00:00.000Z', '2027-03-31T09:00:00.000Z', '2027-04-30T09:00:00.000Z',
    ]);
  });

  it('daily keeps local wall-clock time across DST', () => {
    const e = ev({ starts_at: '2027-03-20T08:00:00Z', ends_at: '2027-03-20T09:00:00Z', recurrence_freq: 'daily', timezone: 'Europe/Berlin' });
    const occ = expandEvent(e, new Date('2027-03-30'), new Date('2027-04-02'));
    expect(iso(occ[0])).toBe('2027-03-30T07:00:00.000Z');
    expect(expandEvent(e, new Date('2027-03-20'), new Date('2027-04-02'))).toHaveLength(13);
  });

  it('bi-weekly honours until and exclusions', () => {
    const e = ev({
      starts_at: '2027-01-04T08:00:00Z', ends_at: '2027-01-04T09:00:00Z', recurrence_freq: 'weekly',
      recurrence_interval: 2, recurrence_until: '2027-03-01T00:00:00Z', recurrence_exdates: ['2027-01-18T08:00:00Z'],
    });
    expect(expandEvent(e, new Date('2027-01-01'), new Date('2027-12-31')).map(iso)).toEqual([
      '2027-01-04T08:00:00.000Z', '2027-02-01T08:00:00.000Z', '2027-02-15T08:00:00.000Z',
    ]);
  });

  it('jumps far into the future efficiently and exactly', () => {
    const e = ev({ starts_at: '2020-01-01T12:00:00Z', ends_at: '2020-01-01T13:00:00Z', recurrence_freq: 'daily' });
    const occ = expandEvent(e, new Date('2030-06-01T00:00:00Z'), new Date('2030-06-03T00:00:00Z'));
    expect(occ.map(iso)).toEqual(['2030-06-01T12:00:00.000Z', '2030-06-02T12:00:00.000Z']);
  });

  it('includes an occurrence that started before the window but is still running', () => {
    const e = ev({ starts_at: '2027-01-01T22:00:00Z', ends_at: '2027-01-02T02:00:00Z', recurrence_freq: 'weekly' });
    const occ = expandEvent(e, new Date('2027-01-09T00:00:00Z'), new Date('2027-01-10T00:00:00Z'));
    expect(occ.map(iso)).toEqual(['2027-01-08T22:00:00.000Z']);
  });
});
