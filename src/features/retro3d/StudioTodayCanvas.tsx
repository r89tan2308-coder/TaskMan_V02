import { StudioTap } from './studioTap';
import { Html, RoundedBox } from '@react-three/drei';
import { Canvas, events, useFrame, useLoader, useThree, type ThreeEvent } from '@react-three/fiber';
import {
  Component,
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode
} from 'react';
import {
  ACESFilmicToneMapping,
  Box3,
  Color,
  DirectionalLight,
  Group,
  Mesh,
  Object3D,
  SRGBColorSpace,
  Vector3
} from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { getRetro3DCopy } from '../../i18n/retro3d';
import { useLocale } from '../../i18n/appLocale';
import { Retro3DAccessibleCompanion } from './Retro3DAccessibleCompanion';
import type { StudioCanvasProps } from './StudioCanvasProps';
import { useRetro3DCapabilities } from './capabilities';
import { STUDIO_WEBGL_CONTEXT_ATTRIBUTES } from './webglContext';
import { studioRenderProfile } from './studioRenderProfile';
import {
  canvasPointer, createStudioTaskMotion, STUDIO_ROUTES, studioHitSize, studioLayoutForWidth,
  studioTaskGrid, studioSceneMetrics, studioTaskCardSlots, studioTaskRowPose, studioTaskScroll, studioTaskWindow
} from './studioLayout';
import { createStudioDragInteraction, StudioDragView, useStudioDragging } from './StudioDragView';
import { useStudioDeviceTilt } from './useStudioDeviceTilt';
import { useStudioView } from './StudioViewProvider';
import { fitStudioViewEnvelope } from './studioView';
import { StudioEnvironment } from './StudioEnvironment';
import { StudioLightingMode, StudioReactiveLight, StudioShadowCacheUpdater, StudioShadowReceiver } from './StudioShadows';
import { createStudioShadowMaterials, isStudioClosedShadowMaterial, STUDIO_SHADOW_POLICY } from './studioShadowPolicy';
import { StudioSimpleShadow } from './StudioSimpleShadows';
import { StudioDialProgress } from './StudioDialProgress';
import { studioDialSweep } from './studioDial';
import { StudioCompletionPresentation, studioCompletionState, unseenStudioCompletion, type StudioCompletionFeedback } from './studioCompletion';
import { studioCompletedRows } from './studioCompletedRows';
import { StudioLiquidEvents, type StudioLiquidBurst } from './studioLiquidEvents';
import { StudioCompletionLiquid } from './StudioCompletionLiquid';
import { StudioLiquidSurfaceRegistry } from './studioLiquidSurfaces';
import { STUDIO_PRESS_PROFILES } from './studioPress';
import { useStudioPress } from './useStudioPress';
import type {
  Retro3DAction,
  Retro3DActionIntent,
  Retro3DDecoderConfig,
  Retro3DQueue,
  Retro3DRuntimeStatus,
  Retro3DTaskBinding,
  Retro3DTaskControls,
  Retro3DTaskFilter,
  Retro3DTaskSort,
  Retro3DTodayBinding
} from './types';
import './studio-today.css';

const QUEUES: readonly Retro3DQueue[] = ['today', 'inbox', 'next', 'backlog'];
const NO_RAYCAST = () => undefined;
const ICE_ACCENT = '#a5d5e8';
const ACTIVE_BLUE = '#436f89';

export interface StudioTodayCanvasProps extends StudioCanvasProps {
  taskControls?: Retro3DTaskControls;
  taskTools?: ReactNode;
  onLightweightRequested?: () => void;
  completionFeedback?: StudioCompletionFeedback | null;
  realisticLighting?: boolean;
  completionLiquidEnabled?: boolean;
}

class StudioBoundary extends Component<{
  children: ReactNode;
  onError: (error: Error) => void;
}, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { this.props.onError(error); }
  render() { return this.state.failed ? null : this.props.children; }
}

interface KitContextValue {
  gltf: GLTF;
  pixelsPerUnit: number;
  onAction: (action: Retro3DAction) => void;
  dragging: boolean;
  interactionBlocked: boolean;
  reducedMotion: boolean;
  realisticLighting: boolean;
  onLiquidSource: (taskId: string, position: [number, number, number]) => void;
  liquidSurfaces: StudioLiquidSurfaceRegistry;
  dragInteraction: ReturnType<typeof createStudioDragInteraction>;
}
const KitContext = createContext<KitContextValue | null>(null);
function useKit() {
  const kit = useContext(KitContext);
  if (!kit) throw new Error('Studio asset context is missing.');
  return kit;
}

/** Retain the complete node transform, including Meshopt quantization compensation. */
function clonePart(source: Object3D, tint?: string) {
  const model = source.clone(true);
  const policy = createStudioShadowMaterials(tint);
  model.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    object.castShadow = true;
    object.receiveShadow = true;
    object.raycast = NO_RAYCAST;
    const originals = Array.isArray(object.material) ? object.material : [object.material];
    const variants = originals.map((original) => policy.forMaterial(original,
      isStudioClosedShadowMaterial(source.name, original.name)));
    object.material = Array.isArray(object.material) ? variants : variants[0];
  });
  model.updateMatrixWorld(true);
  const bounds = new Box3().setFromObject(model);
  const dimensions = bounds.getSize(new Vector3());
  model.position.sub(bounds.getCenter(new Vector3()));
  const normalized = new Group();
  normalized.add(model);
  return { normalized, dimensions, materials: policy.materials };
}

function Part({
  kind, width, height, depth = 0.2, position = [0, 0, 0], tint
}: {
  kind: 'Panel' | 'Card' | 'Key' | 'Dial' | 'Knob';
  width: number;
  height: number;
  depth?: number;
  position?: [number, number, number];
  tint?: string;
}) {
  const { gltf, liquidSurfaces } = useKit();
  const surface = useRef<Group>(null);
  const part = useMemo(() => {
    const source = gltf.scene.getObjectByName(`STUDIO_${kind}`);
    if (!source) throw new Error(`Studio asset is missing STUDIO_${kind}.`);
    return clonePart(source, tint);
  }, [gltf, kind, tint]);
  useEffect(() => () => part.materials.forEach((material) => material.dispose()), [part]);
  useLayoutEffect(() => {
    if (!surface.current || kind === 'Panel') return;
    return liquidSurfaces.register(surface.current,
      kind === 'Card' ? 'card' : kind === 'Key' ? 'key' : 'round',
      [part.dimensions.x, part.dimensions.y, part.dimensions.z]);
  }, [kind, liquidSurfaces, part]);
  return (
    <group ref={surface} position={position} scale={[
      width / Math.max(0.001, part.dimensions.x),
      height / Math.max(0.001, part.dimensions.y),
      depth / Math.max(0.001, part.dimensions.z)
    ]}>
      <primitive object={part.normalized} dispose={null} />
    </group>
  );
}

function Label({
  position, width, children, className = '', align = 'left'
}: {
  position: [number, number, number];
  width: number;
  children: ReactNode;
  className?: string;
  align?: 'left' | 'center' | 'right';
}) {
  const { pixelsPerUnit } = useKit();
  // Html mounts a separate DOM root. Its first projection can otherwise miss
  // the last demand-rendered frame of a fast scroll.
  const invalidate = useThree((state) => state.invalidate);
  const projectLabel = useCallback((element: HTMLDivElement | null) => {
    if (element) invalidate();
  }, [invalidate]);
  return (
    <Html
      center
      transform
      sprite={false}
      distanceFactor={400 / pixelsPerUnit}
      position={position}
      zIndexRange={[20, 10]}
      pointerEvents="none"
      className="tm-studio-label-anchor"
      style={{ pointerEvents: 'none' }}
    >
      <div
        ref={projectLabel}
        className={`tm-studio-label ${className}`}
        style={{
          width: width * pixelsPerUnit,
          '--studio-unit': `${pixelsPerUnit}px`,
          textAlign: align
        } as CSSProperties}
      >{children}</div>
    </Html>
  );
}

