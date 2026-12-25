import type {
  Retro3DAriaLabels,
  Retro3DFallbackReason,
  Retro3DQueue,
  Retro3DRoute
} from '../features/retro3d/types';

export type Retro3DLocale = 'ru' | 'en';

export interface Retro3DCopy {
  locale: Retro3DLocale;
  fallback: {
    reason: Record<Retro3DFallbackReason, string>;
  };
  readout: {
    availableXp: (value: number) => string;
    completed: string;
  };
  queueLabels: Record<Retro3DQueue, string>;
  routeLabels: Record<Retro3DRoute, string>;
  a11y: Retro3DAriaLabels & {
    actions: string;
    completedSuffix: string;
    taskMenu: (title: string) => string;
    undoCompletion: (title: string) => string;
  };
}

export const retro3DTranslations = {
  ru: {
    locale: 'ru',
    fallback: {
      reason: {
        'checking-capability': 'Проверяем поддержку 3D.',
        'no-webgl': 'WebGL 2 недоступен в этом браузере.',
        'reduced-data': 'Включён режим экономии трафика.',
        'low-memory': 'Устройство использует облегчённый режим.',
        'low-cpu': 'Устройство использует облегчённый режим.',
        'context-lost': 'Графический контекст был потерян.',
        'sustained-low-fps': 'Устройство использует облегчённый режим.',
        'model-load-error': 'Не удалось загрузить оптимизированную 3D-сцену.',
        manual: '3D-режим отключён.'
      }
    },
    readout: {
      availableXp: (value: number) => `${value} XP доступно`,
      completed: 'Выполнено'
    },
    queueLabels: {
      inbox: 'Входящие',
      today: 'Сегодня',
      next: 'Далее',
      backlog: 'Запас'
    },
    routeLabels: {
      today: 'Сегодня',
      projects: 'Проекты',
      progress: 'Прогресс',
      calendar: 'Календарь',
      notes: 'Заметки',
      settings: 'Настройки'
    },
    a11y: {
      region: 'Интерактивная 3D-панель экрана «Сегодня»',
      navigation: 'Навигация',
      queues: 'Очереди задач',
      tasks: 'Задачи',
      dayProgress: 'Ход дня',
      reward: 'Открыть награды',
      createTask: 'Создать задачу',
      filters: 'Открыть фильтры',
      openNext: 'Открыть очередь «Далее»',
      completeTask: (title: string) => `Выполнить задачу «${title}»`,
      taskMenu: (title: string) => `Действия с задачей «${title}»`,
      undoCompletion: (title: string) => `Отменить выполнение задачи «${title}»`,
      selectTask: (title: string) => `Открыть задачу «${title}»`,
      progressValue: (completed: number, total: number, percent: number) =>
        `Выполнено ${completed} из ${total}, ${percent}% дня`,
      actions: 'Действия',
      completedSuffix: 'выполнено'
    }
  },
  en: {
    locale: 'en',
    fallback: {
      reason: {
        'checking-capability': 'Checking 3D support.',
        'no-webgl': 'WebGL 2 is unavailable in this browser.',
        'reduced-data': 'Data Saver mode is enabled.',
        'low-memory': 'This device is using lightweight mode.',
        'low-cpu': 'This device is using lightweight mode.',
        'context-lost': 'The graphics context was lost.',
        'sustained-low-fps': 'This device is using lightweight mode.',
        'model-load-error': 'The optimized 3D scene could not be loaded.',
        manual: '3D mode is disabled.'
      }
    },
    readout: {
      availableXp: (value: number) => `${value} XP available`,
      completed: 'Completed'
    },
    queueLabels: {
      inbox: 'Inbox',
      today: 'Today',
      next: 'Next',
      backlog: 'Backlog'
    },
    routeLabels: {
      today: 'Today',
      projects: 'Projects',
      progress: 'Progress',
      calendar: 'Calendar',
      notes: 'Notes',
      settings: 'Settings'
    },
    a11y: {
      region: 'Interactive 3D Today screen console',
      navigation: 'Navigation',
      queues: 'Task queues',
      tasks: 'Tasks',
      dayProgress: 'Day progress',
      reward: 'Open rewards',
      createTask: 'Create task',
      filters: 'Open filters',
      openNext: 'Open the Next queue',
      completeTask: (title: string) => `Complete task “${title}”`,
      taskMenu: (title: string) => `Actions for task “${title}”`,
      undoCompletion: (title: string) => `Undo completion of task “${title}”`,
      selectTask: (title: string) => `Open task “${title}”`,
      progressValue: (completed: number, total: number, percent: number) =>
        `${completed} of ${total} complete, ${percent}% of day`,
      actions: 'Actions',
      completedSuffix: 'completed'
    }
  }
} as const satisfies Record<Retro3DLocale, Retro3DCopy>;

export function resolveRetro3DLocale(
  documentLanguage?: string,
  navigatorLanguage?: string
): Retro3DLocale {
  const resolvedDocumentLanguage =
    documentLanguage ??
    (typeof document !== 'undefined' ? document.documentElement.lang : '');
  const resolvedNavigatorLanguage =
    navigatorLanguage ?? (typeof navigator !== 'undefined' ? navigator.language : '');

  for (const language of [resolvedDocumentLanguage, resolvedNavigatorLanguage]) {
    const normalized = language.trim().toLowerCase();
    if (normalized === 'ru' || normalized.startsWith('ru-')) return 'ru';
    if (normalized === 'en' || normalized.startsWith('en-')) return 'en';
  }

  return 'ru';
}

export function getRetro3DCopy(locale?: Retro3DLocale): Retro3DCopy {
  return retro3DTranslations[locale ?? resolveRetro3DLocale()];
}
