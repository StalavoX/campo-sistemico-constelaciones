<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { FieldLine, FieldNode } from '../types';
import { figureStatusOptions } from '../types';
import { clampToField, getTwemojiAssetPath } from '../utils';

const props = withDefaults(defineProps<{
  nodes: FieldNode[];
  lines: FieldLine[];
  selectedNodeIds?: string[];
  selectedLineId?: string | null;
  connectMode?: boolean;
  firstConnectionNodeId?: string | null;
  snapToGrid?: boolean;
  theme?: 'dark' | 'light';
  /** Cada toque suma o quita figuras de la selección (útil en pantallas táctiles). */
  multiSelect?: boolean;
  /** Solo lectura: permite zoom y desplazamiento, pero no editar. */
  readonly?: boolean;
}>(), {
  selectedNodeIds: () => [],
  selectedLineId: null,
  connectMode: false,
  firstConnectionNodeId: null,
  snapToGrid: false,
  theme: 'dark',
  multiSelect: false,
  readonly: false,
});

const emit = defineEmits<{
  activate: [id: string, additive: boolean];
  selectLine: [id: string];
  deleteLine: [id: string];
  move: [id: string, x: number, y: number];
  dragEnd: [];
  editLabel: [id: string];
}>();

// Identificadores únicos por instancia: puede haber varios tableros en pantalla (comparación).
const uid = useId();
const ids = {
  glow: `${uid}-board-glow`,
  nodeGlow: `${uid}-node-glow`,
  arrowEnd: `${uid}-arrow-end`,
  arrowStart: `${uid}-arrow-start`,
  gaze: `${uid}-gaze-arrow`,
  gray: `${uid}-grayscale`,
};

const TICKS = Array.from({ length: 60 }, (_, index) => {
  const angle = (index / 60) * Math.PI * 2 - Math.PI / 2;
  const major = index % 5 === 0;
  const start = major ? 458 : 468;
  return {
    x1: 500 + Math.cos(angle) * start,
    y1: 500 + Math.sin(angle) * start,
    x2: 500 + Math.cos(angle) * 476,
    y2: 500 + Math.sin(angle) * 476,
    major,
  };
});

const HOURS = Array.from({ length: 12 }, (_, index) => {
  const hour = index === 0 ? 12 : index;
  const angle = (hour / 12) * Math.PI * 2 - Math.PI / 2;
  return { hour, x: 500 + Math.cos(angle) * 420, y: 500 + Math.sin(angle) * 420 };
});

const SPRITE_GAZE_VECTORS = [
  { x: -0.707, y: -0.707 },
  { x: 0, y: -1 },
  { x: 0.707, y: -0.707 },
  { x: -1, y: 0 },
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: -0.707, y: 0.707 },
  { x: 0, y: 1 },
  { x: 0.707, y: 0.707 },
];

const svgElement = ref<SVGSVGElement | null>(null);
const selectedSet = computed(() => new Set(props.selectedNodeIds));
const isSelected = (id: string) => selectedSet.value.has(id);
const showsLabelPlaceholder = (id: string) => !props.readonly && props.selectedNodeIds.length === 1 && isSelected(id);

// ---- Vista: zoom y desplazamiento -------------------------------------------
// La vista se describe por su centro y el nivel de zoom; el viewBox se deriva.
const MIN_ZOOM = 0.6;
const MAX_ZOOM = 4;
const zoom = ref(1);
const center = ref({ x: 500, y: 500 });
const viewBoxSize = computed(() => 1000 / zoom.value);
const viewBoxOrigin = computed(() => ({
  x: center.value.x - viewBoxSize.value / 2,
  y: center.value.y - viewBoxSize.value / 2,
}));
const currentViewBox = computed(() => `${viewBoxOrigin.value.x} ${viewBoxOrigin.value.y} ${viewBoxSize.value} ${viewBoxSize.value}`);
const canPan = computed(() => zoom.value > 1.001);