function HitArea({
  name, width, height, position = [0, 0, 0.33], intent, onActivate,
  disabled = false, onHover, onPress, onAccepted, activationDelayMs = 0
}: {
  name: string;
  width: number;
  height: number;
  position?: [number, number, number];
  intent?: Retro3DActionIntent;
  onActivate?: () => void;
  disabled?: boolean;
  onHover?: (hover: boolean) => void;
  onPress?: (pressed: boolean) => void;
  onAccepted?: () => void;
  activationDelayMs?: number;
}) {
  const { onAction, pixelsPerUnit, dragging, dragInteraction, interactionBlocked } = useKit();
  const gl = useThree((state) => state.gl);
  const tap = useRef(new StudioTap());
  const activationTimer = useRef<number | null>(null);
  const cancelActivation = useCallback(() => {
    if (activationTimer.current !== null) window.clearTimeout(activationTimer.current);
    activationTimer.current = null;
  }, []);
  useEffect(() => {
    const cancelPress = () => { tap.current.cancel(); cancelActivation(); };
    window.addEventListener('blur', cancelPress);
    window.addEventListener('pointercancel', cancelPress);
    const stop = dragInteraction.onCancel(cancelPress);
    return () => {
      cancelActivation();
      stop();
      window.removeEventListener('blur', cancelPress);
      window.removeEventListener('pointercancel', cancelPress);
    };
  }, [activationDelayMs, cancelActivation, dragInteraction]);
  useEffect(() => {
    if (!dragging && !interactionBlocked) return;
    cancelActivation();
    tap.current.cancel();
    onPress?.(false);
    onHover?.(false);
  }, [cancelActivation, dragging, interactionBlocked, onHover, onPress]);
  const enter = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    if (disabled || dragInteraction.getBlocked() || dragInteraction.getDragging()) return;
    gl.domElement.style.cursor = 'pointer';
    onHover?.(true);
  };
  const leave = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    tap.current.cancel();
    if (!dragInteraction.getDragging()) gl.domElement.style.cursor = '';
    onHover?.(false);
    onPress?.(false);
  };
  return (
    <mesh
      name={name}
      position={position}
      onPointerOver={enter}
      onPointerOut={leave}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (disabled || dragInteraction.getBlocked() || dragInteraction.getDragging() || event.button !== 0) return;
        tap.current.begin(event.nativeEvent);
        onPress?.(true);
      }}
      onPointerMove={(event) => tap.current.move(event.nativeEvent)}
      onClick={(event) => event.stopPropagation()}
      onPointerUp={(event) => {
        event.stopPropagation();
        onPress?.(false);
        const accepted = tap.current.release(event.nativeEvent);
        if (disabled || !accepted || dragInteraction.suppressClick()) return;
        const { clientX, clientY } = event.nativeEvent;
        onAccepted?.();
        const activate = () => {
          activationTimer.current = null;
          if (dragInteraction.getBlocked()) return;
          if (onActivate) onActivate();
          else if (intent) onAction({ ...intent, objectName: name, pointer: { clientX, clientY } } as Retro3DAction);
        };
        if (activationDelayMs > 0) {
          cancelActivation();
          activationTimer.current = window.setTimeout(activate, activationDelayMs);
        } else activate();
      }}
    >
      <planeGeometry args={[studioHitSize(width, pixelsPerUnit), studioHitSize(height, pixelsPerUnit)]} />
      {/* Invisible materials are excluded from render lists but still raycast;
          invisible meshes would incorrectly disable these interaction targets. */}
      <meshBasicMaterial visible={false} />
    </mesh>
  );
}

function Key({
  name, x, y, width, height = 0.62, children, intent, onActivate,
  active = false, accent = false, disabled = false, className = '', shadowZ = 0.229
}: {
  name: string;
  x: number;
  y: number;
  width: number;
  height?: number;
  children: ReactNode;
  intent?: Retro3DActionIntent;
  onActivate?: () => void;
  active?: boolean;
  accent?: boolean;
  disabled?: boolean;
  className?: string;
  shadowZ?: number;
}) {
  const { reducedMotion, dragging, realisticLighting } = useKit();
  const [hover, setHover] = useState(false);
  const press = useStudioPress({ name, profile: STUDIO_PRESS_PROFILES.key, disabled, reducedMotion, dragging });
  const tint = active ? ACTIVE_BLUE : accent ? ICE_ACCENT : hover ? '#e3f0fa' : undefined;
  return (
    <group position={[x, y, 0.50]}>
      {!realisticLighting ? <StudioSimpleShadow width={width} height={height}
        position={[0.035, -0.075, shadowZ - 0.50]} opacity={0.20} softness={0.08} /> : null}
      <RoundedBox args={[width + 0.025, height + 0.035, 0.10]} radius={0.035} smoothness={2}
        position={[0, -0.065, -0.21]} castShadow={false} receiveShadow raycast={NO_RAYCAST}>
        <meshStandardMaterial color="#253642" roughness={0.72} metalness={0.28} />
      </RoundedBox>
      <group ref={press.visual}>
        <Part kind="Key" width={width} height={height} depth={0.48} tint={tint} />
        <Label position={[0, 0, 0.28]} width={width - 0.15}
          className={`tm-studio-key-label ${active ? 'is-active' : ''} ${disabled ? 'is-disabled' : ''} ${className}`}
          align="center">{children}</Label>
      </group>
      <HitArea name={name} width={Math.max(width, 0.76)} height={Math.max(height, 0.70)} disabled={disabled}
        intent={intent} onActivate={onActivate} onHover={setHover} onPress={press.onPress} onAccepted={press.onAccepted}
        activationDelayMs={!reducedMotion && intent?.type === 'navigate' ? 48 : 0} />
    </group>
  );
}

function Recess({ x, y, width, height }: { x: number; y: number; width: number; height: number }) {
  const { realisticLighting } = useKit();
  return <>
    <Part kind="Panel" width={width} height={height} depth={0.50} position={[x, y, -0.03]} />
    {!realisticLighting ? <StudioSimpleShadow width={width} height={height}
      position={[x + 0.035, y - 0.045, -0.035]} opacity={0.13} softness={0.09} /> : null}
    {realisticLighting ? <StudioShadowReceiver width={width - 0.12} height={height - 0.12} position={[x, y, 0.223]} /> : null}
  </>;
}

function ProgressStrip({ x, y, width, value, color = ICE_ACCENT }: {
  x: number; y: number; width: number; value: number; color?: string;
}) {
  const amount = Math.max(0, Math.min(1, Number.isFinite(value) ? value / 100 : 0));
  return (
    <group position={[x, y, 0.27]}>
      <mesh raycast={NO_RAYCAST}><boxGeometry args={[width, 0.055, 0.025]} /><meshStandardMaterial color="#4a5c69" roughness={0.58} metalness={0.55} /></mesh>
      {amount > 0 ? <mesh raycast={NO_RAYCAST} position={[-width * (1 - amount) / 2, 0, 0.021]}>
        <boxGeometry args={[width * amount, 0.055, 0.028]} />
        <meshStandardMaterial color={color} roughness={0.32} metalness={0.3} />
      </mesh> : null}
    </group>
  );
}

