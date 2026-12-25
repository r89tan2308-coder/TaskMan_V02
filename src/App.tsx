import { Suspense, useEffect, useRef, useState, type CSSProperties } from 'react';
import { AppDialogProvider, showAppAlert } from './components/AppDialog';
import {
  formatRoute, historyPosition, isProgressTab, NavigationGuard, readLocation, watchLocation,
  type AppLocation, type AppRoute, type LeaveCheck, type SearchTarget
} from './navigation';
import { StudioViewProvider } from './features/retro3d/StudioViewProvider';
import { TodayPage } from './pages/TodayPage';
import { deferredPage, PageLoading } from './components/deferredPage';
import { ProgressPage, type ProgressTab } from './pages/ProgressPage';
import { getAppMetaValue, setAppMetaValue } from './db/repositories/appMetaRepo';
import { FEATURE_FLAGS } from './features/featureFlags';
import { DeferredPet } from './features/pet/DeferredPet';
import { loadThemeAssets, type InterfaceTheme } from './styles/themeAssets';
import { emitPetEvent } from './features/pet/petEvents';
import {
  APP_LOCALE_META_KEY,
  LocaleProvider,
  isAppLocale,
  type AppLocale
} from './i18n/appLocale';
import {
  getPetEnabled,
  getPetMotionMode,
  resetPetPosition,
  setPetEnabled,
  setPetMotionMode,
  type PetMotionMode
} from './features/pet/petPreferences';
import {
  DEFAULT_ELEGANT_INTERFACE_SCALE,
  DEFAULT_ELEGANT_SOUNDS_ENABLED,
  getElegantInterfaceScale,
  getElegantProgressRingEnabled,
  getElegantSoundsEnabled,
  setElegantInterfaceScale,
  setElegantProgressRingEnabled,
  setElegantSoundsEnabled,
  type ElegantInterfaceScale
} from './features/elegant/elegantPreferences';
import { ElegantSoundRuntime } from './features/elegant/ElegantSoundRuntime';
import { AppOrientationGuard } from './features/orientation/AppOrientationGuard';
import {
  applyAppOrientation,
  getAppOrientationMode,
  setAppOrientationMode,
  type AppOrientationMode
} from './features/orientation/orientationPreferences';
import { refreshAppBadge, startAppBadgeDayRolloverRefresh } from './services/appBadgeService';
import { startReminderRuntime } from './services/reminderService';
import {
  DEFAULT_STUDIO_REALISTIC_LIGHTING,
  getStudioRealisticLighting,
  setStudioRealisticLighting
} from './features/retro3d/studioLightingPreferences';
import {
  DEFAULT_STUDIO_COMPLETION_LIQUID,
  getStudioCompletionLiquid,
  setStudioCompletionLiquid
} from './features/retro3d/studioLiquidPreferences';

const INTERFACE_THEME_META_KEY = 'interfaceTheme';
const HANDWRITTEN_BG_META_KEY = 'handwrittenBackground';
const PROGRESS_TAB_META_KEY = 'progressTab';

const APP_NAV_LABELS: Record<
  AppLocale,
  {
    today: string;
    settings: string;
    progress: string;
    projects: string;
    calendar: string;
    notes: string;
    tetrisLoading: string;
  }
> = {
  ru: {
    today: 'Сегодня',
    settings: 'Настройки',
    progress: 'Прогресс',
    projects: 'Проекты',
    calendar: 'Календарь',
    notes: 'Заметки',
    tetrisLoading: 'Загружаем Tetris...'
  },
  en: {
    today: 'Today',
    settings: 'Settings',
    progress: 'Progress',
    projects: 'Projects',
    calendar: 'Calendar',
    notes: 'Notes',
    tetrisLoading: 'Loading Tetris...'
  }
};

const ProjectsPage = deferredPage(async () => (await import('./pages/ProjectsPage')).ProjectsPage);
const LedgerPage = deferredPage(async () => (await import('./pages/LedgerPage')).LedgerPage);
const DailyLogPage = deferredPage(async () => (await import('./pages/DailyLogPage')).DailyLogPage);
const NotesPage = deferredPage(async () => (await import('./pages/NotesPage')).NotesPage);
const CalendarPage = deferredPage(async () => (await import('./pages/CalendarPage')).CalendarPage);
const ManualPage = deferredPage(async () => (await import('./pages/ManualPage')).ManualPage);
const SettingsPage = deferredPage(async () => (await import('./pages/SettingsPage')).SettingsPage);
const TetrisPage = deferredPage(async () => (await import('./features/tetris/TetrisPage')).TetrisPage);

