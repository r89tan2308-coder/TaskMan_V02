import type { AppLocale } from '../../i18n/appLocale';
import type { Retro3DCapabilityReport, Retro3DFallbackReason } from './types';

export const STUDIO_STARTUP_COPY = {
  ru: {
    preparing: 'Готовим 3D. Пока можно пользоваться обычным интерфейсом.',
    unavailable: 'Не удалось запустить 3D.',
    actionsAvailable: 'Обычный интерфейс продолжает работать. Все задачи и действия доступны ниже.',
    posterAlt: 'Предпросмотр рабочего стола Studio 3D',
    retry: 'Повторить проверку 3D',
    reload: 'Перезагрузить и попробовать 3D',
    allowData: 'Загрузить 3D (~2 МБ)',
    allowDataHint: 'Разрешить загрузку, несмотря на экономию трафика, только для этого сеанса. Другие ограничения сохраняются.',
    diagnostics: 'Диагностика 3D',
    reason: 'Причина',
    webgl: 'Версия WebGL',
    memory: 'Память по данным браузера, ГБ',
    cores: 'Логические процессоры по данным браузера',
    saveData: 'Экономия трафика',
    standalone: 'Запуск как PWA',
    unknown: 'Не сообщено',
    yes: 'Да',
    no: 'Нет',
    compatible: 'Режим совместимости WebGL 2: контекст доступен при менее строгой проверке производительности.',
    reasons: {
      'checking-capability': 'Проверяем поддержку 3D.',
      'no-webgl': 'Браузер не смог создать контекст WebGL 2. Это не обязательно означает, что устройство не поддерживает 3D.',
      'reduced-data': '3D не загружен: браузер сообщает о включённой экономии трафика.',
      'low-memory': '3D не загружен: браузер сообщает объём памяти ниже установленного порога 2 ГБ.',
      'low-cpu': '3D не загружен: браузер сообщает менее двух логических процессоров.',
      'context-lost': 'Браузер потерял графический контекст 3D.',
      'sustained-low-fps': '3D отключён из-за низкой скорости отрисовки.',
      'model-load-error': 'Не удалось загрузить или запустить 3D-модуль и сцену. Проверьте подключение перед повторным запуском.',
      manual: '3D отключён вручную.'
    }
  },
  en: {
    preparing: 'Preparing 3D. You can use the standard interface while it loads.',
    unavailable: '3D could not start.',
    actionsAvailable: 'The standard interface still works. All tasks and actions remain available below.',
    posterAlt: 'Studio 3D workspace preview',
    retry: 'Check 3D again',
    reload: 'Reload and retry 3D',
    allowData: 'Load 3D (~2 MB)',
    allowDataHint: 'Allow the download despite Data Saver for this session only. Other limits still apply.',
    diagnostics: '3D diagnostics',
    reason: 'Reason',
    webgl: 'WebGL version',
    memory: 'Browser-reported memory, GB',
    cores: 'Browser-reported logical processors',
    saveData: 'Data Saver',
    standalone: 'Running as a PWA',
    unknown: 'Not reported',
    yes: 'Yes',
    no: 'No',
    compatible: 'WebGL 2 compatibility mode: a context is available with a less restrictive performance check.',
    reasons: {
      'checking-capability': 'Checking 3D support.',
      'no-webgl': 'The browser could not create a WebGL 2 context. This does not necessarily mean the device cannot support 3D.',
      'reduced-data': '3D was not downloaded: the browser reports that Data Saver is enabled.',
      'low-memory': '3D was not loaded: browser-reported memory is below the 2 GB threshold.',
      'low-cpu': '3D was not loaded: the browser reports fewer than two logical processors.',
      'context-lost': 'The browser lost the 3D graphics context.',
      'sustained-low-fps': '3D was turned off because rendering was too slow.',
      'model-load-error': 'The 3D module and scene could not load or start. Check your connection before retrying.',
      manual: '3D was turned off manually.'
    }
  }
} satisfies Record<AppLocale, { reasons: Record<Retro3DFallbackReason, string> } & Record<string, unknown>>;

/** Runtime failures keep their actual cause; a capability failure is a separate gate. */
export function studioStartupFallbackState(
  capability: Retro3DCapabilityReport,
  runtimeReason: Retro3DFallbackReason | null
) {
  const capabilityFailed = capability.checked && !capability.supported;
  return {
    failed: runtimeReason !== null || capabilityFailed,
    reason: runtimeReason ?? (capabilityFailed ? capability.fallbackReason ?? null : null),
    canRetryCapability: capabilityFailed,
    canReload: runtimeReason !== null,
    canAllowData: capabilityFailed && capability.saveData && capability.fallbackReason === 'reduced-data'
  };
}
