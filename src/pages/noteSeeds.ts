import type { NoteEntry } from '../db/repositories/notesRepo';
import type { AppLocale } from '../i18n/appLocale';

export const LEGACY_NOTES_BOOTSTRAP_SEEDS: Array<Pick<NoteEntry, 'title' | 'summary' | 'body' | 'rarity'>> = [
  {
    title: 'Inbox идей по приложению',
    summary: 'Собрать в одном месте открытые идеи и проблемы по приложению.',
    body:
      'Собрать в одном месте открытые идеи и проблемы по приложению.\n\nОдин входящий список без реализации, чтобы потом спокойно разобрать и раскидать по bucket.',
    rarity: 'rare'
  }
];

export const NOTES_BOOTSTRAP_SEEDS: Array<Pick<NoteEntry, 'title' | 'summary' | 'body' | 'rarity'>> = [
  {
    title: 'Inbox идей по приложению',
    summary: 'Текущий список продуктовых идей и ближайших улучшений TaskMan.',
    body:
      'Что уже имеет смысл держать в фокусе по приложению:\n\n- Inbox идей: один входящий список идей и проблем по приложению, без немедленной реализации, чтобы потом спокойно разбирать и раскладывать по bucket.\n- Today как execution-first экран: Overdue выше Today, очереди Today / Inbox / Next / Backlog внутри одного экрана, компактный Next preview и вторичная contextual pane на широких экранах.\n- Автологика задач: daily и due today автоматически всплывают в Today; recurring weekly / monthly / yearly тоже поднимаются в Today в день текущего дедлайна; bucket остается home queue и не переписывается автоматически.\n- Next layer: позже можно добавить автоподнятие задач с близким дедлайном в Next как временный слой поверх bucket.\n- Карточки задач: сохранять компактные action buttons, не перегружать карточку CTA и продолжать улучшать wide-grid раскладку.\n- История выполнения: держать под рукой блок Сделано ранее и удобную отмену прошлых выполнений без возврата к длинной простыне completed-задач.\n- Streak: ежедневный стрик уже логичен для daily-задач; следующим шагом можно продумать weekly streak и правила его расчета.\n- Theme polish: handwritten theme нужно держать консистентной для popup/menu/modal и не плодить дублирующиеся override в разных CSS-слоях.\n- Notes как product inbox: использовать Notes как место для продуктовых идей, а позже можно подумать о связке заметок с задачами или проектами.',
    rarity: 'rare'
  }
];

const NOTES_BOOTSTRAP_SEEDS_EN: Array<Pick<NoteEntry, 'title' | 'summary' | 'body' | 'rarity'>> = [
  {
    title: 'App ideas inbox',
    summary: 'Current product ideas and near-term TaskMan improvements.',
    body:
      'Items worth keeping in focus:\n\n- Product idea inbox: one backlog for app ideas and problems before turning them into tasks.\n- Today as an execution-first screen: overdue tasks above today, Today / Inbox / Next / Backlog queues in one place, compact Next preview, and a secondary context pane on wide screens.\n- Task automation: daily and due-today tasks surface in Today automatically; recurring weekly / monthly / yearly tasks surface on their current due date while the bucket remains the home queue.\n- Next layer: later, tasks with close deadlines can temporarily surface in Next without changing their bucket.\n- Task cards: keep compact actions and continue improving the wide layout.\n- Completion history: keep earlier done items and undo actions easy to reach without a long completed-task feed.\n- Streaks: daily streaks make sense for daily tasks; weekly streak rules can come later.\n- Theme polish: keep the handwritten theme consistent across popups, menus, and modals.\n- Notes as product inbox: use Notes for product ideas, with possible links to tasks or projects later.',
    rarity: 'rare'
  }
];

export const noteMatchesSeed = (
  note: Pick<NoteEntry, 'title' | 'body'>,
  seed: Pick<NoteEntry, 'title' | 'body'>
) =>
  note.title.trim() === seed.title.trim() && note.body.trim() === seed.body.trim();

export const getLocalizedNoteDisplay = <T extends Pick<NoteEntry, 'title' | 'body'>>(note: T, locale: AppLocale): T => {
  if (locale === 'ru') return note;
  const seedIndex = NOTES_BOOTSTRAP_SEEDS.findIndex((seed) => noteMatchesSeed(note, seed));
  if (seedIndex >= 0) {
    return { ...note, ...NOTES_BOOTSTRAP_SEEDS_EN[seedIndex] };
  }
  const legacySeedIndex = LEGACY_NOTES_BOOTSTRAP_SEEDS.findIndex((seed) =>
    noteMatchesSeed(note, seed)
  );
  if (legacySeedIndex >= 0) {
    return { ...note, ...NOTES_BOOTSTRAP_SEEDS_EN[legacySeedIndex] };
  }
  return note;
};
