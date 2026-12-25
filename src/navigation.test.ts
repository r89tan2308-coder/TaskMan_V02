import { describe, expect, it } from 'vitest';
import { formatRoute, parseRoute, type AppLocation } from './navigation';
import { searchPreview } from './pages/searchPreview';
import { buildDefaultCharacteristics, buildDefaultSegments, buildDefaultSkills } from './pages/skillDefaults';
import { getLocalizedNoteDisplay, NOTES_BOOTSTRAP_SEEDS } from './pages/noteSeeds';

describe('browser history', () => {
  it.each<AppLocation>([
    { route: 'today' },
    { route: 'manual' },
    { route: 'progress', tab: 'shop' },
    { route: 'progress', tab: 'skills', target: { kind: 'skill', id: 'local/42' } },
    { route: 'notes', target: { kind: 'note', id: 'local/43' } }
  ])('restores $route without including record IDs in the URL', location => {
    const hash = formatRoute(location);
    expect(hash).not.toContain('local/');
    expect(parseRoute(hash, location.target)).toEqual(location);
  });

  it('ignores invalid sections and stale targets from other pages', () => {
    expect(parseRoute('#/unknown').route).toBe('today');
    expect(parseRoute('#/progress/unknown').tab).toBeUndefined();
    expect(parseRoute('#/notes', { kind: 'segment', id: 'test' }).target).toBeUndefined();
    expect(parseRoute('#/progress/analytics', { kind: 'skill', id: 'test' }).target).toBeUndefined();
  });
});

describe('global search', () => {
  it('shows a matching passage deep in a note instead of an unrelated summary', () => {
    const body = 'До '.repeat(200) + 'Пример\nтекста ' + 'после '.repeat(100);
    const preview = searchPreview('  прИмер ', 'Описание', body);
    expect(preview).toContain('Пример текста');
    expect(preview.length).toBeLessThanOrEqual(122);
    expect(preview.startsWith('…') && preview.endsWith('…')).toBe(true);
    expect(searchPreview('заголовок', 'Кратко', body)).toBe('Кратко');
  });

  it('preserves the same record IDs when defaults are translated', () => {
    for (const defaults of [buildDefaultSkills, buildDefaultCharacteristics, buildDefaultSegments]) {
      expect(defaults('ru').map(item => item.id)).toEqual(defaults('en').map(item => item.id));
    }
    const note = { ...NOTES_BOOTSTRAP_SEEDS[0], id: 'local-note' };
    expect(getLocalizedNoteDisplay(note, 'en')).toMatchObject({ id: note.id, title: 'App ideas inbox' });
    const edited = { ...note, body: 'Собственный текст' };
    expect(getLocalizedNoteDisplay(edited, 'en')).toEqual(edited);
  });
});