function clampZoom(value: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

function clampCenter(x: number, y: number) {
  const half = viewBoxSize.value / 2;
  if (half >= 500) return { x: 500, y: 500 };
  return {
    x: Math.min(1000 - half, Math.max(half, x)),
    y: Math.min(1000 - half, Math.max(half, y)),
  };
}

function setOrigin(x: number, y: number) {
  const half = viewBoxSize.value / 2;
  center.value = clampCenter(x + half, y + half);
}

/** Convierte coordenadas de pantalla a coordenadas del tablero según la vista actual. */
function clientToBoard(clientX: number, clientY: number) {
  const rect = svgElement.value?.getBoundingClientRect();
  if (!rect || !rect.width) return { x: 500, y: 500 };
  return {
    x: viewBoxOrigin.value.x + ((clientX - rect.left) / rect.width) * viewBoxSize.value,
    y: viewBoxOrigin.value.y + ((clientY - rect.top) / rect.height) * viewBoxSize.value,
  };
}

/** Ajusta la vista para que el punto `anchor` del tablero quede bajo el punto de pantalla indicado. */
function placeAnchor(anchor: { x: number; y: number }, clientX: number, clientY: number) {
  const rect = svgElement.value?.getBoundingClientRect();
  if (!rect || !rect.width) return;
  setOrigin(
    anchor.x - ((clientX - rect.left) / rect.width) * viewBoxSize.value,
    anchor.y - ((clientY - rect.top) / rect.height) * viewBoxSize.value,
  );
}

function setZoom(value: number) {
  zoom.value = clampZoom(value);
  center.value = clampCenter(center.value.x, center.value.y);
}

function zoomIn() {
  setZoom(zoom.value * 1.2);
}

function zoomOut() {
  setZoom(zoom.value / 1.2);
}

function resetZoom() {
  zoom.value = 1;
  center.value = { x: 500, y: 500 };
}

function onWheel(event: WheelEvent) {
  event.preventDefault();
  const anchor = clientToBoard(event.clientX, event.clientY);
  zoom.value = clampZoom(zoom.value * (event.deltaY < 0 ? 1.12 : 0.89));
  placeAnchor(anchor, event.clientX, event.clientY);
}

// ---- Punteros: arrastre de figuras, desplazamiento y pellizco ----------------
const DRAG_THRESHOLD = 6;
const pointers = new Map<number, { x: number; y: number }>();

interface DragState {
  pointerId: number;
  anchorId: string;
  startClient: { x: number; y: number };
  startPoint: { x: number; y: number };
  origins: Map<string, { x: number; y: number }>;
  moved: boolean;
  /** Al soltar sin mover, dejar seleccionada solo la figura tocada. */
  selectOnRelease: boolean;
}

interface PanState {
  pointerId: number;
  startClient: { x: number; y: number };
  startOrigin: { x: number; y: number };
  moved: boolean;
}

interface PinchState {
  startDistance: number;
  startZoom: number;
  anchor: { x: number; y: number };
}

const drag = ref<DragState | null>(null);
let pan: PanState | null = null;
let pinch: PinchState | null = null;
const draggingIds = computed(() => (drag.value?.moved ? new Set(drag.value.origins.keys()) : new Set<string>()));

function trackPointer(event: PointerEvent) {
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  try {
    svgElement.value?.setPointerCapture(event.pointerId);
  } catch {
    // Algunos navegadores ignoran la captura si el puntero ya se liberó
  }
}

function pointerPair() {
  const [first, second] = [...pointers.values()];
  if (!first || !second) return null;
  return {
    distance: Math.hypot(second.x - first.x, second.y - first.y) || 1,
    mid: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
  };
}

function beginPinch() {
  // Un segundo dedo cancela el arrastre en curso y pasa a zoom con dos dedos.
  if (drag.value?.moved) emit('dragEnd');
  drag.value = null;
  pan = null;
  const pair = pointerPair();
  if (!pair) return;
  pinch = { startDistance: pair.distance, startZoom: zoom.value, anchor: clientToBoard(pair.mid.x, pair.mid.y) };
}

function updatePinch() {
  const pair = pointerPair();
  if (!pinch || !pair) return;
  zoom.value = clampZoom(pinch.startZoom * (pair.distance / pinch.startDistance));
  placeAnchor(pinch.anchor, pair.mid.x, pair.mid.y);
}

function getBoardPoint(event: PointerEvent) {
  if (!svgElement.value) return { x: 500, y: 500 };
  const ctm = svgElement.value.getScreenCTM();
  if (!ctm) return clientToBoard(event.clientX, event.clientY);
  const point = svgElement.value.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  const transformed = point.matrixTransform(ctm.inverse());
  return { x: transformed.x, y: transformed.y };
}

function isAdditive(event: PointerEvent | KeyboardEvent) {
  return props.multiSelect || event.shiftKey || event.ctrlKey || event.metaKey;
}

function startNode(event: PointerEvent, node: FieldNode) {
  if (props.readonly) return;
  event.preventDefault();
  event.stopPropagation();
  trackPointer(event);
  if (pointers.size >= 2) {
    beginPinch();
    return;
  }
  if (props.connectMode) {
    emit('activate', node.id, false);
    return;
  }

  let group: string[];
  let selectOnRelease = false;
  if (isAdditive(event)) {
    const wasSelected = isSelected(node.id);
    emit('activate', node.id, true);
    if (wasSelected) return; // se quitó de la selección: no se arrastra
    group = [...props.selectedNodeIds, node.id];
  } else if (isSelected(node.id) && props.selectedNodeIds.length > 1) {
    group = [...props.selectedNodeIds];
    selectOnRelease = true;
  } else {
    emit('activate', node.id, false);
    group = [node.id];
  }

  const origins = new Map<string, { x: number; y: number }>();
  for (const id of group) {
    const item = props.nodes.find((candidate) => candidate.id === id);
    if (item) origins.set(id, { x: item.x, y: item.y });
  }
  drag.value = {
    pointerId: event.pointerId,
    anchorId: node.id,
    startClient: { x: event.clientX, y: event.clientY },
    startPoint: getBoardPoint(event),
    origins,
    moved: false,
    selectOnRelease,
  };
}

function onBoardPointerDown(event: PointerEvent) {
  const target = event.target as Element | null;
  if (target?.closest('[data-node-id], [data-line-id], .relation-badge, .relation-delete-btn, .field-relation line, button')) return;
  trackPointer(event);
  if (pointers.size >= 2) {
    beginPinch();
    return;
  }
  pan = {
    pointerId: event.pointerId,
    startClient: { x: event.clientX, y: event.clientY },
    startOrigin: { ...viewBoxOrigin.value },
    moved: false,
  };
}

function onPointerMove(event: PointerEvent) {
  if (pointers.has(event.pointerId)) pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

  if (pinch && pointers.size >= 2) {
    updatePinch();
    return;
  }

  const current = drag.value;
  if (current && event.pointerId === current.pointerId) {
    if (!current.moved && Math.hypot(event.clientX - current.startClient.x, event.clientY - current.startClient.y) < DRAG_THRESHOLD) return;
    current.moved = true;
    const anchorOrigin = current.origins.get(current.anchorId);
    if (!anchorOrigin) return;
    const point = getBoardPoint(event);
    let targetX = anchorOrigin.x + point.x - current.startPoint.x;
    let targetY = anchorOrigin.y + point.y - current.startPoint.y;
    if (props.snapToGrid) {
      targetX = Math.round(targetX / 20) * 20;
      targetY = Math.round(targetY / 20) * 20;
    }
    const dx = targetX - anchorOrigin.x;
    const dy = targetY - anchorOrigin.y;
    for (const [id, origin] of current.origins) {
      const next = clampToField(origin.x + dx, origin.y + dy);
      emit('move', id, next.x, next.y);
    }
    return;
  }

  if (pan && event.pointerId === pan.pointerId) {
    const dxPx = event.clientX - pan.startClient.x;
    const dyPx = event.clientY - pan.startClient.y;
    if (!pan.moved && Math.hypot(dxPx, dyPx) < DRAG_THRESHOLD) return;
    pan.moved = true;
    if (!canPan.value) return;
    const rect = svgElement.value?.getBoundingClientRect();
    if (!rect?.width) return;
    const unitsPerPixel = viewBoxSize.value / rect.width;
    setOrigin(pan.startOrigin.x - dxPx * unitsPerPixel, pan.startOrigin.y - dyPx * unitsPerPixel);
  }
}

function onPointerUp(event: PointerEvent) {
  pointers.delete(event.pointerId);
  if (svgElement.value?.hasPointerCapture(event.pointerId)) {
    try {
      svgElement.value.releasePointerCapture(event.pointerId);
    } catch {
      // noop
    }
  }

  if (pinch) {
    if (pointers.size < 2) pinch = null;
    return;
  }

  const current = drag.value;
  if (current && event.pointerId === current.pointerId) {
    if (current.moved) emit('dragEnd');
    else if (current.selectOnRelease && event.type === 'pointerup') emit('activate', current.anchorId, false);
    drag.value = null;
  }

  if (pan && event.pointerId === pan.pointerId) {
    const wasClick = !pan.moved && event.type === 'pointerup';
    pan = null;
    if (wasClick && !props.readonly && !props.connectMode) emit('activate', '', false);
  }
}

function selectLine(id: string) {
  if (!props.readonly) emit('selectLine', id);
}

function editLabel(id: string) {
  if (!props.readonly) emit('editLabel', id);
}

function onNodeKey(event: KeyboardEvent, node: FieldNode) {
  if (!props.readonly) emit('activate', node.id, isAdditive(event));
}

function statusOf(node: FieldNode) {
  return node.status && node.status !== 'present'
    ? figureStatusOptions.find((option) => option.value === node.status) ?? null
    : null;
}

function contentOpacity(node: FieldNode) {
  if (node.status === 'outside') return 0.38;
  if (node.status === 'excluded') return 0.5;
  return undefined;
}

function contentFilter(node: FieldNode) {
  return node.status === 'excluded' || node.status === 'deceased' ? `url(#${ids.gray})` : undefined;
}

function badgeWidth(label: string) {
  return Math.max(64, label.length * 7.4 + 22);
}

function figureTransform(node: FieldNode): string | undefined {
  const mirroredAsset = node.icon.endsWith('|mirror');
  if (node.rotation === 270 || mirroredAsset) return 'scale(-1 1)';
  if (node.rotation === 0) return 'rotate(-32 0 0)';
  if (node.rotation === 180) return 'rotate(32 0 0)';
  return undefined;
}

function spriteGazeVector(direction: number) {
  return SPRITE_GAZE_VECTORS[direction]!;
}

function getLineEndpoints(line: FieldLine) {
  const fromNode = props.nodes.find((node) => node.id === line.from);
  const toNode = props.nodes.find((node) => node.id === line.to);
  if (!fromNode || !toNode) return null;

  const dx = toNode.x - fromNode.x;
  const dy = toNode.y - fromNode.y;
  const distance = Math.hypot(dx, dy) || 1;
  const ux = dx / distance;
  const uy = dy / distance;

  const rFrom = (fromNode.figure || fromNode.sprite ? 44 : 38) * fromNode.scale;
  const rTo = (toNode.figure || toNode.sprite ? 44 : 38) * toNode.scale;

  const hasForwardArrow = line.arrow === 'forward' || line.arrow === 'both';
  const hasBackwardArrow = line.arrow === 'both';

  const x1 = Math.round(fromNode.x + ux * (hasBackwardArrow ? rFrom + 12 : 0));
  const y1 = Math.round(fromNode.y + uy * (hasBackwardArrow ? rFrom + 12 : 0));
  const x2 = Math.round(toNode.x - ux * (hasForwardArrow ? rTo + 12 : 0));
  const y2 = Math.round(toNode.y - uy * (hasForwardArrow ? rTo + 12 : 0));

  return { fromNode, toNode, x1, y1, x2, y2, hasForwardArrow, hasBackwardArrow };
}

function getLineMidpoint(line: FieldLine) {
  const fromNode = props.nodes.find((node) => node.id === line.from);
  const toNode = props.nodes.find((node) => node.id === line.to);
  if (!fromNode || !toNode) return null;
  return {
    x: Math.round((fromNode.x + toNode.x) / 2),
    y: Math.round((fromNode.y + toNode.y) / 2),
  };
}

function formatNodeLabel(name: string): { line1: string; line2?: string } {
  const trimmed = name.trim();
  if (trimmed.length <= 18) return { line1: trimmed };
  const words = trimmed.split(/\s+/);
  if (words.length <= 1) return { line1: `${trimmed.slice(0, 16)}…` };
  let line1 = '';
  let line2 = '';
  for (const word of words) {
    if (!line1 || `${line1} ${word}`.length <= 16) {
      line1 = line1 ? `${line1} ${word}` : word;
    } else if (!line2 || `${line2} ${word}`.length <= 16) {
      line2 = line2 ? `${line2} ${word}` : word;
    } else {
      line2 = `${line2.slice(0, 13)}…`;
      break;
    }
  }
  return { line1, line2: line2 || undefined };
}
</script>

<template>
  <div class="board-wrap" :class="{ 'is-connecting': connectMode, 'is-readonly': readonly, 'can-pan': canPan }">
    <svg
      ref="svgElement"
      class="field-board"
      :viewBox="currentViewBox"
      role="application"
      :aria-label="readonly ? 'Reloj sistémico (solo lectura).' : 'Reloj sistémico interactivo. Arrastra los elementos para cambiar su posición; arrastra el fondo para desplazarte cuando hay zoom.'"
      @wheel="onWheel"
      @pointerdown="onBoardPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    >
      <defs>
        <radialGradient :id="ids.glow" cx="50%" cy="45%" r="65%">
          <stop offset="0%" :stop-color="theme === 'light' ? '#ffffff' : '#253457'" />
          <stop offset="68%" :stop-color="theme === 'light' ? '#f8fafc' : '#121d32'" />
          <stop offset="100%" :stop-color="theme === 'light' ? '#e2e8f0' : '#0b1220'" />
        </radialGradient>
        <filter :id="ids.nodeGlow" x="-80%" y="-80%" width="260%" height="260%">
          <feGaussianBlur stdDeviation="7" result="blur" />
          <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>

        <!-- Marcadores para flechas direccionales en vínculos -->
        <marker
          :id="ids.arrowEnd"
          viewBox="0 0 10 10"
          refX="6"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto"
        >
          <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="context-stroke" />
        </marker>
        <marker
          :id="ids.arrowStart"
          viewBox="0 0 10 10"
          refX="2"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="context-stroke" />
        </marker>
        <marker :id="ids.gaze" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M 0 1 L 9 5 L 0 9 z" fill="#f59e0b" />
        </marker>
        <filter :id="ids.gray" color-interpolation-filters="sRGB">
          <feColorMatrix type="saturate" values="0" />
        </filter>
      </defs>

      <!-- Fondo interactivo completo del lienzo para capturar clics en cualquier punto fuera de figuras -->
      <rect x="0" y="0" width="1000" height="1000" fill="transparent" pointer-events="all" />

      <!-- Fondo y anillos del reloj sistémico fijo en el centro -->
      <circle cx="500" cy="500" r="486" :fill="theme === 'light' ? '#cbd5e1' : '#0b1220'" :stroke="theme === 'light' ? '#94a3b8' : '#64748b'" stroke-opacity=".45" stroke-width="2" />
      <circle cx="500" cy="500" r="475" :fill="`url(#${ids.glow})`" :stroke="theme === 'light' ? '#6366f1' : '#a5b4fc'" :stroke-opacity="theme === 'light' ? '.45' : '.32'" stroke-width="2" />
      <circle cx="500" cy="500" r="444" fill="none" stroke="#94a3b8" :stroke-opacity="theme === 'light' ? '.35' : '.13'" />

      <!-- Marcas de minutos/grados del reloj -->
      <line
        v-for="(tick, index) in TICKS"
        :key="`tick-${index}`"
        :x1="tick.x1"
        :y1="tick.y1"
        :x2="tick.x2"
        :y2="tick.y2"
        :stroke="tick.major ? (theme === 'light' ? '#4f46e5' : '#c7d2fe') : (theme === 'light' ? '#94a3b8' : '#64748b')"
        :stroke-opacity="tick.major ? (theme === 'light' ? '.7' : '.55') : (theme === 'light' ? '.4' : '.25')"
        :stroke-width="tick.major ? 2.5 : 1.2"
      />

      <!-- Zonas sistémicas concéntricas (núcleo, medio, exterior) -->
      <circle cx="500" cy="500" r="340" fill="none" :stroke="theme === 'light' ? '#4f46e5' : '#818cf8'" :stroke-opacity="theme === 'light' ? '.45' : '.28'" stroke-width="2" stroke-dasharray="5 9" />
      <circle cx="500" cy="500" r="184" fill="none" :stroke="theme === 'light' ? '#0284c7' : '#7dd3fc'" :stroke-opacity="theme === 'light' ? '.55' : '.28'" stroke-width="2" />

      <!-- Etiquetas horarias del reloj (1 a 12) -->
      <g v-for="entry in HOURS" :key="`hour-${entry.hour}`" class="clock-hour-label" aria-hidden="true">
        <circle :cx="entry.x" :cy="entry.y" r="22" />
        <text :x="entry.x" :y="entry.y + 6">{{ entry.hour }}</text>
      </g>

      <!-- Textos de orientación espacial en el reloj: Arriba, Abajo, Izquierda, Derecha -->
      <g class="clock-cardinals" aria-hidden="true">
        <text x="500" y="138" class="clock-cardinal-label" text-anchor="middle">Arriba</text>
        <text x="500" y="876" class="clock-cardinal-label" text-anchor="middle">Abajo</text>
        <text x="185" y="505" class="clock-cardinal-label" text-anchor="middle">Izquierda</text>
        <text x="815" y="505" class="clock-cardinal-label" text-anchor="middle">Derecha</text>
      </g>

      <!-- Vínculos / Relaciones entre figuras -->
      <g v-for="line in lines" :key="line.id" class="field-relation" :class="{ 'relation-selected': selectedLineId === line.id }">
        <template v-if="getLineEndpoints(line)">
          <!-- Zona de interacción táctil más amplia para facilitar clic/selección -->
          <line
            :x1="getLineEndpoints(line)!.x1"
            :y1="getLineEndpoints(line)!.y1"
            :x2="getLineEndpoints(line)!.x2"
            :y2="getLineEndpoints(line)!.y2"
            class="relation-hitbox"
            stroke="transparent"
            stroke-width="26"
            stroke-linecap="round"
            @click.stop="selectLine(line.id)"
          />
          <!-- Línea visible de la relación -->
          <line
            :x1="getLineEndpoints(line)!.x1"
            :y1="getLineEndpoints(line)!.y1"
            :x2="getLineEndpoints(line)!.x2"
            :y2="getLineEndpoints(line)!.y2"
            :stroke="line.color"
            :stroke-width="selectedLineId === line.id ? 4.5 : 3"
            :stroke-dasharray="line.kind === 'dashed' ? '8 6' : line.kind === 'dotted' ? '3 5' : undefined"
            :marker-end="getLineEndpoints(line)!.hasForwardArrow ? `url(#${ids.arrowEnd})` : undefined"
            :marker-start="getLineEndpoints(line)!.hasBackwardArrow ? `url(#${ids.arrowStart})` : undefined"
            stroke-linecap="round"
            @click.stop="selectLine(line.id)"
          />
          <!-- Etiqueta o nombre del vínculo con su frase -->
          <g
            v-if="getLineMidpoint(line) && (line.label || line.phrase)"
            class="relation-badge"
            :transform="`translate(${getLineMidpoint(line)!.x} ${getLineMidpoint(line)!.y})`"
            @click.stop="selectLine(line.id)"
          >
            <rect
              :x="-Math.max(50, Math.min(100, Math.max(line.label.length, (line.phrase || '').length) * 4.6))"
              :y="line.phrase ? -20 : -13"
              :width="Math.max(100, Math.min(200, Math.max(line.label.length, (line.phrase || '').length) * 9.2))"
              :height="line.phrase ? 40 : 26"
              rx="8"
              :fill="theme === 'light' ? '#ffffff' : '#0f172a'"
              :stroke="line.color"
              :stroke-width="selectedLineId === line.id ? 2 : 1"
            />
            <text :y="line.phrase ? -4 : 4" :fill="theme === 'light' ? '#0f172a' : '#f8fafc'">{{ line.label }}</text>
            <text v-if="line.phrase" y="12" class="relation-phrase-text" :fill="theme === 'light' ? '#6366f1' : '#a5b4fc'">{{ line.phrase }}</text>
          </g>
          <!-- Botón de eliminación rápida cuando el vínculo está seleccionado -->
          <g
            v-if="!readonly && selectedLineId === line.id && getLineMidpoint(line)"
            class="relation-delete-btn"
            :transform="`translate(${getLineMidpoint(line)!.x + Math.max(50, Math.min(100, Math.max(line.label.length, (line.phrase || '').length) * 4.6))} ${getLineMidpoint(line)!.y - (line.phrase ? 20 : 13)})`"
            role="button"
            aria-label="Eliminar vínculo"
            @click.stop="emit('deleteLine', line.id)"
          >
            <circle cx="0" cy="0" r="16" fill="#ef4444" stroke="#ffffff" stroke-width="2.5" />
            <text x="0" y="5" fill="#ffffff" text-anchor="middle" font-size="14" font-weight="bold">×</text>
          </g>
        </template>
      </g>

      <!-- Figuras y elementos en el campo -->
      <g
        v-for="node in nodes"
        :key="node.id"
        class="field-node"
        :class="{
          'node-selected': isSelected(node.id),
          'node-dragging': draggingIds.has(node.id),
          'node-connect-source': connectMode && firstConnectionNodeId === node.id
        }"
        :transform="`translate(${node.x} ${node.y})`"
        :data-node-id="node.id"
        :tabindex="readonly ? -1 : 0"
        role="button"
        :aria-label="`${node.name || 'Figura'}${statusOf(node) ? ` (${statusOf(node)!.label})` : ''}, posicionada en el tablero`"
        :aria-pressed="isSelected(node.id)"
        @pointerdown="startNode($event, node)"
        @keydown.enter.prevent="onNodeKey($event, node)"
        @keydown.space.prevent="onNodeKey($event, node)"
      >
        <!-- Flecha indicadora de orientación de la mirada -->
        <path
          v-if="!node.sprite"
          :d="`M 0 ${-52 - 13 * node.scale} L -8 ${-40 - 13 * node.scale} L 8 ${-40 - 13 * node.scale} Z`"
          fill="#a5b4fc"
          :transform="`rotate(${node.rotation})`"
        />
        <line
          v-if="node.sprite && node.sprite.direction !== 4"
          x1="0"
          y1="0"
          :x2="spriteGazeVector(node.sprite.direction).x * 68 * node.scale"
          :y2="spriteGazeVector(node.sprite.direction).y * 68 * node.scale"
          stroke="#f59e0b"
          stroke-width="3"
          stroke-dasharray="5 4"
          :marker-end="`url(#${ids.gaze})`"
          pointer-events="none"
        />

        <!-- Resplandor / Halo de origen en modo conexión -->
        <circle
          v-if="connectMode && firstConnectionNodeId === node.id"
          :r="(node.figure || node.sprite ? 52 : 46) * node.scale"
          fill="none"
          stroke="#38bdf8"
          stroke-width="4"
          stroke-dasharray="6 4"
          class="connect-pulse"
        />

        <!-- Halo de selección dorado para figuras con sprite (con fill="none" para transparencia total) -->
        <circle
          v-if="node.sprite && isSelected(node.id)"
          :r="46 * node.scale"
          fill="none"
          stroke="#fbbf24"
          :stroke-width="3.5 * node.scale"
          stroke-dasharray="6 3"
          :filter="`url(#${ids.nodeGlow})`"
          pointer-events="none"
        />

        <!-- Contenido visual: se atenúa o pasa a gris según el estado de la figura -->
        <g :opacity="contentOpacity(node)" :filter="contentFilter(node)">
        <!-- Base circular del elemento tradicional (iconos estándar) -->
        <circle
          v-if="!node.figure && !node.sprite"
          :r="(node.figure || node.sprite ? 42 : 36) * node.scale"
          :fill="node.color"
          :stroke="isSelected(node.id) ? '#fbbf24' : '#f8fafc'"
          :stroke-width="(isSelected(node.id) ? 5 : 3) * node.scale"
          :filter="`url(#${ids.nodeGlow})`"
        />

        <!-- Ilustración / Icono (Sapiens o Twemoji) -->
        <g v-if="!node.sprite" :transform="figureTransform(node)">
          <image
            :href="getTwemojiAssetPath(node.icon)"
            :class="{ 'sapiens-asset': node.icon.startsWith('sapiens:') }"
            :x="(node.figure ? -36 : -23) * node.scale"
            :y="(node.figure ? -36 : -23) * node.scale"
            :width="(node.figure ? 72 : 46) * node.scale"
            :height="(node.figure ? 72 : 46) * node.scale"
            preserveAspectRatio="xMidYMid meet"
            aria-hidden="true"
          />
        </g>
        <svg
          v-else-if="node.sprite.spriteSheet"
          :x="-36 * node.scale"
          :y="-36 * node.scale"
          :width="72 * node.scale"
          :height="72 * node.scale"
          :viewBox="`${node.sprite.direction % 3} ${Math.floor(node.sprite.direction / 3)} 1 1`"
          preserveAspectRatio="xMidYMid meet"
          overflow="hidden"
          aria-hidden="true"
        >
          <image :href="node.sprite.src" x="0" y="0" width="3" height="3" preserveAspectRatio="none" />
        </svg>
        <image
          v-else
          :href="node.sprite.src"
          :x="-36 * node.scale"
          :y="-36 * node.scale"
          :width="72 * node.scale"
          :height="72 * node.scale"
          preserveAspectRatio="xMidYMid meet"
          aria-hidden="true"
        />
        </g>

        <!-- Estado de la figura (excluida, fallecida, fuera del campo) -->
        <g
          v-if="statusOf(node)"
          class="node-status-badge"
          :transform="`translate(0 ${-40 * node.scale - 16})`"
          pointer-events="none"
        >
          <rect
            :x="-badgeWidth(statusOf(node)!.badge) / 2"
            y="-12"
            :width="badgeWidth(statusOf(node)!.badge)"
            height="24"
            rx="12"
            :fill="statusOf(node)!.color"
            stroke="#ffffff"
            stroke-opacity=".7"
          />
          <text y="4.5" fill="#ffffff" text-anchor="middle" font-family="Arial, sans-serif" font-size="12" font-weight="700">{{ statusOf(node)!.badge }}</text>
        </g>

        <!-- Etiqueta de información / rol (se muestra el texto ingresado o un recuadro editable si está seleccionada) -->
        <g
          v-if="node.name && node.name.trim()"
          class="node-label"
          role="button"
          tabindex="0"
          :aria-label="`Información: ${node.name}. Clic o doble clic para editar.`"
          @click.stop="editLabel(node.id)"
          @dblclick.stop="editLabel(node.id)"
        >
          <template v-if="formatNodeLabel(node.name).line2">
            <rect x="-96" :y="node.figure || node.sprite ? 50 : 43" width="192" height="46" rx="10" />
            <text :y="node.figure || node.sprite ? 68 : 61" font-weight="600">{{ formatNodeLabel(node.name).line1 }}</text>
            <text :y="node.figure || node.sprite ? 84 : 77" class="node-label-sub">{{ formatNodeLabel(node.name).line2 }}</text>
          </template>
          <template v-else>
            <rect x="-96" :y="node.figure || node.sprite ? 52 : 45" width="192" height="38" rx="10" />
            <text :y="node.figure || node.sprite ? 77 : 70">{{ formatNodeLabel(node.name).line1 }}</text>
          </template>
        </g>
        <g
          v-else-if="showsLabelPlaceholder(node.id)"
          class="node-label node-label-empty"
          role="button"
          tabindex="0"
          aria-label="Escribir información o rol para esta figura"
          @click.stop="editLabel(node.id)"
          @dblclick.stop="editLabel(node.id)"
        >
          <rect x="-86" :y="node.figure || node.sprite ? 52 : 45" width="172" height="36" rx="10" class="node-label-placeholder-rect" />
          <text :y="node.figure || node.sprite ? 75 : 68" class="node-label-placeholder-text">+ Escribir información</text>
        </g>
      </g>

      <!-- Punto central del sistema -->
      <circle class="board-center" cx="500" cy="500" r="9" />
    </svg>

    <!-- Controles flotantes de Zoom centrados -->
    <div class="board-zoom-controls" role="group" aria-label="Controles de zoom">
      <button type="button" class="zoom-btn" title="Acercar (+)" aria-label="Acercar tablero" @click="zoomIn">+</button>
      <button
        type="button"
        class="zoom-btn zoom-level"
        :title="zoom !== 1 ? 'Restablecer zoom al 100%' : 'Zoom actual'"
        aria-label="Restablecer zoom al 100%"
        @click="resetZoom"
      >
        {{ Math.round(zoom * 100) }}%
      </button>
      <button type="button" class="zoom-btn" title="Alejar (-)" aria-label="Alejar tablero" @click="zoomOut">−</button>
      <button
        v-if="zoom !== 1"
        type="button"
        class="zoom-btn zoom-reset"
        title="Restablecer zoom al 100%"
        aria-label="Restablecer zoom al 100%"
        @click="resetZoom"
      >
        ⊙
      </button>
    </div>

    <!-- Estado vacío inicial -->
    <div v-if="nodes.length === 0" class="board-empty" aria-hidden="true">
      <span class="empty-star">✧</span>
      <strong>{{ readonly ? 'Sin figuras' : 'Tu espacio de trabajo' }}</strong>
      <span v-if="!readonly">Elige una figura de la biblioteca para comenzar</span>
    </div>
  </div>