const isInterfaceTheme = (value: unknown): value is InterfaceTheme =>
  value === 'classic' ||
  value === 'elegant' ||
  value === 'vault' ||
  value === 'handwritten' ||
  value === 'hud' ||
  value === 'instrument' ||
  value === 'studio3d';

function App() {
  const [location, setLocation] = useState(readLocation);
  const navigationGuard = useRef<LeaveCheck | null>(null);
  const { route, target } = location;
  const [preferredTab, setProgressTab] = useState<ProgressTab>('analytics');
  const progressTab = location.tab ?? preferredTab;
  const [locale, setLocaleState] = useState<AppLocale>('ru');
  const [interfaceTheme, setInterfaceTheme] = useState<InterfaceTheme | null>(null);
  const themeRequest = useRef(0);
  const [studioSceneVisible, setStudioSceneVisible] = useState(false);
  const [studioRealisticLighting, setStudioRealisticLightingState] = useState(
    DEFAULT_STUDIO_REALISTIC_LIGHTING
  );
  const [studioCompletionLiquid, setStudioCompletionLiquidState] = useState(
    DEFAULT_STUDIO_COMPLETION_LIQUID
  );
  const [appOrientationMode, setAppOrientationModeState] =
    useState<AppOrientationMode>('auto');
  const [elegantProgressRingEnabled, setElegantProgressRingEnabledState] = useState(true);
  const [elegantInterfaceScale, setElegantInterfaceScaleState] =
    useState<ElegantInterfaceScale>(DEFAULT_ELEGANT_INTERFACE_SCALE);
  const [elegantSoundsEnabled, setElegantSoundsEnabledState] = useState(
    DEFAULT_ELEGANT_SOUNDS_ENABLED
  );
  const [handwrittenBackground, setHandwrittenBackground] = useState<string | null>(null);
  const [petEnabled, setPetEnabledState] = useState(false);
  const [petMotionMode, setPetMotionModeState] = useState<PetMotionMode>('full');
  const [petPositionResetKey, setPetPositionResetKey] = useState(0);
  const navShellRef = useRef<HTMLDivElement | null>(null);
  const navScrollRef = useRef<HTMLDivElement | null>(null);
  const previousRouteRef = useRef<typeof route | null>(null);
  const isTetrisAccessible = FEATURE_FLAGS.tetris;

  // Keep the current theme usable until its replacement is ready. A slower
  // request must not undo a newer selection or persist it in another order.
  const applyTheme = async (next: InterfaceTheme, persist: boolean) => {
    const request = ++themeRequest.current;
    try {
      const [, background] = await Promise.all([
        loadThemeAssets(next),
        next === 'handwritten' ? getAppMetaValue<unknown>(HANDWRITTEN_BG_META_KEY) : null
      ]);
      if (request !== themeRequest.current) return;
      if (persist) await setAppMetaValue(INTERFACE_THEME_META_KEY, next);
      if (request !== themeRequest.current) return;
      setHandwrittenBackground(typeof background === 'string' && background.trim() ? background : null);
      setInterfaceTheme(next);
    } catch {
      if (request !== themeRequest.current) return;
      setInterfaceTheme(current => current ?? 'classic');
      if (persist) await showAppAlert(locale === 'ru'
        ? 'Не удалось применить оформление. Попробуйте ещё раз.'
        : 'Could not apply the theme. Please try again.');
    }
  };

  useEffect(() => {
    let active = true;
    const loadPreferences = async () => {
      const [
        savedTheme,
        savedProgressTab,
        savedLocale,
        savedPetEnabled,
        savedPetMotionMode,
        savedElegantProgressRingEnabled,
        savedElegantInterfaceScale,
        savedElegantSoundsEnabled,
        savedAppOrientationMode,
        savedStudioRealisticLighting,
        savedStudioCompletionLiquid
      ] = await Promise.all([
        getAppMetaValue<unknown>(INTERFACE_THEME_META_KEY),
        getAppMetaValue<unknown>(PROGRESS_TAB_META_KEY),
        getAppMetaValue<unknown>(APP_LOCALE_META_KEY),
        getPetEnabled(),
        getPetMotionMode(),
        getElegantProgressRingEnabled(),
        getElegantInterfaceScale(),
        getElegantSoundsEnabled(),
        getAppOrientationMode(),
        getStudioRealisticLighting(),
        getStudioCompletionLiquid()
      ]);
      if (!active) return;
      if (!themeRequest.current) void applyTheme(isInterfaceTheme(savedTheme) ? savedTheme : 'classic', false);
      if (isProgressTab(savedProgressTab)) {
        setProgressTab(savedProgressTab);
      }
      if (isAppLocale(savedLocale)) {
        setLocaleState(savedLocale);
      }
      setPetEnabledState(savedPetEnabled);
      setPetMotionModeState(savedPetMotionMode);
      setElegantProgressRingEnabledState(savedElegantProgressRingEnabled);
      setElegantInterfaceScaleState(savedElegantInterfaceScale);
      setElegantSoundsEnabledState(savedElegantSoundsEnabled);
      setAppOrientationModeState(savedAppOrientationMode);
      setStudioRealisticLightingState(savedStudioRealisticLighting);
      setStudioCompletionLiquidState(savedStudioCompletionLiquid);
    };
    void loadPreferences().catch(() => {
      if (active) setInterfaceTheme(current => current ?? 'classic');
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    void refreshAppBadge();
    const stopBadgeRolloverRefresh = startAppBadgeDayRolloverRefresh();
    return () => {
      stopBadgeRolloverRefresh();
    };
  }, []);

  const remindersPaused = route === 'tetris';
  useEffect(() => {
    if (remindersPaused) return;
    return startReminderRuntime();
  }, [remindersPaused]);

  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    void import('./services/localSnapshots').then(({ startLocalSnapshots }) => {
      if (active) stop = startLocalSnapshots();
    }).catch(() => {
      // Optional local recovery must not prevent the task list from opening.
    });
    return () => {
      active = false;
      stop?.();
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle(
      'tm-font-scale-handwritten',
      interfaceTheme === 'handwritten'
    );
    document.documentElement.classList.toggle(
      'tm-font-scale-elegant',
      interfaceTheme === 'elegant'
    );
    document.documentElement.dataset.tmElegantScale = String(elegantInterfaceScale);
  }, [elegantInterfaceScale, interfaceTheme]);

  useEffect(() => watchLocation(setLocation, navigationGuard), [location]);

  useEffect(() => {
    if (route === 'tetris' && !isTetrisAccessible) {
      window.history.replaceState({ taskmanPosition: historyPosition() }, '', formatRoute({ route: 'settings' }));
      setLocation({ route: 'settings' });
    }
  }, [isTetrisAccessible, route]);

  useEffect(() => {
    const previousRoute = previousRouteRef.current;
    previousRouteRef.current = route;
    if (!FEATURE_FLAGS.petCompanion || !petEnabled) return;
    if (previousRoute === null || previousRoute === route) return;
    emitPetEvent({ type: 'route-changed' });
  }, [petEnabled, route]);

  useEffect(() => {
    const navShell = navShellRef.current;
    const navScroll = navScrollRef.current;
    if (!navShell || !navScroll) return;

    let frameId = 0;
    const comfortPadding = 24;

    const updateNavAffordance = () => {
      const maxScrollLeft = Math.max(0, navScroll.scrollWidth - navScroll.clientWidth);
      navShell.dataset.scrollLeft = navScroll.scrollLeft > 4 ? 'true' : 'false';
      navShell.dataset.scrollRight = navScroll.scrollLeft < maxScrollLeft - 4 ? 'true' : 'false';
    };

    const scrollActiveTabIntoView = (behavior: ScrollBehavior) => {
      const activeTab = navScroll.querySelector<HTMLButtonElement>('.tm-tab-active');
      if (!activeTab) {
        updateNavAffordance();
        return;
      }

      const maxScrollLeft = Math.max(0, navScroll.scrollWidth - navScroll.clientWidth);
      const visibleLeft = navScroll.scrollLeft;
      const visibleRight = visibleLeft + navScroll.clientWidth;
      const activeLeft = activeTab.offsetLeft;
      const activeRight = activeLeft + activeTab.offsetWidth;
      const safeLeft = activeLeft - comfortPadding;
      const safeRight = activeRight + comfortPadding;

      if (safeLeft >= visibleLeft && safeRight <= visibleRight) {
        updateNavAffordance();
        return;
      }

      const centeredScrollLeft =
        activeLeft - (navScroll.clientWidth - activeTab.offsetWidth) / 2;
      const nextScrollLeft = Math.min(maxScrollLeft, Math.max(0, centeredScrollLeft));

      navScroll.scrollTo({
        left: nextScrollLeft,
        behavior
      });
      frameId = window.requestAnimationFrame(updateNavAffordance);
    };

    const requestAffordanceUpdate = () => {
      window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(updateNavAffordance);
    };

    const handleScroll = () => {
      requestAffordanceUpdate();
    };

    const handleResize = () => {
      scrollActiveTabIntoView('auto');
      requestAffordanceUpdate();
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            handleResize();
          })
        : null;

    navScroll.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleResize);
    resizeObserver?.observe(navScroll);

    frameId = window.requestAnimationFrame(() => {
      scrollActiveTabIntoView('auto');
      updateNavAffordance();
    });

    return () => {
      window.cancelAnimationFrame(frameId);
      navScroll.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleResize);
      resizeObserver?.disconnect();
    };
  }, [route, interfaceTheme]);

  const handleInterfaceChange = (next: InterfaceTheme) => applyTheme(next, true);

  const handleElegantProgressRingEnabledChange = async (enabled: boolean) => {
    setElegantProgressRingEnabledState(enabled);
    await setElegantProgressRingEnabled(enabled);
  };

  const handleStudioRealisticLightingChange = async (enabled: boolean) => {
    await setStudioRealisticLighting(enabled);
    setStudioRealisticLightingState(enabled);
  };

  const handleStudioCompletionLiquidChange = async (enabled: boolean) => {
    await setStudioCompletionLiquid(enabled);
    setStudioCompletionLiquidState(enabled);
  };

  const handleElegantInterfaceScaleChange = async (scale: ElegantInterfaceScale) => {
    setElegantInterfaceScaleState(scale);
    await setElegantInterfaceScale(scale);
  };

  const handleElegantSoundsEnabledChange = async (enabled: boolean) => {
    setElegantSoundsEnabledState(enabled);
    await setElegantSoundsEnabled(enabled);
  };

  const handleAppOrientationModeChange = async (mode: AppOrientationMode) => {
    setAppOrientationModeState(mode);
    await Promise.all([setAppOrientationMode(mode), applyAppOrientation(mode)]);
  };

  const handleLocaleChange = async (next: AppLocale) => {
    setLocaleState(next);
    await setAppMetaValue(APP_LOCALE_META_KEY, next);
  };

  const handleHandwrittenBackgroundChange = async (next: string | null) => {
    const normalized = typeof next === 'string' && next.trim().length > 0 ? next : null;
    setHandwrittenBackground(normalized);
    await setAppMetaValue(HANDWRITTEN_BG_META_KEY, normalized);
  };

  const handlePetEnabledChange = async (enabled: boolean) => {
    setPetEnabledState(enabled);
    await setPetEnabled(enabled);
  };

  const handlePetMotionModeChange = async (mode: PetMotionMode) => {
    setPetMotionModeState(mode);
    await setPetMotionMode(mode);
  };

  const handlePetPositionReset = async () => {
    setPetEnabledState(true);
    await Promise.all([setPetEnabled(true), resetPetPosition()]);
    setPetPositionResetKey((current) => current + 1);
  };

  const setRoute = (next: AppRoute, tab?: ProgressTab, searchTarget?: SearchTarget) => {
    if (route === next && (!tab || tab === progressTab) && !searchTarget) return;
    const destination: AppLocation = {
      route: next,
      tab: next === 'progress' ? tab ?? preferredTab : undefined,
      target: searchTarget
    };
    window.history.pushState(
      { taskmanPosition: historyPosition() + 1, fromSettings: route === 'settings', searchTarget },
      '',
      formatRoute(destination)
    );
    setLocation(destination);
  };

  const backToSettings = () => {
    if (window.history.state?.fromSettings) {
      window.history.back();
    } else {
      window.history.replaceState({ taskmanPosition: historyPosition() }, '', formatRoute({ route: 'settings' }));
      setLocation({ route: 'settings' });
    }
  };

  const openSearchResult = (result: SearchTarget) => {
    if (result.kind === 'note') setRoute('notes', undefined, result);
    else setRoute('progress', 'skills', result);
  };

  const handleProgressTabChange = async (next: ProgressTab) => {
    setRoute('progress', next);
    setProgressTab(next);
    await setAppMetaValue(PROGRESS_TAB_META_KEY, next);
  };

  const handleOpenRewards = () => {
    void handleProgressTabChange('shop');
  };

  const themeClassName = interfaceTheme ? `tm-theme-${interfaceTheme}` : '';
  const handwrittenStyle =
    interfaceTheme === 'handwritten'
      ? ({
          '--tm-handwritten-bg-image': handwrittenBackground
            ? `url("${handwrittenBackground}")`
            : 'none'
        } as CSSProperties)
      : undefined;
  const navLabels = APP_NAV_LABELS[locale];

  return (
    <div
      className={`tm-app ${route === 'today' ? 'tm-app-today' : ''} ${
        route === 'progress' ? 'tm-app-progress' : ''
      } ${route === 'tetris' ? 'tm-app-tetris' : ''} ${
        route === 'progress' && progressTab === 'analytics'
          ? 'tm-app-progress-analytics'
          : ''
      } ${themeClassName}`}
      style={handwrittenStyle}
    >
      <LocaleProvider value={{ locale, setLocale: handleLocaleChange }}>
      <StudioViewProvider>
      <NavigationGuard.Provider value={navigationGuard}>
      <AppDialogProvider>
        <nav className="tm-nav tm-nav-compact">
          <div ref={navShellRef} className="tm-nav-shell" data-scroll-left="false" data-scroll-right="false">
            {interfaceTheme === 'studio3d' && (
              <div className="tm-studio-shell-brand" aria-hidden="true">
                <strong>TASKMAN<span>®</span></strong><small>PERSONAL WORK STATION</small>
              </div>
            )}
            <div ref={navScrollRef} className="tm-nav-inner">
              <button
                type="button"
                data-nav-tab="today"
                className={`tm-tab ${route === 'today' ? 'tm-tab-active' : ''}`}
                onClick={() => setRoute('today')}
                aria-current={route === 'today' ? 'page' : undefined}
              >
                {navLabels.today}
              </button>
              <button
                type="button"
                data-nav-tab="settings"
                className={`tm-tab ${
                  route === 'settings' ||
                  route === 'ledger' ||
                  route === 'log' ||
                  route === 'manual' ||
                  route === 'tetris'
                    ? 'tm-tab-active'
                    : ''
                }`}
                onClick={() => setRoute('settings')}
                aria-current={
                  route === 'settings' ||
                  route === 'ledger' ||
                  route === 'log' ||
                  route === 'manual' ||
                  route === 'tetris'
                    ? 'page'
                    : undefined
                }
              >
                {navLabels.settings}
              </button>
              <button
                type="button"
                data-nav-tab="progress"
                className={`tm-tab ${route === 'progress' ? 'tm-tab-active' : ''}`}
                onClick={() => setRoute('progress')}
                aria-current={route === 'progress' ? 'page' : undefined}
              >
                {navLabels.progress}
              </button>
              <button
                type="button"
                data-nav-tab="projects"
                className={`tm-tab ${route === 'projects' ? 'tm-tab-active' : ''}`}
                onClick={() => setRoute('projects')}
                aria-current={route === 'projects' ? 'page' : undefined}
              >
                {navLabels.projects}
              </button>
              <button
                type="button"
                data-nav-tab="calendar"
                className={`tm-tab ${route === 'calendar' ? 'tm-tab-active' : ''}`}
                onClick={() => setRoute('calendar')}
                aria-current={route === 'calendar' ? 'page' : undefined}
              >
                {navLabels.calendar}
              </button>
              <button
                type="button"
                data-nav-tab="notes"
                className={`tm-tab ${route === 'notes' ? 'tm-tab-active' : ''}`}
                onClick={() => setRoute('notes')}
                aria-current={route === 'notes' ? 'page' : undefined}
              >
                {navLabels.notes}
              </button>
            </div>
          </div>
        </nav>
        {route === 'today' && (
          <TodayPage
            onOpenRewards={handleOpenRewards}
            elegantProgressRingEnabled={
              interfaceTheme === 'instrument' || elegantProgressRingEnabled
            }
            instrumentHorizontalLayout={interfaceTheme === 'instrument'}
            studio3dEnabled={interfaceTheme === 'studio3d'}
            onStudioVisibilityChange={setStudioSceneVisible}
            studioRealisticLighting={studioRealisticLighting}
            studioCompletionLiquid={studioCompletionLiquid}
            onOpenResult={openSearchResult}
            onNavigate={(target) => setRoute(target)}
          />
        )}
        <Suspense fallback={<PageLoading />}>
          {route === 'projects' && <ProjectsPage studio={interfaceTheme === 'studio3d'} />}
          {route === 'progress' && (
            <ProgressPage tab={progressTab} target={target} onTabChange={handleProgressTabChange} studio={interfaceTheme === 'studio3d'} />
          )}
          {route === 'calendar' && <CalendarPage studio={interfaceTheme === 'studio3d'} />}
          {route === 'ledger' && <LedgerPage onBack={backToSettings} />}
          {route === 'log' && <DailyLogPage onBack={backToSettings} />}
          {route === 'notes' && <NotesPage key={target?.id} targetId={target?.id} studio={interfaceTheme === 'studio3d'} />}
          {route === 'manual' && <ManualPage onBack={backToSettings} />}
          {route === 'settings' && (
            <SettingsPage
              onNavigate={(target) => setRoute(target)}
              interfaceTheme={interfaceTheme ?? 'classic'}
              onInterfaceChange={handleInterfaceChange}
              studioRealisticLighting={studioRealisticLighting}
              onStudioRealisticLightingChange={handleStudioRealisticLightingChange}
              studioCompletionLiquid={studioCompletionLiquid}
              onStudioCompletionLiquidChange={handleStudioCompletionLiquidChange}
              appOrientationMode={appOrientationMode}
              onAppOrientationModeChange={handleAppOrientationModeChange}
              elegantProgressRingEnabled={elegantProgressRingEnabled}
              onElegantProgressRingEnabledChange={handleElegantProgressRingEnabledChange}
              elegantInterfaceScale={elegantInterfaceScale}
              onElegantInterfaceScaleChange={handleElegantInterfaceScaleChange}
              elegantSoundsEnabled={elegantSoundsEnabled}
              onElegantSoundsEnabledChange={handleElegantSoundsEnabledChange}
              handwrittenBackground={handwrittenBackground}
              onHandwrittenBackgroundChange={handleHandwrittenBackgroundChange}
              petEnabled={petEnabled}
              petMotionMode={petMotionMode}
              onPetEnabledChange={handlePetEnabledChange}
              onPetMotionModeChange={handlePetMotionModeChange}
              onPetPositionReset={handlePetPositionReset}
              tetrisAvailable={FEATURE_FLAGS.tetris}
            />
          )}
        </Suspense>
        {route === 'tetris' && isTetrisAccessible ? (
          <Suspense
            fallback={
              <div className="max-w-5xl mx-auto px-2 sm:px-4 py-8">
                <div className="tm-frame p-4 text-sm text-amber-200/70">
                  {navLabels.tetrisLoading}
                </div>
              </div>
            }
          >
            <TetrisPage onBack={backToSettings} />
          </Suspense>
        ) : null}
        <ElegantSoundRuntime
          enabled={interfaceTheme === 'elegant' && elegantSoundsEnabled}
        />
        <AppOrientationGuard
          mode={appOrientationMode}
          locale={locale}
          onUseAutomatic={() => handleAppOrientationModeChange('auto')}
        />
        <DeferredPet
          enabled={Boolean(interfaceTheme) && FEATURE_FLAGS.petCompanion && petEnabled && route !== 'tetris' && !studioSceneVisible}
          motionMode={petMotionMode}
          positionResetKey={petPositionResetKey}
          baseState="idle"
        />
        <div id="tm-themed-portal-root" className="tm-themed-portal-root" />
      </AppDialogProvider>
      </NavigationGuard.Provider>
      </StudioViewProvider>
      </LocaleProvider>
    </div>
  );
}

export default App;