/** The check is an action, not an unlabelled status light. Only its cap moves. */
function CompletionControl({ task, x, height, liquidOrigin }: {
  task: Retro3DTaskBinding;
  x: number;
  height: number;
  liquidOrigin: () => [number, number, number];
}) {
  const { reducedMotion, dragging, onLiquidSource } = useKit();
  const [hover, setHover] = useState(false);
  const [activation, setActivation] = useState(0);
  const state = studioCompletionState(task);
  const ready = state === 'ready';
  const press = useStudioPress({ name: `STUDIO_Complete_${task.id}`, profile: STUDIO_PRESS_PROFILES.completion,
    disabled: !ready, reducedMotion, dragging });
  const ru = useLocale().locale === 'ru';
  const caption = state === 'pending' ? (ru ? 'Сохраняем…' : 'Saving…')
    : state === 'done' ? (ru ? 'Выполнено' : 'Completed')
    : state === 'disabled' ? (ru ? 'Недоступно' : 'Unavailable')
    : (ru ? 'Выполнить' : 'Complete');

  return <>
    <group position={[x, 0, 0.27]}>
      <mesh position={[0, -0.032, -0.11]} castShadow={false} receiveShadow raycast={NO_RAYCAST}>
        <circleGeometry args={[0.255, 48]} /><meshStandardMaterial color="#263946" roughness={0.72} metalness={0.22} />
      </mesh>
      <group ref={press.visual}>
        <Part kind="Knob" width={0.46} height={0.46} depth={0.30} />
        <Label position={[0, 0, 0.175]} width={0.54} align="center"
          className={`tm-studio-completion-control is-${state} ${hover && ready ? 'is-hovered' : ''} ${press.pressed ? 'is-pressed' : ''}`}>
          <span className="tm-studio-completion-mark" data-studio-completion={task.id} data-completion-state={state}>
            {state === 'pending' ? <span className="tm-studio-completion-pending" aria-hidden="true">···</span>
              : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5.5 12.5 4.25 4.25 8.75-9" /></svg>}
            {activation > 0 ? <span key={activation} className="tm-studio-completion-pulse" aria-hidden="true" /> : null}
          </span>
        </Label>
      </group>
    </group>
    {(hover && ready) || state === 'pending' ? <Label position={[x + 0.46, 0.43, 0.67]} width={1.75}
      className="tm-studio-completion-hint" align="center"><span>{caption}</span></Label> : null}
    <HitArea name={`STUDIO_Complete_${task.id}`} width={0.68} height={height}
      position={[x, 0, 0.51]} disabled={!ready}
      intent={{ type: 'complete-task', taskId: task.id }} onHover={setHover} onPress={press.onPress}
      onAccepted={() => {
        // This is acknowledgement of the press only. Success comes from data.
        setActivation((value) => value + 1);
        press.onAccepted();
        // Remember the actual button before persistence removes/reorders its row.
        // This records an origin only; it must not start the success effect yet.
        onLiquidSource(task.id, liquidOrigin());
      }} />
  </>;
}


type TaskMotion = ReturnType<typeof createStudioTaskMotion>;

function TaskRow({ task, index, x, y, scale, width, narrow, tablet, motion }: {
  task: Retro3DTaskBinding; index: number; x: number; y: number; scale: number; width: number; narrow: boolean; tablet: boolean;
  motion: TaskMotion;
}) {
  const { reducedMotion, dragging, realisticLighting, pixelsPerUnit } = useKit();
  const [hover, setHover] = useState(false);
  const press = useStudioPress({ name: `STUDIO_Task_${task.id}`, profile: STUDIO_PRESS_PROFILES.card,
    disabled: Boolean(task.disabled || task.pending), reducedMotion, dragging });
  const copy = getRetro3DCopy(useLocale().locale);
  const { rowHeight: height, rowStartY, rowGap, pageSize } = studioTaskGrid(narrow, tablet);
  const card = useRef<Group>(null);
  // Move the entire card before Html projects labels and shadows are sampled.
  // A fast fling may have requested another range that React hasn't mounted yet.
  useFrame(() => {
    const group = card.current;
    if (!group) return;
    const pose = studioTaskRowPose(index, motion.position, pageSize);
    group.visible = pose.scale > 0;
    group.position.y = rowStartY - pose.slot * rowGap;
    group.scale.y = pose.scale;
  }, -1);
  const completed = Boolean(task.completed);
  const { bodyWidth: mainWidth, bodyX: textX, completeX, menuX } = studioTaskCardSlots(width, pixelsPerUnit);
  const showUndo = completed && !task.presentationHeld && Boolean(task.completionEventId);
  const controlsDisabled = Boolean(task.disabled || task.pending || task.presentationHeld || task.undoPending);
  return (
    <group ref={card} position={[x, y, 0.46]} scale={[1, scale, 1]}>
      {!realisticLighting ? <StudioSimpleShadow width={width - 0.02} height={height - 0.02}
        position={[0.035, -0.055, -0.232]} opacity={0.19} softness={0.075} /> : null}
      <group ref={press.visual}>
        <Part kind="Card" width={width} height={height} depth={0.42} tint={hover ? '#e3f0fa' : undefined} />
      <Label position={[textX, narrow ? 0.02 : 0.015, 0.25]} width={mainWidth}
        className={`tm-studio-task-label ${completed ? 'is-done' : ''} ${task.pending ? 'is-pending' : ''}`}>
        <span className="tm-studio-task-title">{task.title}</span>
        <span className="tm-studio-task-meta">
          <span>{String(index + 1).padStart(2, '0')}<i />{completed ? task.completedAtLabel || copy.readout.completed : task.projectLabel || task.periodicityLabel || copy.queueLabels[task.bucket ?? 'today']}</span>
          <b>+{Math.max(0, Math.round(task.xp))} XP</b>
        </span>
      </Label>
      {task.progressPercent !== undefined && !completed ? (
        <ProgressStrip x={textX} y={-height / 2 + 0.09} width={mainWidth} value={task.progressPercent} />
      ) : null}
      </group>
      {showUndo ? <Key name={`STUDIO_Undo_${task.completionEventId}`}
        x={completeX} y={0} width={0.62} height={0.46} className="tm-studio-undo-key tm-studio-undo-glyph-key"
        disabled={!task.canUndo || controlsDisabled}
        intent={{ type: 'undo-completion', taskId: task.id, eventId: task.completionEventId! }}>
        <span title={copy.a11y.undoCompletion(task.title)} aria-label={copy.a11y.undoCompletion(task.title)}
          data-studio-undo={task.completionEventId}>{task.undoPending ? '…' : '⤺'}</span>
      </Key> : <CompletionControl task={task} x={completeX} height={height}
        liquidOrigin={() => [x + completeX, (card.current?.position.y ?? y) + 0.34, 0.94]} />}
      <Key name={`STUDIO_TaskMenu_${task.id}`} x={menuX} y={0} width={0.62} height={0.46}
        disabled={controlsDisabled} className="tm-studio-task-menu-key"
        intent={{ type: 'open-task-menu', taskId: task.id, completed }}>
        <span title={copy.a11y.taskMenu(task.title)} aria-label={copy.a11y.taskMenu(task.title)}
          data-studio-task-menu={task.id}>…</span>
      </Key>
      <HitArea name={`STUDIO_Task_${task.id}`} width={mainWidth} height={height}
        position={[textX, 0, 0.49]} disabled={controlsDisabled}
        intent={{ type: 'edit-task', taskId: task.id }}
        onHover={setHover} onPress={press.onPress} onAccepted={press.onAccepted} />
    </group>
  );
}

function ReadyFrame({ onReady }: { onReady: () => void }) {
  const sent = useRef(false);
  const mounted = useRef(true);
  const frames = useRef(0);
  const gl = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useFrame(() => {
    if (import.meta.env.DEV) {
      frames.current += 1;
      // DOM-only diagnostics allow local QA to verify that idle means zero frames.
      // Read after this render completes; no diagnostic request schedules a frame.
      queueMicrotask(() => {
        if (!mounted.current) return;
        const host = gl.domElement.closest<HTMLElement>('.tm-studio-runtime');
        if (!host) return;
        host.dataset.studioRenderFrame = String(frames.current);
        host.dataset.studioDrawCalls = String(gl.info.render.calls);
        host.dataset.studioTriangles = String(gl.info.render.triangles);
        host.dataset.studioShadowEnabled = String(gl.shadowMap.enabled);
        host.dataset.studioTextureCount = String(gl.info.memory.textures);
        const topLight = scene.getObjectByName('STUDIO_TopLight');
        host.dataset.studioShadowTargets = String(topLight instanceof DirectionalLight
          ? Number(Boolean(topLight.shadow.map)) + Number(Boolean(topLight.shadow.mapPass)) : 0);
        if (topLight instanceof DirectionalLight) {
          host.dataset.studioLightPosition = topLight.position.toArray().map((v) => v.toFixed(3)).join(',');
        }
        let simpleShadows = 0;
        scene.traverseVisible((object) => { if (object.name === 'STUDIO_SimpleContactShadow') simpleShadows += 1; });
        host.dataset.studioSimpleShadows = String(simpleShadows);
      });
    }
    if (sent.current) return;
    sent.current = true;
    queueMicrotask(() => { if (mounted.current) onReady(); });
  });
  return null;
}

function ContextGuard({ onLost }: { onLost: () => void }) {
  const gl = useThree((state) => state.gl);
  useEffect(() => {
    const canvas = gl.domElement;
    const handleLost = (event: Event) => { event.preventDefault(); onLost(); };
    canvas.addEventListener('webglcontextlost', handleLost);
    // Normal Canvas disposal intentionally loses its context. Unsubscribe first
    // so HMR, a route change, or choosing lightweight cannot report a failure.
    return () => canvas.removeEventListener('webglcontextlost', handleLost);
  }, [gl, onLost]);
  return null;
}

function StudioTaskRows({ tasks, motion, narrow, tablet, showCompleted, scrollToRow }: {
  tasks: readonly Retro3DTaskBinding[];
  motion: TaskMotion;
  narrow: boolean;
  tablet: boolean;
  showCompleted: boolean;
  scrollToRow: (index: number) => void;
}) {
  const invalidate = useThree((state) => state.invalidate);
  useLayoutEffect(() => motion.subscribe(invalidate), [invalidate, motion]);
  const offset = useSyncExternalStore(motion.subscribe, motion.getRangeOffset, motion.getRangeOffset);
  const { pageSize, rowStartY, rowGap, paginationY } = studioTaskGrid(narrow, tablet);
  const { rows, start, end, position, last } = studioTaskWindow(tasks.length, offset, pageSize);
  const { bay, rowWidth } = studioSceneMetrics(narrow, tablet);
  const ru = useLocale().locale === 'ru';
  return <>
    {rows.length > 0 ? rows.map(({ index, slot, scale }) => {
      const task = tasks[index];
      return <TaskRow key={`${task.id}:${showCompleted ? task.completionEventId ?? 'completed' : 'active'}`} task={showCompleted ? { ...task, completed: true } : task}
        index={index} x={bay.x} y={rowStartY - slot * rowGap} scale={scale} motion={motion}
        width={rowWidth} narrow={narrow} tablet={tablet} />;
    }) : (
      <Label position={[bay.x, narrow ? -0.82 : -0.98, 0.25]} width={narrow ? 4.55 : 6.45}
        className="tm-studio-empty" align="center">
        <span className="tm-studio-empty-mark">{showCompleted ? '✓' : '＋'}</span>
        <strong>{showCompleted ? (ru ? 'Место для ваших побед' : 'Room for your wins') : (ru ? 'Место для главного' : 'Room for what matters')}</strong>
        <span>{showCompleted ? (ru ? 'Завершённые задачи появятся здесь.' : 'Your completed tasks will appear here.') : (ru ? 'Добавьте задачу или выберите другую очередь.' : 'Add a task or choose another queue.')}</span>
      </Label>
    )}
    <Label position={[bay.x - (narrow ? 1.50 : tablet ? 2.05 : 3.0), paginationY, 0.27]}
      width={narrow ? 2.45 : tablet ? 3.2 : 3.6} className="tm-studio-pagination-copy">
      {tasks.length > 0 ? `${start + 1}–${end} ${ru ? 'из' : 'of'} ${tasks.length}` : (ru ? 'В вашем темпе' : 'At your own pace')}
    </Label>
    {last > 0 ? <>
      <Label position={[bay.x + (narrow ? 0.1 : tablet ? 0.35 : 1.1), paginationY, 0.27]}
        width={narrow ? 1.45 : 2.25} align="center" className="tm-studio-pagination-copy">
        {ru ? 'Прокрутка' : 'Scroll'}
      </Label>
      <Key name="STUDIO_ScrollUp" x={bay.x + (narrow ? 1.35 : tablet ? 2.04 : 2.8)} y={paginationY}
        width={0.66} height={0.47} disabled={position === 0} onActivate={() => scrollToRow(Math.ceil(position) - 1)}>↑</Key>
      <Key name="STUDIO_ScrollDown" x={bay.x + (narrow ? 2.50 : tablet ? 3.36 : 4.12)} y={paginationY}
        width={0.66} height={0.47} disabled={position === last} onActivate={() => scrollToRow(start + 1)}>↓</Key>
    </> : null}
  </>;
}

function StudioScene({
  modelUrl, decoderConfig, binding, onAction, onLoaded,
  narrow, tablet, worldWidth, worldHeight, envelope, viewResetToken, dragInteraction, touchDragEnabled, reducedMotion, onFilters, showCompleted, setShowCompleted,
  motion, taskSurface, setTaskViewport, scrollToRow, completedTasks, realisticLighting, filtersActive, liquidBurst, completionLiquidEnabled, onLiquidSource, layoutKey, onOpenNativeTasks, interactionBlocked
}: {
  modelUrl: string;
  decoderConfig?: Retro3DDecoderConfig;
  binding: Retro3DTodayBinding;
  onAction: (action: Retro3DAction) => void;
  onLoaded: () => void;
  narrow: boolean;
  tablet: boolean;
  worldWidth: number;
  worldHeight: number;
  envelope: { width: number; height: number };
  viewResetToken: number;
  dragInteraction: ReturnType<typeof createStudioDragInteraction>;
  touchDragEnabled: boolean;
  reducedMotion: boolean;
  onFilters: () => void;
  showCompleted: boolean;
  setShowCompleted: (value: boolean) => void;
  motion: TaskMotion;
  taskSurface: ReturnType<typeof studioTaskScroll>;
  setTaskViewport: (element: HTMLDivElement | null) => void;
  scrollToRow: (index: number) => void;
  completedTasks: Retro3DTaskBinding[];
  realisticLighting: boolean;
  filtersActive: boolean;
  liquidBurst: StudioLiquidBurst | null;
  completionLiquidEnabled: boolean;
  onLiquidSource: KitContextValue['onLiquidSource'];
  layoutKey: string;
  onOpenNativeTasks?: () => void;
  interactionBlocked: boolean;
}) {
  const gl = useThree((state) => state.gl);
  const pixelsPerUnit = useThree((state) => state.size.width /
    fitStudioViewEnvelope(envelope, state.size.width / state.size.height).width);
  const dragging = useStudioDragging(dragInteraction);
  const gltf = useLoader(GLTFLoader, modelUrl, (loader) => {
    if (decoderConfig?.meshopt !== false) loader.setMeshoptDecoder(MeshoptDecoder);
    if (decoderConfig?.ktx2TranscoderPath) {
      const ktx2 = new KTX2Loader().setTranscoderPath(decoderConfig.ktx2TranscoderPath);
      ktx2.detectSupport(gl);
      loader.setKTX2Loader(ktx2);
    }
  });
  const liquidSurfaces = useMemo(() => new StudioLiquidSurfaceRegistry(), []);
  const kit = useMemo(() => ({ gltf, pixelsPerUnit, onAction, dragging, dragInteraction, reducedMotion, realisticLighting, onLiquidSource, liquidSurfaces, interactionBlocked }), [gltf, onAction, pixelsPerUnit, dragging, dragInteraction, reducedMotion, realisticLighting, onLiquidSource, liquidSurfaces, interactionBlocked]);
  const copy = getRetro3DCopy(useLocale().locale);
  const ru = copy.locale === 'ru';
  const tasks = showCompleted ? completedTasks : binding.tasks;
  const { titleY, queueY, sectionY } = studioTaskGrid(narrow, tablet);
  const last = Math.max(0, tasks.length - taskSurface.pageSize);
  const { bay, day, dial, reward } = studioSceneMetrics(narrow, tablet);
  const progress = Math.round(studioDialSweep(binding.progressPercent).percent);
  const navWidth = narrow || tablet ? 1.80 : 1.60;
  const compactQueueLabels: Record<Retro3DQueue, string> = ru
    ? { today: 'Сегодня', inbox: 'Вход', next: 'Далее', backlog: 'Запас' }
    : { today: 'Today', inbox: 'Inbox', next: 'Next', backlog: 'Backlog' };

  return (
    <KitContext.Provider value={kit}>
      <StudioDragView envelope={envelope}
        resetToken={viewResetToken} interaction={dragInteraction} touchDragEnabled={touchDragEnabled} />
      <StudioEnvironment />
      <ambientLight intensity={0.28} />
      <hemisphereLight args={['#f1f7ff', '#425563', 0.30]} />
      <directionalLight name="STUDIO_TopLight" position={[-3, 6, 13]} color="#f0f6ff" intensity={2.8} castShadow={realisticLighting}
        shadow-mapSize={[STUDIO_SHADOW_POLICY.mapSize, STUDIO_SHADOW_POLICY.mapSize]} shadow-radius={STUDIO_SHADOW_POLICY.radius}
        shadow-bias={STUDIO_SHADOW_POLICY.bias} shadow-normalBias={STUDIO_SHADOW_POLICY.normalBias} shadow-intensity={STUDIO_SHADOW_POLICY.intensity}
        shadow-camera-left={-worldWidth / 2 - 2} shadow-camera-right={worldWidth / 2 + 2}
        shadow-camera-top={worldHeight / 2 + 2} shadow-camera-bottom={-worldHeight / 2 - 2}
        shadow-camera-near={1} shadow-camera-far={38} />
      <directionalLight position={[8, 1, 7]} color="#cde8fb" intensity={0.35} />
      <Part kind="Panel" width={worldWidth - 0.44} height={worldHeight - 0.42}
        depth={0.72} position={[0, 0, -0.40]} tint="#e5edf4" />
      {realisticLighting ? <StudioShadowReceiver width={worldWidth - 0.62} height={worldHeight - 0.60} position={[0, 0, -0.037]} opacity={0.18} /> : null}
      {!narrow && !tablet ? <Label position={[-6.57, 4.20, 0.10]}
        width={1.85} className="tm-studio-brand" align="left">
        <strong>TASKMAN<span>®</span></strong><small>PERSONAL WORK STATION</small>
      </Label> : null}
      {STUDIO_ROUTES.map((route, index) => (
        <Key key={route} name={`STUDIO_Nav_${route}`}
          x={narrow ? (index % 3 - 1) * 1.95 : tablet ? (index - 2.5) * 1.94 : -3.92 + index * 1.80}
          y={narrow ? 7.17 - Math.floor(index / 3) * 1.07 : tablet ? 4.98 : 4.20}
          width={navWidth} height={0.61} active={route === 'today'} shadowZ={-0.035}
          intent={{ type: 'navigate', route }}>
          {copy.routeLabels[route]}
        </Key>
      ))}

      <Recess {...bay} />
      <Label position={[narrow ? -1.18 : tablet ? -4.07 : -5.21, titleY + (narrow || tablet ? 0.02 : 0.13), 0.27]}
        width={narrow ? 2.8 : tablet ? 3.0 : 4.5} className="tm-studio-title">
        {!narrow && !tablet ? <small>{binding.dateLabel}</small> : null}<h1>{narrow ? (ru ? 'Задачи' : 'Tasks') : (ru ? 'Сегодня' : 'Today')}<span className="tm-studio-title-dot" /></h1>
      </Label>
      <Key name="STUDIO_AddTask" x={narrow ? 1.10 : tablet ? -0.25 : 0.35} y={titleY + 0.05}
        width={narrow ? 1.48 : tablet ? 1.85 : 2.10} height={0.68} accent intent={{ type: 'create-task' }}>
        <span className="tm-studio-plus">＋</span>{ru ? 'Задача' : 'New task'}
      </Key>
      <Key name="STUDIO_Filters" x={narrow ? 2.51 : tablet ? 1.43 : 2.20} y={titleY + 0.05}
        width={0.64} height={0.68} active={filtersActive} onActivate={onFilters} className="tm-studio-filter-icon">☷</Key>
      {QUEUES.map((queue, index) => (
        <Key key={queue} name={`STUDIO_Queue_${queue}`}
          x={bay.x + (index - 1.5) * (narrow ? 1.40 : tablet ? 1.90 : 2.43)} y={queueY}
          width={narrow ? 1.32 : tablet ? 1.80 : 2.31} height={0.60}
          active={!showCompleted && binding.activeQueue === queue}
          onActivate={() => {
            setShowCompleted(false);
            onAction({ type: 'set-queue', queue, objectName: `STUDIO_Queue_${queue}`, pointer: { clientX: 0, clientY: 0 } });
          }}>
          <span className="tm-studio-queue-caption">
            <span className="tm-studio-queue-name">{narrow || tablet ? compactQueueLabels[queue] : copy.queueLabels[queue]}</span>
            <b>{(narrow || tablet) && binding.queueCounts[queue] > 99 ? '99+' : binding.queueCounts[queue]}</b>
          </span>
        </Key>
      ))}
      {onOpenNativeTasks ? <Key name="STUDIO_NativeTasks"
        x={bay.x - (narrow ? 1.45 : tablet ? 2.05 : 3.05)} y={sectionY}
        width={narrow ? 2.60 : tablet ? 3.45 : 3.50} height={0.55} onActivate={onOpenNativeTasks}
        className="tm-studio-native-tasks-key">
        <span>{ru ? 'Обычный список' : 'Task list'}<small>{ru ? 'все действия' : 'all actions'} ↗</small></span>
      </Key> : <Label position={[bay.x - (narrow ? 1.50 : tablet ? 2.05 : 3.05), sectionY, 0.27]}
        width={narrow ? 2.50 : 3.40} className="tm-studio-section-caption">
        {showCompleted ? copy.readout.completed : ru ? 'В работе' : 'In progress'} <b>{tasks.length}</b>
      </Label>}
      <Key name="STUDIO_ShowCompleted" x={bay.x + (narrow ? 1.50 : tablet ? 2.50 : 3.50)}
        y={sectionY} width={narrow ? 2.35 : tablet ? 2.60 : 2.48} height={0.45}
        active={showCompleted} onActivate={() => setShowCompleted(!showCompleted)}
        className="tm-studio-small-key">
        {showCompleted ? (ru ? '← Активные' : '← Active') : `${ru ? 'Выполнено' : 'Completed'} · ${completedTasks.length}`}
      </Key>

      {/* This transparent scroller follows the cards through camera rotations.
          Pointer events still bubble to Fiber's common canvas event source. */}
      <Html transform distanceFactor={400 / pixelsPerUnit} pointerEvents="none"
        position={[taskSurface.x, taskSurface.y, 0.95]} zIndexRange={[22, 21]}>
        <div ref={setTaskViewport} className="tm-studio-task-scroll" tabIndex={-1}
          style={{ width: taskSurface.width, height: taskSurface.height }}>
          <div style={{ height: `calc(100% + ${last * taskSurface.step}px)` }} />
        </div>
      </Html>
      <StudioTaskRows tasks={tasks} motion={motion} narrow={narrow} tablet={tablet}
        showCompleted={showCompleted} scrollToRow={scrollToRow} />

      <Recess {...day} />
      <Label position={[narrow ? 0.93 : day.x, narrow ? 5.26 : tablet ? 3.48 : 2.68, 0.27]}
        width={narrow ? 3.23 : tablet ? 3.10 : 3.65} className={narrow ? 'tm-studio-compact-summary' : 'tm-studio-section-caption'} align={narrow ? 'left' : 'center'}>
        {narrow ? <><strong>{ru ? 'Сегодня' : 'Today'}</strong><small>{binding.dateLabel}</small></> : <>{ru ? 'Ход дня' : 'Your day'} <span className="tm-studio-live-dot" /></>}
      </Label>
      <Part kind="Dial" width={dial.diameter} height={dial.diameter} depth={0.58}
        position={[dial.x, dial.y, 0.55]} />
      {!realisticLighting ? <StudioSimpleShadow width={dial.diameter * 0.97} height={dial.diameter * 0.97}
        position={[dial.x + 0.035, dial.y - 0.055, 0.229]} shape="round" opacity={0.24} softness={0.10} /> : null}
      <StudioDialProgress x={dial.x} y={dial.y} diameter={dial.diameter} value={binding.progressPercent} />
      <Label position={[dial.x, dial.y + 0.01, 0.90]} width={dial.diameter * 0.64}
        className="tm-studio-dial-copy" align="center">
        <span>{ru ? 'ВЫПОЛНЕНО' : 'COMPLETED'}</span>
        <strong>{progress}<small>%</small></strong>
        <b>{binding.completedCount} / {binding.totalCount}</b>
      </Label>
      <Label position={[narrow ? 0.93 : day.x, narrow ? 4.63 : tablet ? 0.12 : -0.49, 0.28]}
        width={narrow ? 3.23 : tablet ? 3.10 : 3.62} className={`tm-studio-xp-copy ${narrow ? 'is-compact' : ''}`} align={narrow ? 'left' : 'center'}>
        <strong>+{binding.dailyXp.earned}<small> XP</small></strong>
        <span>{copy.readout.availableXp(binding.dailyXp.available)}</span>
      </Label>

      <Recess {...reward} />
      <Label position={[reward.x, narrow ? -4.84 : tablet ? -1.34 : -2.17, 0.27]} width={reward.width - 0.68}
        className="tm-studio-section-caption">
        {ru ? 'Ваша награда' : 'Your reward'} <span className="tm-studio-reward-star">✦</span>
      </Label>
      <Label position={[reward.x, narrow ? -5.43 : tablet ? -2.02 : -2.77, 0.27]} width={reward.width - 0.70}
        className="tm-studio-reward-copy">
        <strong>{binding.reward?.title || (ru ? 'Маленькая радость впереди' : 'Something to look forward to')}</strong>
        <span>{binding.reward ? `${binding.reward.balance} / ${binding.reward.cost ?? 0} XP` : (ru ? 'Выберите то, ради чего хочется стараться' : 'Choose something worth working toward')}</span>
      </Label>
      <ProgressStrip x={reward.x} y={narrow ? -5.98 : tablet ? -2.62 : -3.25} width={reward.width - 0.75}
        value={binding.reward?.progressPercent ?? 0} color={ICE_ACCENT} />
      <Key name="STUDIO_Rewards" x={reward.x} y={narrow ? -6.51 : tablet ? -3.30 : -3.68}
        width={reward.width - 0.75} height={0.49} intent={{ type: 'open-rewards' }}>
        {binding.reward?.available ? (ru ? 'Получить награду' : 'Claim reward') : (ru ? 'К наградам' : 'Explore rewards')} <span>↗</span>
      </Key>
      {narrow || tablet ? <>
        <Key name="STUDIO_OpenNext" x={narrow ? 0 : reward.x} y={narrow ? -7.34 : -4.80}
          width={narrow ? 5.84 : 3.60} height={0.64} shadowZ={-0.035} intent={{ type: 'open-next' }}>
          {ru ? 'Далее' : 'Next'} <b>{binding.nextCount}</b><span>→</span>
        </Key>
      </> : null}
      <StudioLightingMode enabled={realisticLighting} />
      <StudioReactiveLight enabled={realisticLighting} interaction={dragInteraction} />
      <StudioCompletionLiquid burst={liquidBurst} enabled={completionLiquidEnabled}
        reducedMotion={reducedMotion} layoutKey={layoutKey} surfaces={liquidSurfaces} />
      {realisticLighting ? <StudioShadowCacheUpdater width={worldWidth} height={worldHeight} motion={motion} /> : null}
      <ReadyFrame onReady={onLoaded} />
    </KitContext.Provider>
  );
}

export function StudioTodayCanvas({
  modelUrl, binding, onAction, decoderConfig, capabilityReport, performancePolicy = {},
  forceFallback = false, interactionBlocked = false, onReady, onStatusChange, onLightweightRequested, taskControls, taskTools,
  completionFeedback, realisticLighting: requestedLighting = true, completionLiquidEnabled: requestedLiquid = true, accessibilityMode = 'companion', ariaLabels, className = '', style
}: StudioTodayCanvasProps) {
  const copy = getRetro3DCopy(useLocale().locale);
  const ru = copy.locale === 'ru';
  const detected = useRetro3DCapabilities(performancePolicy, capabilityReport === undefined);
  const capability = capabilityReport ?? detected;
  const renderProfile = studioRenderProfile(capability, requestedLighting, requestedLiquid);
  const realisticLighting = renderProfile.realisticLighting;
  const completionLiquidEnabled = renderProfile.completionLiquid;
  const shadowConfig = useMemo(() => ({ enabled: realisticLighting, type: STUDIO_SHADOW_POLICY.type,
    autoUpdate: STUDIO_SHADOW_POLICY.autoUpdate }), [realisticLighting]);
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState({ width: 1200, height: 800 });
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [lostContext, setLostContext] = useState(false);
  const [manualFallback, setManualFallback] = useState(false);
  const { viewResetToken, touchDragEnabled, tiltRuntimeEnabled, tiltRetryToken, reportTiltStatus } = useStudioView();
  const dragInteraction = useMemo(createStudioDragInteraction, []);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const sceneInteractionBlocked = interactionBlocked || filtersOpen;
  useLayoutEffect(() => { dragInteraction.setBlocked(sceneInteractionBlocked); }, [dragInteraction, sceneInteractionBlocked]);
  const filtersRef = useRef<HTMLDivElement>(null);
  const filterReturnFocus = useRef<HTMLElement | null>(null);
  // Only a change of visible cards needs a React render. Fractional movement
  // requests a single demand-rendered frame, with no animation loop at rest.
  const motion = useMemo(createStudioTaskMotion, []);
  const [liquidScrollEpoch, setLiquidScrollEpoch] = useState(0);
  const [taskViewport, setTaskViewport] = useState<HTMLDivElement | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);
  const [completionReceipt, setCompletionReceipt] = useState<StudioCompletionFeedback | null>(null);
  const seenCompletionIds = useRef(new Set<string>());
  const liquidEvents = useMemo(() => new StudioLiquidEvents(), []);
  const completionPresentation = useMemo(() => new StudioCompletionPresentation(), []);
  const [presentationTick, setPresentationTick] = useState(0);
  const presentationContext = useRef<string | null>(null);
  const [liquidBurst, setLiquidBurst] = useState<StudioLiquidBurst | null>(null);
  const liquidPaused = useRef(typeof document !== 'undefined' && document.hidden);
  const callbacks = useRef({ onReady, onStatusChange });
  callbacks.current = { onReady, onStatusChange };
  const layout = useMemo(
    () => studioLayoutForWidth(containerSize.width, containerSize.height), [containerSize.width, containerSize.height]
  );
  const { mode: layoutKey, narrow, tablet, compact, worldWidth, worldHeight, envelope, canvasWidth, canvasHeight } = layout;
  const taskSurface = useMemo(() => studioTaskScroll(layout), [layout]);
  const { step, pageSize } = taskSurface;
  const liquidContextKey = JSON.stringify([layoutKey, binding.activeQueue,
    taskControls?.searchQuery, taskControls?.filter, taskControls?.sort, liquidScrollEpoch, showCompleted]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const measure = () => {
      const width = Math.max(280, container.clientWidth);
      const height = Math.max(240, container.clientHeight);
      setContainerSize((previous) => previous.width === width && previous.height === height ? previous : { width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (taskViewport) taskViewport.scrollTop = 0;
    motion.move(0);
  }, [motion, taskViewport, step, binding.activeQueue, taskControls?.searchQuery, taskControls?.filter, taskControls?.sort, showCompleted]);
  useEffect(() => { setLoaded(false); setError(null); setLostContext(false); }, [modelUrl]);
  const reason = forceFallback || manualFallback ? 'manual' : lostContext ? 'context-lost' : error ? 'model-load-error' :
    capability.checked && !capability.supported ? capability.fallbackReason ?? 'no-webgl' : null;
  const status = useMemo<Retro3DRuntimeStatus>(() => reason
    ? { mode: 'fallback', quality: capability.quality, reason, ...(error ? { error } : {}) }
    : !capability.checked ? { mode: 'checking', quality: capability.quality }
    : { mode: loaded ? 'ready' : 'loading', quality: capability.quality },
  [capability.checked, capability.quality, error, loaded, reason]);
  const tilt = useStudioDeviceTilt(dragInteraction, containerRef, status.mode === 'ready', {
    enabled: tiltRuntimeEnabled && !sceneInteractionBlocked, onStatusChange: reportTiltStatus, retryToken: tiltRetryToken
  });
  const rememberLiquidSource = useCallback<KitContextValue['onLiquidSource']>((taskId, position) => {
    if (dragInteraction.getBlocked() || !completionLiquidEnabled || capability.reducedMotion || status.mode !== 'ready' || liquidPaused.current) return;
    const now = performance.now();
    liquidEvents.remember(taskId, position, -worldHeight / 2 - 0.25, liquidContextKey, now);
    if (completionPresentation.capture(taskId, binding.tasks, now)) {
      presentationContext.current = liquidContextKey;
      setPresentationTick((value) => value + 1);
    }
  }, [binding.tasks, capability.reducedMotion, completionLiquidEnabled, liquidContextKey, liquidEvents, completionPresentation, dragInteraction, status.mode, worldHeight]);
  useEffect(() => {
    liquidEvents.clearPending();
    setLiquidBurst(null);
    if (completionPresentation.activeCount) {
      completionPresentation.clear();
      setPresentationTick((value) => value + 1);
    }
  }, [capability.reducedMotion, completionLiquidEnabled, liquidContextKey, liquidEvents, completionPresentation, status.mode]);
  useEffect(() => {
    const pause = () => {
      liquidPaused.current = true;
      liquidEvents.clearPending();
      setLiquidBurst(null);
      completionPresentation.clear();
      setPresentationTick((value) => value + 1);
    };
    const resume = () => { liquidPaused.current = document.hidden; };
    const visibility = () => { if (document.hidden) pause(); else resume(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('blur', pause);
    window.addEventListener('focus', resume);
    return () => {
      liquidEvents.clearPending();
      completionPresentation.clear();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('blur', pause);
      window.removeEventListener('focus', resume);
    };
  }, [liquidEvents, completionPresentation]);
  useEffect(() => { callbacks.current.onStatusChange?.(status); }, [status]);
  useEffect(() => {
    const next = unseenStudioCompletion(completionFeedback, seenCompletionIds.current);
    if (!next) return;
    seenCompletionIds.current.add(next.id);
    const now = performance.now();
    const burst = liquidEvents.confirm(next, {
      enabled: completionLiquidEnabled && !liquidPaused.current,
      reducedMotion: capability.reducedMotion,
      ready: status.mode === 'ready', layoutKey: liquidContextKey, nowMs: now
    });
    if (burst) {
      completionPresentation.confirm(next, now);
      setLiquidBurst(burst);
      setPresentationTick((value) => value + 1);
    }
    // A filtered-out or removed row is not evidence of a successful write.
    // The page supplies this event only after the real persistence succeeds.
    if (status.mode === 'ready') setCompletionReceipt(next);
  }, [capability.reducedMotion, completionFeedback, completionLiquidEnabled, liquidContextKey, liquidEvents, completionPresentation, status.mode]);
  useEffect(() => {
    const before = completionPresentation.activeCount;
    completionPresentation.reconcile(binding.tasks, performance.now());
    if (before !== completionPresentation.activeCount) setPresentationTick((value) => value + 1);
    const deadline = completionPresentation.nextDeadline;
    if (!Number.isFinite(deadline)) return;
    const timer = window.setTimeout(() => {
      completionPresentation.reconcile(binding.tasks, performance.now());
      setPresentationTick((value) => value + 1);
    }, Math.max(0, deadline - performance.now()) + 1);
    return () => window.clearTimeout(timer);
  }, [binding.tasks, completionFeedback, completionPresentation, presentationTick]);
  useEffect(() => {
    if (!completionFeedback) setCompletionReceipt(null);
  }, [completionFeedback]);
  useEffect(() => {
    if (!completionReceipt) return;
    const timer = window.setTimeout(() => setCompletionReceipt(null), 8000);
    return () => window.clearTimeout(timer);
  }, [completionReceipt]);
  const handleLoaded = useCallback(() => { setLoaded(true); callbacks.current.onReady?.(); }, []);
  const handleContextLost = useCallback(() => setLostContext(true), []);
  const handleFilters = useCallback(() => {
    if (dragInteraction.getBlocked()) return;
    filterReturnFocus.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement : null;
    dragInteraction.cancel();
    setFiltersOpen(true);
  }, [dragInteraction]);
  const closeFilters = useCallback(() => {
    setFiltersOpen(false);
    const target = filterReturnFocus.current;
    (target?.isConnected ? target : containerRef.current)?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (!filtersOpen) return;
    // Do not focus the search on mobile: opening the menu need not open a keyboard.
    filtersRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeFilters();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [closeFilters, filtersOpen]);
  useEffect(() => { if (status.mode !== 'ready') setFiltersOpen(false); }, [status.mode]);
  const lighten = () => {
    setManualFallback(true);
    onLightweightRequested?.();
  };
  const handleSceneAction = (action: Retro3DAction) => {
    if (sceneInteractionBlocked || dragInteraction.getBlocked()) return;
    if (action.type === 'undo-completion') {
      liquidEvents.clearPending();
      setLiquidBurst(null);
      completionPresentation.clear();
      setPresentationTick((value) => value + 1);
    }
    onAction(action);
  };
  const handleCompanionAction = (action: Retro3DAction) => {
    if (sceneInteractionBlocked || dragInteraction.getBlocked()) return;
    if (action.type === 'open-filters') { handleFilters(); return; }
    if (action.type === 'set-queue' || action.type === 'open-next') {
      setShowCompleted(false);
    }
    handleSceneAction(action);
  };
  const displayBinding = presentationContext.current === liquidContextKey
    ? { ...binding, tasks: completionPresentation.rows(binding.tasks) } : binding;
  const completedTasks = useMemo(() => studioCompletedRows(binding), [binding]);
  const count = showCompleted ? completedTasks.length : displayBinding.tasks.length;
  const last = Math.max(0, count - pageSize);
  const scrollTarget = useRef<number | null>(null);
  // Keep the gesture across effect rebindings (e.g. a completion effect ends).
  const taskTouch = useRef<'held' | 'released' | null>(null);
  useLayoutEffect(() => { taskTouch.current = null; }, [taskViewport]);
  const scrollToRow = useCallback((index: number, animate = true) => {
    const top = index * step;
    const smooth = animate && !capability.reducedMotion;
    scrollTarget.current = smooth ? top : null;
    taskViewport?.scrollTo({ top, behavior: smooth ? 'smooth' : 'instant' });
  }, [capability.reducedMotion, taskViewport, step]);
  useLayoutEffect(() => {
    const viewport = taskViewport;
    if (!viewport) return;
    let timer: number | undefined;
    const settle = () => {
      window.clearTimeout(timer);
      if (taskTouch.current === 'held' || dragInteraction.getDragging()) return;
      taskTouch.current = null;
      if (scrollTarget.current !== null) return;
      const offset = Math.round(viewport.scrollTop);
      if (offset > 0 && offset < last * step && offset % step) scrollToRow(Math.round(offset / step));
    };
    const scheduleSettle = () => {
      window.clearTimeout(timer);
      if (taskTouch.current === 'held' || dragInteraction.getDragging()) return;
      // Native scrollend includes touch inertia. Keep a fallback for browsers
      // without it and gestures that stop a previous animation without moving.
      const waitForScrollEnd = taskTouch.current === 'released' && 'onscrollend' in viewport;
      timer = window.setTimeout(settle, waitForScrollEnd ? 350 : 120);
    };
    const interrupt = () => {
      if (taskTouch.current === 'released') taskTouch.current = null;
      // Stop any smooth alignment before a fresh wheel or swipe takes over.
      // Otherwise Chrome can restore the old position after the new input.
      if (scrollTarget.current !== null) {
        scrollTarget.current = null;
        viewport.scrollTo({ top: viewport.scrollTop, behavior: 'instant' });
      }
      scheduleSettle();
    };
    // Native panning sends pointercancel as soon as the browser takes over.
    // Touch events keep tracking the finger even during a long pause.
    const onTouchStart = () => {
      taskTouch.current = 'held';
      interrupt();
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.targetTouches.length) return;
      taskTouch.current = 'released';
      scheduleSettle();
    };
    const onScrollEnd = () => {
      // A wheel can emit scrollend for every tick. Keep its existing debounce.
      if (taskTouch.current === 'released') settle();
    };
    const sync = () => {
      const top = Math.round(viewport.scrollTop);
      if (top === scrollTarget.current) scrollTarget.current = null;
      const next = Math.max(0, Math.min(last, top / step));
      // Only an active completion effect needs to know when its row moves away.
      if ((completionPresentation.activeCount || liquidBurst) && Math.round(next) !== Math.round(motion.position)) {
        setLiquidScrollEpoch(value => value + 1);
      }
      motion.move(next);
      scheduleSettle();
    };
    sync();
    const unsubscribe = dragInteraction.subscribe(scheduleSettle);
    viewport.addEventListener('scroll', sync);
    viewport.addEventListener('scrollend', onScrollEnd);
    viewport.addEventListener('touchstart', onTouchStart, { passive: true });
    viewport.addEventListener('touchend', onTouchEnd, { passive: true });
    viewport.addEventListener('touchcancel', onTouchEnd, { passive: true });
    viewport.addEventListener('wheel', interrupt, { passive: true });
    viewport.addEventListener('pointerdown', interrupt, { passive: true });
    return () => {
      window.clearTimeout(timer);
      scrollTarget.current = null;
      unsubscribe();
      viewport.removeEventListener('scroll', sync);
      viewport.removeEventListener('scrollend', onScrollEnd);
      viewport.removeEventListener('touchstart', onTouchStart);
      viewport.removeEventListener('touchend', onTouchEnd);
      viewport.removeEventListener('touchcancel', onTouchEnd);
      viewport.removeEventListener('wheel', interrupt);
      viewport.removeEventListener('pointerdown', interrupt);
    };
  }, [completionPresentation, dragInteraction, last, liquidBurst, motion, taskViewport, scrollToRow, step]);
  // Eligibility changes after the save lock clears; metadata must not replay effects.
  const receipt = completionReceipt && completionFeedback?.id === completionReceipt.id
    ? { ...completionReceipt, ...completionFeedback } : completionReceipt;

  return (
    <div className={`tm-studio-runtime ${className}`} style={style}
      data-retro3d-mode={status.mode} data-studio-layout={layoutKey}
      data-studio-compatible={renderProfile.compatible}
      data-studio-lighting={realisticLighting ? 'realistic' : 'basic'}
      data-studio-liquid-enabled={completionLiquidEnabled && !capability.reducedMotion}
      data-studio-touch-drag={touchDragEnabled} data-studio-tilt={tilt.status}
      data-studio-interaction-blocked={sceneInteractionBlocked}
      data-studio-compact={compact || undefined}>
      {filtersOpen ? <div className="tm-studio-menu-backdrop" aria-hidden="true"
        onClick={(event) => { event.stopPropagation(); closeFilters(); }} /> : null}
      {filtersOpen ? <div ref={filtersRef} className="tm-studio-filter-popover" role="region"
        aria-label={ru ? 'Фильтры задач' : 'Task filters'}>
        <div className="tm-studio-filter-heading">
          <h2>{ru ? 'Фильтры задач' : 'Task filters'}</h2>
          <button type="button" onClick={closeFilters}
            aria-label={ru ? 'Закрыть фильтры' : 'Close filters'}>×</button>
        </div>
        {taskControls ? <label className="tm-studio-search">
          <span aria-hidden="true">⌕</span>
          <input type="search" value={taskControls.searchQuery}
            onChange={(event) => taskControls.onSearchChange(event.target.value)}
            placeholder={ru ? 'Найти задачу…' : 'Find a task…'}
            aria-label={ru ? 'Поиск задач' : 'Search tasks'} />
        </label> : null}
        {taskControls?.onOpenGlobalSearch ? <button type="button"
          onClick={() => { closeFilters(); taskControls.onOpenGlobalSearch?.(); }}>
          {ru ? 'Все результаты поиска' : 'All search results'}
        </button> : null}
        {taskControls ? <div className="tm-studio-filter-fields">
          <label>{ru ? 'Тип задачи' : 'Task type'}<select value={taskControls.filter}
            onChange={(event) => taskControls.onFilterChange(event.target.value as Retro3DTaskFilter)}>
            {(['all', 'daily', 'weekly', 'monthly', 'yearly', 'one-time'] as const).map((value, index) =>
              <option key={value} value={value}>{(ru ? ['Все задачи', 'Ежедневные', 'Еженедельные', 'Ежемесячные', 'Ежегодные', 'Разовые'] : ['All tasks', 'Daily', 'Weekly', 'Monthly', 'Yearly', 'One-time'])[index]}</option>)}
          </select></label>
          <label>{ru ? 'Порядок' : 'Sort by'}<select value={taskControls.sort}
            onChange={(event) => taskControls.onSortChange(event.target.value as Retro3DTaskSort)}>
            {(['manual', 'rarity', 'createdAt'] as const).map((value, index) =>
              <option key={value} value={value}>{(ru ? ['Вручную', 'Редкость', 'Дата создания'] : ['Manual', 'Rarity', 'Created date'])[index]}</option>)}
          </select></label>
        </div> : null}
        {taskTools}
      </div> : null}
      <div className="tm-studio-scroll" ref={containerRef} tabIndex={0} role="region"
        aria-label={ru ? 'Прокрутка списка задач' : 'Scroll task list'}
        onKeyDown={(event) => {
          if (sceneInteractionBlocked || (event.target !== event.currentTarget && event.target !== taskViewport)
            || event.altKey || event.ctrlKey || event.metaKey) return;
          // Read the current position directly so rapid keys do not wait for a 3D frame.
          const position = taskViewport ? Math.round(taskViewport.scrollTop) / step : motion.position;
          const next = event.key === 'ArrowDown' ? Math.floor(position) + 1
            : event.key === 'ArrowUp' ? Math.ceil(position) - 1
            : event.key === 'Home' ? 0 : event.key === 'End' ? last
            : event.key === 'PageDown' ? Math.round(position) + pageSize
            : event.key === 'PageUp' ? Math.round(position) - pageSize : null;
          if (next === null) return;
          event.preventDefault();
          scrollToRow(Math.max(0, Math.min(last, next)), false);
        }}>
        <div className="tm-studio-canvas-frame" style={{ width: canvasWidth, height: canvasHeight }}>
          {!reason && capability.checked && capability.supported ? (
            <StudioBoundary key={modelUrl} onError={setError}>
              <Canvas orthographic frameloop="demand" dpr={[1, renderProfile.maxDpr]}
                shadows={shadowConfig}
                gl={STUDIO_WEBGL_CONTEXT_ATTRIBUTES}
                events={(state) => ({
                  ...events(state),
                  compute(event, root) {
                    const bounds = root.gl.domElement.getBoundingClientRect();
                    const point = canvasPointer(event.clientX, event.clientY, bounds);
                    root.pointer.set(point.x, point.y);
                    root.raycaster.setFromCamera(root.pointer, root.camera);
                  }
                })}
                onCreated={({ gl }) => {
                  gl.outputColorSpace = SRGBColorSpace;
                  gl.toneMapping = ACESFilmicToneMapping;
                  gl.toneMappingExposure = 1.0;
                  gl.setClearColor(new Color('#293b48'), 0);
                }}>
                <ContextGuard onLost={handleContextLost} />
                <Suspense fallback={null}>
                  <StudioScene modelUrl={modelUrl} decoderConfig={decoderConfig} binding={displayBinding}
                    onAction={handleSceneAction} onLoaded={handleLoaded} narrow={narrow} tablet={tablet}
                    interactionBlocked={sceneInteractionBlocked}
                    onOpenNativeTasks={taskControls?.onOpenNativeTasks}
                    worldWidth={worldWidth} worldHeight={worldHeight} envelope={envelope} viewResetToken={viewResetToken} dragInteraction={dragInteraction}
                    touchDragEnabled={touchDragEnabled}
                    realisticLighting={realisticLighting}
                    completionLiquidEnabled={completionLiquidEnabled}
                    liquidBurst={liquidBurst} onLiquidSource={rememberLiquidSource} layoutKey={liquidContextKey}
                    filtersActive={filtersOpen || Boolean(taskControls && (
                      taskControls.searchQuery.trim() || taskControls.filter !== 'all' || taskControls.sort !== 'manual'))}
                    reducedMotion={capability.reducedMotion}
                    onFilters={handleFilters} showCompleted={showCompleted} setShowCompleted={setShowCompleted}
                    motion={motion} taskSurface={taskSurface} setTaskViewport={setTaskViewport}
                    scrollToRow={scrollToRow} completedTasks={completedTasks} />
                </Suspense>
              </Canvas>
            </StudioBoundary>
          ) : null}
          {status.mode !== 'ready' ? <div className="tm-studio-loading" role="status">
            <span className="tm-studio-loading-dot" />
            {status.mode === 'fallback' ? copy.fallback.reason[status.reason] : (ru ? 'Готовим ваш рабочий стол…' : 'Preparing your workspace…')}
            <button type="button" onClick={lighten}>{ru ? 'Лёгкий вид' : 'Lightweight'}</button>
          </div> : null}
        </div>
      </div>
      {receipt && status.mode === 'ready' ? <div key={receipt.id}
        className="tm-studio-completion-receipt" role="status" aria-live="polite" aria-atomic="true"
        data-studio-completion-receipt={receipt.taskId}>
        <span className="tm-studio-receipt-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5.5 12.5 4.25 4.25 8.75-9" /></svg></span>
        <strong>{receipt.message}</strong>
        {receipt.xpDelta > 0 ? <b>+{Math.round(receipt.xpDelta)} XP</b> : null}
        {receipt.completionEventId && receipt.canUndo ? <button type="button"
          disabled={sceneInteractionBlocked || receipt.undoPending || receipt.undoDisabled}
          onClick={() => handleSceneAction({ type: 'undo-completion', taskId: receipt.taskId,
            eventId: receipt.completionEventId!, objectName: 'STUDIO_ReceiptUndo', pointer: { clientX: 0, clientY: 0 } })}>
          {receipt.undoPending ? (ru ? 'Отменяем…' : 'Undoing…') : (ru ? 'Отменить' : 'Undo')}
        </button> : null}
      </div> : null}
      {accessibilityMode === 'companion' ? <Retro3DAccessibleCompanion
        binding={binding} onAction={handleCompanionAction} labels={ariaLabels} enableTaskEditing interactionBlocked={sceneInteractionBlocked}
        onOpenNativeTasks={taskControls?.onOpenNativeTasks} className="tm-studio-accessible" /> : null}
    </div>
  );
}