</template>

<style scoped>
.clock-cardinal-label {
  font-family: inherit;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 2.5px;
  text-transform: uppercase;
  fill: #818cf8;
  opacity: 0.65;
  pointer-events: none;
  user-select: none;
}

:global(.theme-light) .clock-cardinal-label {
  fill: #4f46e5;
  opacity: 0.75;
}

.board-zoom-controls {
  position: absolute;
  bottom: 14px;
  right: 14px;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 4px 6px;
  border: 1px solid var(--border, rgba(148, 163, 184, 0.2));
  border-radius: 10px;
  background: rgba(15, 23, 42, 0.82);
  backdrop-filter: blur(8px);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.24);
}

.zoom-btn {
  display: grid;
  place-items: center;
  min-width: 26px;
  height: 26px;
  padding: 0 4px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: #cbd5e1;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
  user-select: none;
}

.zoom-btn:hover {
  background: rgba(255, 255, 255, 0.12);
  color: #ffffff;
}

.zoom-btn.zoom-level {
  font-size: 11px;
  min-width: 38px;
  color: #a5b4fc;
}

.zoom-btn.zoom-reset {
  font-size: 14px;
  color: #fbbf24;
}

:global(.theme-light) .board-zoom-controls {
  background: rgba(255, 255, 255, 0.88);
  border-color: rgba(148, 163, 184, 0.35);
  box-shadow: 0 4px 16px rgba(15, 23, 42, 0.08);
}

:global(.theme-light) .zoom-btn {
  color: #334155;
}

:global(.theme-light) .zoom-btn:hover {
  background: rgba(15, 23, 42, 0.06);
  color: #0f172a;
}

:global(.theme-light) .zoom-btn.zoom-level {
  color: #4f46e5;
}
</style>
