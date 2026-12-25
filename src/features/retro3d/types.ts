import type { ReactNode } from 'react';

export type Retro3DRoute =
  | 'today'
  | 'projects'
  | 'progress'
  | 'calendar'
  | 'notes'
  | 'settings';

export type Retro3DQueue = 'inbox' | 'today' | 'next' | 'backlog';

export type Retro3DTaskFilter =
  | 'all'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'yearly'
  | 'one-time';

export type Retro3DTaskSort = 'manual' | 'rarity' | 'createdAt';

/** Controlled task tools share TodayPage's filtering and ordering logic. */
export interface Retro3DTaskControls {
  searchQuery: string;
  filter: Retro3DTaskFilter;
  sort: Retro3DTaskSort;
  onSearchChange: (value: string) => void;
  /** Opens native cross-section results without changing the current query. */
  onOpenGlobalSearch?: () => void;
  /** Opens the original task list, including all task/history operations. */
  onOpenNativeTasks?: () => void;
  onFilterChange: (value: Retro3DTaskFilter) => void;
  onSortChange: (value: Retro3DTaskSort) => void;
}

export type Retro3DQuality = 'high' | 'medium' | 'low';

export type Retro3DFallbackReason =
  | 'checking-capability'
  | 'no-webgl'
  | 'reduced-data'
  | 'low-memory'
  | 'low-cpu'
  | 'context-lost'
  | 'sustained-low-fps'
  | 'model-load-error'
  | 'manual';

export interface Retro3DTaskBinding {
  id: string;
  title: string;
  projectLabel?: string;
  periodicityLabel?: string;
  xp: number;
  progressPercent?: number;
  completed?: boolean;
  /** Presentation-only snapshot: retain the source cap/collider during liquid. */
  presentationHeld?: boolean;
  /** Exact persisted completion, never a project-bonus or inferred latest ID. */
  completionEventId?: string;
  completedAtLabel?: string;
  canUndo?: boolean;
  undoPending?: boolean;
  disabled?: boolean;
  pending?: boolean;
  rarity?: 'common' | 'rare' | 'epic' | 'legendary';
  bucket?: Retro3DQueue;
}

export interface Retro3DRewardBinding {
  id?: string;
  title: string;
  balance: number;
  cost?: number;
  progressPercent: number;
  available?: boolean;
}

export interface Retro3DTodayBinding {
  dateLabel: string;
  activeQueueLabel: string;
  nextCount: number;
  completedCount: number;
  totalCount: number;
  progressPercent: number;
  dailyXp: {
    earned: number;
    available: number;
  };
  activeQueue: Retro3DQueue;
  queueCounts: Readonly<Record<Retro3DQueue, number>>;
  tasks: readonly Retro3DTaskBinding[];
  completedTasks: readonly Retro3DTaskBinding[];
  completedHistoryTasks?: readonly Retro3DTaskBinding[];
  reward?: Retro3DRewardBinding | null;
  selectedTaskId?: string | null;
}

export interface Retro3DActionContext {
  objectName: string;
  pointer: {
    clientX: number;
    clientY: number;
  };
}

export type Retro3DAction =
  | ({ type: 'navigate'; route: Retro3DRoute } & Retro3DActionContext)
  | ({ type: 'set-queue'; queue: Retro3DQueue } & Retro3DActionContext)
  | ({ type: 'create-task' } & Retro3DActionContext)
  | ({ type: 'open-rewards' } & Retro3DActionContext)
  | ({ type: 'open-filters' } & Retro3DActionContext)
  | ({ type: 'open-next' } & Retro3DActionContext)
  | ({ type: 'select-task'; taskId: string } & Retro3DActionContext)
  | ({ type: 'edit-task'; taskId: string } & Retro3DActionContext)
  | ({ type: 'open-task-menu'; taskId: string; completed?: boolean } & Retro3DActionContext)
  | ({ type: 'undo-completion'; taskId: string; eventId: string } & Retro3DActionContext)
  | ({ type: 'complete-task'; taskId: string } & Retro3DActionContext);

type StripActionContext<T> = T extends Retro3DAction
  ? Omit<T, keyof Retro3DActionContext>
  : never;

export type Retro3DActionIntent = StripActionContext<Retro3DAction>;

export interface Retro3DDecoderConfig {
  /** URL directory containing the official Draco decoder files. */
  dracoDecoderPath?: string;
  /** URL directory containing basis_transcoder.js/.wasm for KTX2 textures. */
  ktx2TranscoderPath?: string;
  meshopt?: boolean;
}

export interface Retro3DPerformancePolicy {
  minFps?: number;
  sampleFrames?: number;
  graceFrames?: number;
  fallbackOnSustainedLowFps?: boolean;
  minDeviceMemoryGb?: number;
  minHardwareConcurrency?: number;
  honorSaveData?: boolean;
}

export interface Retro3DCapabilityReport {
  checked: boolean;
  supported: boolean;
  webglVersion: 0 | 1 | 2;
  quality: Retro3DQuality;
  reducedMotion: boolean;
  saveData: boolean;
  deviceMemoryGb?: number;
  hardwareConcurrency?: number;
  /** Ordinary WebGL2 works although strict low-performance rejection failed. */
  performanceCaveat?: boolean;
  fallbackReason?: Retro3DFallbackReason;
}

export type Retro3DRuntimeStatus =
  | { mode: 'checking'; quality: Retro3DQuality }
  | { mode: 'loading'; quality: Retro3DQuality }
  | { mode: 'ready'; quality: Retro3DQuality }
  | {
      mode: 'fallback';
      quality: Retro3DQuality;
      reason: Retro3DFallbackReason;
      error?: Error;
    };

export interface Retro3DFallbackRenderContext {
  reason: Retro3DFallbackReason;
  error?: Error;
  fallbackImageUrl?: string;
  fallbackImageAlt: string;
}

export type Retro3DFallbackRenderer =
  | ReactNode
  | ((context: Retro3DFallbackRenderContext) => ReactNode);

export interface Retro3DAriaLabels {
  region: string;
  navigation: string;
  queues: string;
  tasks: string;
  dayProgress: string;
  reward: string;
  createTask: string;
  filters: string;
  openNext: string;
  completeTask: (title: string) => string;
  selectTask: (title: string) => string;
  progressValue: (completed: number, total: number, percent: number) => string;
}

export type Retro3DAccessibilityMode = 'companion' | 'external';
