import { describe, expect, it } from 'vitest';
import {
  WEEKDAY_WEEKENDS,
  formatAllowedWeekdaysLabel,
  getIsoWeekday,
  normalizeAllowedWeekdays
} from './weekdays';

describe('task weekdays', () => {
  it('uses ISO weekday 7 for Sunday', () => {
    const sunday = new Date(2026, 0, 4, 12, 0, 0, 0);

    expect(getIsoWeekday(sunday)).toBe(7);
    expect(normalizeAllowedWeekdays([7])).toEqual([7]);
    expect(formatAllowedWeekdaysLabel([7])).toBe('Вс');
  });

  it('keeps the weekend preset as Saturday and Sunday', () => {
    expect(WEEKDAY_WEEKENDS).toEqual([6, 7]);
    expect(normalizeAllowedWeekdays(WEEKDAY_WEEKENDS)).toEqual([6, 7]);
    expect(formatAllowedWeekdaysLabel(WEEKDAY_WEEKENDS)).toBe('Выходные');
  });

  it('rejects JavaScript Sunday 0 from persisted allowed weekdays', () => {
    expect(normalizeAllowedWeekdays([0])).toBeUndefined();
  });

  it('normalizes all seven ISO weekdays to unrestricted', () => {
    expect(normalizeAllowedWeekdays([1, 2, 3, 4, 5, 6, 7])).toBeUndefined();
  });
});
