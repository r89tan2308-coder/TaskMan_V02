import { describe, expect, it } from 'vitest';
import { getRetro3DCopy, resolveRetro3DLocale } from './retro3d';

describe('retro3d translations', () => {
  it('uses the same queue names as the main TaskMan interface', () => {
    expect(getRetro3DCopy('ru').queueLabels).toEqual({
      today: 'Сегодня', inbox: 'Входящие', next: 'Далее', backlog: 'Запас'
    });
    expect(getRetro3DCopy('en').queueLabels).toEqual({
      today: 'Today', inbox: 'Inbox', next: 'Next', backlog: 'Backlog'
    });
  });

  it('resolves supported language tags with a Russian fallback', () => {
    expect(resolveRetro3DLocale('en-GB', 'ru-RU')).toBe('en');
    expect(resolveRetro3DLocale('ru', 'en-US')).toBe('ru');
    expect(resolveRetro3DLocale('de-DE', 'fr-FR')).toBe('ru');
  });

  it('keeps runtime, fallback and accessibility copy complete in both locales', () => {
    for (const locale of ['ru', 'en'] as const) {
      const copy = getRetro3DCopy(locale);
      expect(copy.fallback.reason['model-load-error']).toBeTruthy();
      expect(copy.readout.availableXp(5)).toContain('5');
      expect(copy.readout.completed).toBeTruthy();
      expect(copy.a11y.progressValue(1, 2, 50)).toContain('50');
      expect(copy.a11y.taskMenu('Example')).toContain('Example');
      expect(copy.a11y.undoCompletion('Example')).toContain('Example');
    }
  });
});
