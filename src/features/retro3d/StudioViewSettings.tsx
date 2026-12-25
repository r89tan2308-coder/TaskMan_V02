import { useLocale } from '../../i18n/appLocale';
import { useStudioView } from './StudioViewProvider';

export function StudioViewSettings() {
  const { locale } = useLocale();
  const ru = locale === 'ru';
  const view = useStudioView();
  const status = {
    idle: ru ? 'Наклон выключен.' : 'Device tilt is off.',
    ready: ru ? 'Наклон сохранён и будет работать на экране «Сегодня».' : 'Tilt is saved and will run on the Today screen.',
    'needs-permission': ru ? 'Выбор сохранён. Для этого запуска разрешите доступ к датчикам.' : 'Your choice is saved. Allow sensor access for this app session.',
    requesting: ru ? 'Разрешите доступ к движению устройства.' : 'Allow access to device motion.',
    denied: ru ? 'Доступ не разрешён. Проверьте разрешения браузера и попробуйте снова.' : 'Permission was not granted. Check browser permissions and try again.',
    calibrating: ru ? 'Запоминаем удобное исходное положение телефона…' : 'Setting your comfortable neutral phone position…',
    active: ru ? 'Наклон включён.' : 'Device tilt is active.',
    'no-sensor': ru ? 'Сигнал датчиков не получен. Можно пользоваться ракурсом пальцем или повторить попытку.' : 'No sensor signal received. Use touch orbit or try again.',
    insecure: ru ? 'Для датчиков откройте приложение по HTTPS.' : 'Open the app over HTTPS to use motion sensors.',
    unsupported: ru ? 'Датчики наклона недоступны в этом браузере.' : 'Orientation sensors are unavailable in this browser.'
  }[view.tiltStatus];
  return <div className="tm-studio-view-settings-options space-y-3">
    <h3 className="text-sm font-semibold tm-title">{ru ? 'Ракурс и управление 3D' : '3D view and controls'}</h3>
    {view.loadError ? <div role="alert" className="text-xs text-red-300">
      <p>{ru ? 'Не удалось прочитать настройки ракурса.' : 'Could not read the view preferences.'}</p>
      <button type="button" className="tm-button tm-button-ghost mt-2" onClick={() => void view.retryLoad()}>{ru ? 'Повторить' : 'Retry'}</button>
    </div> : null}
    <div aria-busy={view.savingTouchDrag}>
      <label className="flex flex-wrap items-center gap-2 text-sm tm-label">
        <input type="checkbox" className="h-4 w-4 accent-amber-500" checked={view.touchDragEnabled}
          disabled={!view.loaded || view.savingTouchDrag}
          onChange={event => void view.setTouchDragEnabled(event.target.checked)} aria-describedby="tm-studio-touch-view-hint" />
        {ru ? 'Ракурс пальцем' : 'Touch orbit'}
      </label>
      <p id="tm-studio-touch-view-hint" className="text-xs leading-relaxed text-amber-200/60">
        {ru ? 'Проведите по карточкам вверх или вниз, чтобы прокрутить длинный список. Для поворота сцены ведите пальцем в сторону. Двумя пальцами можно прокручивать весь экран. Если выключить, одним пальцем будет обычная прокрутка.' : 'Swipe up or down on the cards to scroll a long list. Swipe sideways to orbit. Scroll the whole screen with two fingers. Turn off for normal one-finger scrolling.'}
      </p>
      {view.touchDragError ? <p role="alert" className="text-xs text-red-300">{ru ? 'Не удалось сохранить настройку. Попробуйте ещё раз.' : 'Could not save the setting. Try again.'}</p> : null}
    </div>
    <div aria-busy={view.savingDeviceTilt}>
      <label className="flex flex-wrap items-center gap-2 text-sm tm-label">
        <input type="checkbox" className="h-4 w-4 accent-amber-500" checked={view.deviceTiltEnabled}
          disabled={!view.loaded || view.savingDeviceTilt || (view.tiltAccess !== 'available' && !view.deviceTiltEnabled)}
          onChange={event => void view.setDeviceTiltEnabled(event.target.checked)} aria-describedby="tm-studio-device-view-hint tm-studio-device-view-status" />
        {ru ? 'Наклон устройства' : 'Device tilt'}
      </label>
      <p id="tm-studio-device-view-hint" className="text-xs leading-relaxed text-amber-200/60">
        {ru ? 'Поворачивайте телефон немного вверх или в сторону. На экране «Сегодня» удобное положение станет исходным; выбор режима сохраняется.' : 'Tilt your phone slightly upwards or sideways. Today uses your comfortable position as neutral; the mode is saved.'}
      </p>
      <p id="tm-studio-device-view-status" role="status" className="text-xs leading-relaxed text-amber-200/60">{status}</p>
      {view.deviceTiltError ? <p role="alert" className="text-xs text-red-300">{ru ? 'Не удалось сохранить настройку наклона. Попробуйте ещё раз.' : 'Could not save the tilt setting. Try again.'}</p> : null}
      {['needs-permission', 'denied', 'no-sensor'].includes(view.tiltStatus) ? <button type="button"
        disabled={!view.loaded || view.savingDeviceTilt} className="tm-button tm-button-ghost mt-2"
        onClick={() => void view.requestTiltAccess()}>{ru ? 'Разрешить / повторить наклон' : 'Allow / retry device tilt'}</button> : null}
    </div>
    {(view.savingTouchDrag || view.savingDeviceTilt) ? <p role="status" className="text-xs">{ru ? 'Сохраняем…' : 'Saving…'}</p> : null}
    <button type="button" className="tm-button tm-button-ghost" onClick={view.resetView}>{ru ? 'Сбросить ракурс' : 'Reset view'}</button>
  </div>;
}
