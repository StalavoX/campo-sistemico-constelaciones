<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import FieldBoard from './components/FieldBoard.vue';
import SessionPicker from './components/SessionPicker.vue';
import SpriteCatalog from './components/SpriteCatalog.vue';
import UiIcon from './components/UiIcon.vue';
import { loadPreloadedSpriteLibrary, restoreLegacySpriteNodes } from './data/sprites';
import { updateAvailable } from './pwa';
import { listSessions, removeSession, saveAllSessions, saveSession } from './storage';
import type { FieldLine, FieldNode, FigureStatus, Session, SpriteLibraryItem } from './types';
import { figureStatusOptions, spriteDirections } from './types';
import { clampToField, cloneState, createSession, formatClockPosition, getOrientationLabel, getTwemojiAssetPath, NODE_NOTES_LIMIT, validateSession } from './utils';

type Snapshot = { nodes: FieldNode[]; lines: FieldLine[] };
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

const session = ref<Session>(createSession('Mi primera sesión'));
const sessions = ref<Session[]>([]);
const spriteLibrary = ref<SpriteLibraryItem[]>([]);
const spriteLibraryCount = computed(() => spriteLibrary.value.filter((item) => item.isLibraryPrimary !== false).length);
const selectedNodeIds = ref<string[]>([]);
/** Figura seleccionada cuando hay exactamente una; asignarla reemplaza la selección. */
const selectedNodeId = computed<string | null>({
  get: () => (selectedNodeIds.value.length === 1 ? selectedNodeIds.value[0]! : null),
  set: (id) => { selectedNodeIds.value = id ? [id] : []; },
});
const selectedLineId = ref<string | null>(null);
const multiSelectMode = ref(false);
const presenting = ref(false);
const mainBoardHost = ref<HTMLElement | null>(null);
const connectMode = ref(false);
const firstConnectionNode = ref<string | null>(null);
const snapToGrid = ref(false);
const showCatalog = ref(false);
const showDetails = ref(false);
const CATALOG_DEFAULT_WIDTH = 280;
const CATALOG_MIN_WIDTH = 190;
const CATALOG_MAX_WIDTH = 540;
const DETAILS_DEFAULT_WIDTH = 300;
const DETAILS_MIN_WIDTH = 220;
const DETAILS_MAX_WIDTH = 560;
const MIN_CENTER_WIDTH = 320;

function readStoredNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = Number(localStorage.getItem(key));
    if (!Number.isFinite(raw) || raw <= 0) return fallback;
    return Math.min(max, Math.max(min, Math.round(raw)));
  } catch {
    return fallback;
  }
}

function readStoredFlag(key: string, fallback = false): boolean {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    return localStorage.getItem(key) === '1';
  } catch {
    return fallback;
  }
}

function saveStoredSetting(key: string, value: string) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // noop
  }
}

const catalogWidth = ref(readStoredNumber('campo-sistemico-catalog-width', CATALOG_DEFAULT_WIDTH, CATALOG_MIN_WIDTH, CATALOG_MAX_WIDTH));
const detailsWidth = ref(readStoredNumber('campo-sistemico-details-width', DETAILS_DEFAULT_WIDTH, DETAILS_MIN_WIDTH, DETAILS_MAX_WIDTH));
const catalogCollapsed = ref(readStoredFlag('campo-sistemico-catalog-collapsed', false));
const detailsCollapsed = ref(readStoredFlag('campo-sistemico-details-collapsed', false));
const resizingSide = ref<'left' | 'right' | null>(null);
const workspaceEl = ref<HTMLElement | null>(null);

watch(catalogWidth, (value) => saveStoredSetting('campo-sistemico-catalog-width', String(value)));
watch(detailsWidth, (value) => saveStoredSetting('campo-sistemico-details-width', String(value)));
watch(catalogCollapsed, (value) => saveStoredSetting('campo-sistemico-catalog-collapsed', value ? '1' : '0'));
watch(detailsCollapsed, (value) => saveStoredSetting('campo-sistemico-details-collapsed', value ? '1' : '0'));

function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth <= 900;
}

function hideCatalogPanel() {
  if (isMobileViewport()) {
    showCatalog.value = false;
  } else {
    catalogCollapsed.value = true;
  }
}

function hideDetailsPanel() {
  if (isMobileViewport()) {
    showDetails.value = false;
  } else {
    detailsCollapsed.value = true;
  }
}

function clampPanelWidthsToViewport() {
  const totalWidth = workspaceEl.value?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 0);
  if (!totalWidth || isMobileViewport()) return;

  const rightSpace = detailsCollapsed.value ? 0 : detailsWidth.value;
  const maxLeft = Math.max(CATALOG_MIN_WIDTH, Math.min(CATALOG_MAX_WIDTH, totalWidth - rightSpace - MIN_CENTER_WIDTH));
  if (catalogWidth.value > maxLeft) catalogWidth.value = maxLeft;

  const leftSpace = catalogCollapsed.value ? 0 : catalogWidth.value;
  const maxRight = Math.max(DETAILS_MIN_WIDTH, Math.min(DETAILS_MAX_WIDTH, totalWidth - leftSpace - MIN_CENTER_WIDTH));
  if (detailsWidth.value > maxRight) detailsWidth.value = maxRight;
}

function adjustPanelWidthByStep(side: 'left' | 'right', delta: number) {
  const totalWidth = workspaceEl.value?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280);
  if (side === 'left') {
    const maxLeft = Math.max(CATALOG_MIN_WIDTH, Math.min(CATALOG_MAX_WIDTH, totalWidth - (detailsCollapsed.value ? 0 : detailsWidth.value) - MIN_CENTER_WIDTH));
    catalogWidth.value = Math.min(maxLeft, Math.max(CATALOG_MIN_WIDTH, catalogWidth.value + delta));
  } else {
    const maxRight = Math.max(DETAILS_MIN_WIDTH, Math.min(DETAILS_MAX_WIDTH, totalWidth - (catalogCollapsed.value ? 0 : catalogWidth.value) - MIN_CENTER_WIDTH));
    detailsWidth.value = Math.min(maxRight, Math.max(DETAILS_MIN_WIDTH, detailsWidth.value + delta));
  }
}

function resetPanelWidth(side: 'left' | 'right') {
  if (side === 'left') {
    catalogWidth.value = CATALOG_DEFAULT_WIDTH;
  } else {
    detailsWidth.value = DETAILS_DEFAULT_WIDTH;
  }
  clampPanelWidthsToViewport();
}

function onResizeMove(event: PointerEvent) {
  if (!resizingSide.value || !workspaceEl.value) return;
  const rect = workspaceEl.value.getBoundingClientRect();
  if (resizingSide.value === 'left') {
    const raw = event.clientX - rect.left;
    const maxLeft = Math.max(CATALOG_MIN_WIDTH, Math.min(CATALOG_MAX_WIDTH, rect.width - (detailsCollapsed.value ? 0 : detailsWidth.value) - MIN_CENTER_WIDTH));
    catalogWidth.value = Math.round(Math.min(maxLeft, Math.max(CATALOG_MIN_WIDTH, raw)));
  } else {
    const raw = rect.right - event.clientX;
    const maxRight = Math.max(DETAILS_MIN_WIDTH, Math.min(DETAILS_MAX_WIDTH, rect.width - (catalogCollapsed.value ? 0 : catalogWidth.value) - MIN_CENTER_WIDTH));
    detailsWidth.value = Math.round(Math.min(maxRight, Math.max(DETAILS_MIN_WIDTH, raw)));
  }
}

function stopResize() {
  if (!resizingSide.value) return;
  resizingSide.value = null;
  window.removeEventListener('pointermove', onResizeMove);
  window.removeEventListener('pointerup', stopResize);
  window.removeEventListener('pointercancel', stopResize);
}

function startResize(side: 'left' | 'right', event: PointerEvent) {
  if (isMobileViewport()) return;
  event.preventDefault();
  resizingSide.value = side;
  window.addEventListener('pointermove', onResizeMove);
  window.addEventListener('pointerup', stopResize);
  window.addEventListener('pointercancel', stopResize);
}

const largeText = ref(false);
const theme = ref<'dark' | 'light'>(
  (typeof localStorage !== 'undefined' && localStorage.getItem('campo-sistemico-theme') === 'light') ? 'light' : 'dark',
);
const isDark = computed(() => theme.value === 'dark');

function toggleTheme() {
  theme.value = theme.value === 'dark' ? 'light' : 'dark';
  try {
    localStorage.setItem('campo-sistemico-theme', theme.value);
  } catch {
    // noop
  }
}
const saveStatus = ref<'saved' | 'saving' | 'error'>('saved');
const toastMessage = ref('');
const installEvent = ref<InstallEvent | null>(null);
const reportVisible = ref(false);
const reportImage = ref('');
const importInput = ref<HTMLInputElement | null>(null);
const importBackupInput = ref<HTMLInputElement | null>(null);
const nodeNameInput = ref<HTMLInputElement | null>(null);
let saveTimer = 0;
let toastTimer = 0;
let keyboardMoveTimer = 0;
const HISTORY_LIMIT = 100;
const history = ref<Snapshot[]>([]);
const historyIndex = ref(-1);

const directions = [
  { rotation: 0, label: 'Arriba', icon: 'up' },
  { rotation: 90, label: 'Derecha', icon: 'right' },
  { rotation: 180, label: 'Abajo', icon: 'down' },
  { rotation: 270, label: 'Izquierda', icon: 'left' },
] as const;

const quickColors = [
  '#6366f1',
  '#d8799e',
  '#628bd2',
  '#9373c5',
  '#14b8a6',
  '#10b981',
  '#ec8a62',
  '#e7aa56',
  '#64748b',
  '#ef4444',
];

const relationshipPresets = [
  { label: 'Apoyo', kind: 'solid' as const, arrow: 'none' as const, color: '#6366f1' },
  { label: 'Tensión / Conflicto', kind: 'dashed' as const, arrow: 'both' as const, color: '#f43f5e' },
  { label: 'Distancia / Corte', kind: 'dotted' as const, arrow: 'none' as const, color: '#94a3b8' },
  { label: 'Mirada hacia', kind: 'solid' as const, arrow: 'forward' as const, color: '#38bdf8' },
  { label: 'Lealtad invisible', kind: 'dashed' as const, arrow: 'forward' as const, color: '#a855f7' },
];

const selectedNode = computed(() => session.value.nodes.find((node) => node.id === selectedNodeId.value) ?? null);
const selectedLine = computed(() => session.value.lines.find((line) => line.id === selectedLineId.value) ?? null);
const totalCount = computed(() => session.value.nodes.length);

function showToast(message: string) {
  toastMessage.value = message;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { toastMessage.value = ''; }, 3200);
}

function resetHistory() {
  history.value = [cloneState({ nodes: session.value.nodes, lines: session.value.lines })];
  historyIndex.value = 0;
}

function commitHistory() {
  const next = cloneState({ nodes: session.value.nodes, lines: session.value.lines });
  if (JSON.stringify(history.value[historyIndex.value]) === JSON.stringify(next)) return;
  history.value = history.value.slice(0, historyIndex.value + 1);
  history.value.push(next);
  if (history.value.length > HISTORY_LIMIT) history.value.splice(0, history.value.length - HISTORY_LIMIT);
  historyIndex.value = history.value.length - 1;
}

// Los movimientos con flechas se agrupan en un solo paso de historial.
function flushKeyboardMove() {
  if (!keyboardMoveTimer) return;
  window.clearTimeout(keyboardMoveTimer);
  keyboardMoveTimer = 0;
  commitHistory();
}

function cleanDanglingSelection() {
  const existing = new Set(session.value.nodes.map((node) => node.id));
  if (selectedNodeIds.value.some((id) => !existing.has(id))) {
    selectedNodeIds.value = selectedNodeIds.value.filter((id) => existing.has(id));
  }
  if (selectedLineId.value && !session.value.lines.some((l) => l.id === selectedLineId.value)) {
    selectedLineId.value = null;
  }
}

function undo() {
  flushKeyboardMove();
  if (historyIndex.value <= 0) return;
  historyIndex.value -= 1;
  Object.assign(session.value, cloneState(history.value[historyIndex.value]!));
  cleanDanglingSelection();
}

function redo() {
  flushKeyboardMove();
  if (historyIndex.value >= history.value.length - 1) return;
  historyIndex.value += 1;
  Object.assign(session.value, cloneState(history.value[historyIndex.value]!));
  cleanDanglingSelection();
}

function scheduleSave() {
  saveStatus.value = 'saving';
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { void persistSession(); }, 500);
}

async function persistSession() {
  session.value.updatedAt = new Date().toISOString();
  try {
    await saveSession(cloneState(session.value));
    const index = sessions.value.findIndex((item) => item.id === session.value.id);
    if (index === -1) sessions.value.unshift(cloneState(session.value));
    else sessions.value[index] = cloneState(session.value);
    saveStatus.value = 'saved';
  } catch (error) {
    saveStatus.value = 'error';
    showToast(`No se pudo guardar localmente: ${error instanceof Error ? error.message : 'error desconocido'}`);
  }
}

let watchedSessionId = session.value.id;

watch(() => JSON.stringify({
  id: session.value.id,
  name: session.value.name,
  facilitator: session.value.facilitator,
  client: session.value.client,
  objective: session.value.objective,
  fieldQuestion: session.value.fieldQuestion,
  consent: session.value.consent,
  notes: session.value.notes,
  closing: session.value.closing,
  nodes: session.value.nodes,
  lines: session.value.lines,
}), () => {
  // Cambiar de sesión (abrir, crear, duplicar, importar) no cuenta como edición:
  // así abrir una sesión no altera su fecha ni su orden en la lista.
  if (session.value.id !== watchedSessionId) {
    watchedSessionId = session.value.id;
    return;
  }
  scheduleSave();
});

function addSpriteNode(sprite: SpriteLibraryItem) {
  const index = session.value.nodes.length;
  const angle = index * 2.399963;
  const distance = Math.min(350, 150 + index * 8);
  const node: FieldNode = {
    id: crypto.randomUUID(),
    name: '',
    icon: '⭐',
    color: '#6366f1',
    sprite: { src: sprite.src, direction: 4, spriteSheet: sprite.spriteSheet },
    x: Math.round(500 + Math.cos(angle) * distance),
    y: Math.round(500 + Math.sin(angle) * distance),
    rotation: 0,
    scale: 2.0,
  };
  session.value.nodes.push(node);
  selectedNodeId.value = node.id;
  selectedLineId.value = null;
  commitHistory();
  showCatalog.value = false;
}

function restoreSessionSpritePreviews(source: Session): Session {
  const library = spriteLibrary.value;
  return { ...source, nodes: restoreLegacySpriteNodes(source.nodes, library) };
}

function activateNode(id: string, additive = false) {
  if (!id) {
    selectedNodeId.value = null;
    selectedLineId.value = null;
    if (isMobileViewport()) showDetails.value = true;
    return;
  }
  if (!connectMode.value) {
    if (additive) {
      selectedNodeIds.value = selectedNodeIds.value.includes(id)
        ? selectedNodeIds.value.filter((item) => item !== id)
        : [...selectedNodeIds.value, id];
    } else {
      selectedNodeId.value = id;
    }
    selectedLineId.value = null;
    if (isMobileViewport()) showDetails.value = true;
    return;
  }
  if (!firstConnectionNode.value) {
    firstConnectionNode.value = id;
    selectedNodeId.value = id;
    showToast('Selecciona el segundo elemento para crear el vínculo.');
  } else if (firstConnectionNode.value !== id) {
    if (session.value.lines.some((line) => (line.from === firstConnectionNode.value && line.to === id) || (line.from === id && line.to === firstConnectionNode.value))) {
      showToast('Ya existe un vínculo entre estos elementos.');
    } else {
      session.value.lines.push({
        id: crypto.randomUUID(),
        from: firstConnectionNode.value,
        to: id,
        kind: 'solid',
        arrow: 'none',
        label: 'Vínculo',
        color: '#a5b4fc',
      });
      selectedLineId.value = session.value.lines.at(-1)!.id;
      selectedNodeId.value = null;
      commitHistory();
      if (isMobileViewport()) showDetails.value = true;
    }
    connectMode.value = false;
    firstConnectionNode.value = null;
  }
}

function toggleConnect() {
  connectMode.value = !connectMode.value;
  firstConnectionNode.value = null;
  if (connectMode.value) multiSelectMode.value = false;
  if (connectMode.value) showToast('Elige dos elementos para conectarlos.');
}

function moveNode(id: string, x: number, y: number) {
  const node = session.value.nodes.find((item) => item.id === id);
  if (node) {
    const next = clampToField(x, y);
    node.x = next.x;
    node.y = next.y;
  }
}

function handleStagePointerDown(event: PointerEvent) {
  const target = event.target as HTMLElement | null;
  // El tablero gestiona sus propios clics (incluido el desplazamiento con zoom).
  if (target?.closest('.board-wrap, [data-node-id], [data-line-id], button, a, input, textarea, .canvas-toolbar, .presentation-bar, .panel-reopen-tab')) {
    return;
  }
  if (!connectMode.value) {
    selectedNodeId.value = null;
    selectedLineId.value = null;
    if (isMobileViewport()) showDetails.value = true;
  }
}

async function editNodeLabel(id: string) {
  if (!session.value.nodes.some((item) => item.id === id)) return;
  selectedNodeId.value = id;
  selectedLineId.value = null;
  showDetails.value = true;
  await nextTick();
  nodeNameInput.value?.focus();
  nodeNameInput.value?.select();
}

function deleteSelected() {
  if (selectedNodeIds.value.length) {
    const removed = new Set(selectedNodeIds.value);
    session.value.nodes = session.value.nodes.filter((node) => !removed.has(node.id));
    session.value.lines = session.value.lines.filter((line) => !removed.has(line.from) && !removed.has(line.to));
    selectedNodeIds.value = [];
    commitHistory();
    if (removed.size > 1) showToast(`Se eliminaron ${removed.size} figuras.`);
  } else if (selectedLineId.value) {
    session.value.lines = session.value.lines.filter((line) => line.id !== selectedLineId.value);
    selectedLineId.value = null;
    commitHistory();
  }
}

/** Duplica las figuras seleccionadas (y los vínculos entre ellas) y selecciona las copias. */
function duplicateSelected() {
  if (!selectedNodeIds.value.length) return;
  const chosen = new Set(selectedNodeIds.value);
  const idMap = new Map<string, string>();
  const copies: FieldNode[] = [];
  for (const node of session.value.nodes) {
    if (!chosen.has(node.id)) continue;
    const copy = cloneState(node);
    copy.id = crypto.randomUUID();
    const position = clampToField(node.x + 40, node.y + 40);
    copy.x = position.x;
    copy.y = position.y;
    idMap.set(node.id, copy.id);
    copies.push(copy);
  }
  const lineCopies = session.value.lines
    .filter((line) => idMap.has(line.from) && idMap.has(line.to))
    .map((line) => ({ ...cloneState(line), id: crypto.randomUUID(), from: idMap.get(line.from)!, to: idMap.get(line.to)! }));
  session.value.nodes.push(...copies);
  session.value.lines.push(...lineCopies);
  selectedNodeIds.value = copies.map((node) => node.id);
  selectedLineId.value = null;
  commitHistory();
  showToast(copies.length === 1 ? 'Figura duplicada.' : `Se duplicaron ${copies.length} figuras.`);
}

function selectAllNodes() {
  selectedNodeIds.value = session.value.nodes.map((node) => node.id);
  selectedLineId.value = null;
  showDetails.value = true;
}

const selectedNodes = computed(() => {
  const chosen = new Set(selectedNodeIds.value);
  return session.value.nodes.filter((node) => chosen.has(node.id));
});

function setStatus(nodes: FieldNode[], status: FigureStatus) {
  for (const node of nodes) {
    if (status === 'present') delete node.status;
    else node.status = status;
  }
  commitHistory();
}

function statusLabel(node: FieldNode) {
  return figureStatusOptions.find((option) => option.value === (node.status ?? 'present'))?.label ?? 'Presente';
}

function toggleMultiSelect() {
  multiSelectMode.value = !multiSelectMode.value;
  if (multiSelectMode.value) {
    connectMode.value = false;
    firstConnectionNode.value = null;
    showToast('Toca las figuras para agregarlas o quitarlas de la selección.');
  }
}

// ---- Modo presentación ----------------------------------------------------------
async function enterPresentation() {
  presenting.value = true;
  showCatalog.value = false;
  showDetails.value = false;
  connectMode.value = false;
  firstConnectionNode.value = null;
  try {
    if (document.fullscreenEnabled && !document.fullscreenElement) await document.documentElement.requestFullscreen();
  } catch {
    // Sin pantalla completa (p. ej. iPhone) el modo presentación sigue funcionando dentro de la ventana.
  }
}

async function exitPresentation() {
  presenting.value = false;
  if (document.fullscreenElement) {
    try {
      await document.exitFullscreen();
    } catch {
      // noop
    }
  }
}

function onFullscreenChange() {
  if (!document.fullscreenElement && presenting.value) presenting.value = false;
}

// ---- Nueva versión ---------------------------------------------------------------
function dismissUpdate() {
  updateAvailable.value = false;
}

async function reloadForUpdate() {
  window.clearTimeout(saveTimer);
  await persistSession();
  window.location.reload();
}

function deleteLineById(lineId: string) {
  session.value.lines = session.value.lines.filter((line) => line.id !== lineId);
  if (selectedLineId.value === lineId) selectedLineId.value = null;
  commitHistory();
  showToast('Vínculo eliminado');
}

function applyLinePreset(preset: typeof relationshipPresets[number]) {
  if (!selectedLine.value) return;
  selectedLine.value.label = preset.label;
  selectedLine.value.kind = preset.kind;
  selectedLine.value.arrow = preset.arrow;
  selectedLine.value.color = preset.color;
  commitHistory();
}

async function createNewSession() {
  window.clearTimeout(saveTimer);
  await persistSession();
  const next = createSession(`Sesión ${new Date().toLocaleDateString('es')}`);
  session.value = next;
  sessions.value.unshift(cloneState(next));
  await persistSession();
  resetHistory();
  selectedNodeId.value = null;
  selectedLineId.value = null;
}

async function duplicateSession() {
  window.clearTimeout(saveTimer);
  await persistSession();
  const copy = cloneState(session.value);
  copy.id = crypto.randomUUID();
  copy.name = `${copy.name} (Solución)`;
  copy.createdAt = new Date().toISOString();
  copy.updatedAt = copy.createdAt;
  session.value = copy;
  sessions.value.unshift(cloneState(copy));
  await persistSession();
  resetHistory();
  selectedNodeId.value = null;
  selectedLineId.value = null;
  showToast('Se duplicó la constelación como imagen de solución.');
}

async function switchSession(id: string) {
  const chosen = sessions.value.find((item) => item.id === id);
  if (!chosen || chosen.id === session.value.id) return;
  window.clearTimeout(saveTimer);
  await persistSession();
  session.value = restoreSessionSpritePreviews(cloneState(chosen));
  resetHistory();
  selectedNodeId.value = null;
  selectedLineId.value = null;
}

async function deleteSession() {
  if (!window.confirm(`¿Eliminar la sesión «${session.value.name}» de este dispositivo?`)) return;
  window.clearTimeout(saveTimer);
  try {
    await removeSession(session.value.id);
    sessions.value = sessions.value.filter((item) => item.id !== session.value.id);
    if (sessions.value.length) {
      session.value = restoreSessionSpritePreviews(cloneState(sessions.value[0]!));
    } else {
      const next = createSession('Mi primera sesión');
      session.value = next;
      sessions.value = [cloneState(next)];
      await saveSession(cloneState(next));
    }
    resetHistory();
    showToast('Sesión eliminada de este dispositivo.');
  } catch (error) {
    showToast(`No se pudo eliminar: ${error instanceof Error ? error.message : 'error desconocido'}`);
  }
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportJson() {
  downloadBlob(new Blob([JSON.stringify(session.value, null, 2)], { type: 'application/json' }), `${safeFileName(session.value.name)}.json`);
  showToast('Sesión exportada como JSON.');
}

function exportAllSessionsJson() {
  const payload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    sessions: sessions.value,
  };
  downloadBlob(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
    `respaldo-completo-campo-sistemico-${new Date().toISOString().slice(0, 10)}.json`,
  );
  showToast(`Respaldo de ${sessions.value.length} sesiones exportado.`);
}

function safeFileName(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9-_]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'sesion';
}

async function importJson(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const imported = restoreSessionSpritePreviews(validateSession(JSON.parse(await file.text())));
    imported.id = crypto.randomUUID();
    imported.name = `${imported.name} (importada)`;
    imported.createdAt = new Date().toISOString();
    imported.updatedAt = imported.createdAt;
    window.clearTimeout(saveTimer);
    await persistSession();
    session.value = imported;
    sessions.value.unshift(cloneState(imported));
    await persistSession();
    resetHistory();
    selectedNodeId.value = null;
    selectedLineId.value = null;
    showToast('Sesión importada correctamente.');
  } catch (error) {
    showToast(`No se pudo importar: ${error instanceof Error ? error.message : 'archivo inválido'}`);
  } finally {
    input.value = '';
  }
}

async function importBackup(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const rawList: unknown[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed.sessions) ? parsed.sessions : [];
    if (!rawList.length) throw new Error('El archivo no contiene un listado de sesiones válido.');

    const validList = rawList.map((item) => restoreSessionSpritePreviews(validateSession(item)));
    const existingIds = new Set(sessions.value.map((s) => s.id));
    let importedCount = 0;
    for (const item of validList) {
      if (existingIds.has(item.id)) {
        item.id = crypto.randomUUID();
        item.name = `${item.name} (respaldo)`;
      }
      sessions.value.unshift(cloneState(item));
      existingIds.add(item.id);
      importedCount += 1;
    }
    await saveAllSessions(sessions.value);
    showToast(`Se restauraron ${importedCount} sesiones del respaldo.`);
  } catch (error) {
    showToast(`Error al restaurar respaldo: ${error instanceof Error ? error.message : 'archivo inválido'}`);
  } finally {
    input.value = '';
  }
}

async function imageToDataUrl(source: string): Promise<string> {
  const response = await fetch(source);
  if (!response.ok) throw new Error(`No se pudo cargar la imagen del tablero (${source}).`);
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error(`No se pudo leer la imagen (${source}).`));
    reader.readAsDataURL(blob);
  });
}

function mainBoardSvg(): SVGSVGElement | null {
  return mainBoardHost.value?.querySelector<SVGSVGElement>('svg.field-board') ?? null;
}

async function svgDataUrl(svg: SVGSVGElement | null = mainBoardSvg()): Promise<string> {
  if (!svg) throw new Error('No se encontró el tablero para exportar.');
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', '1000');
  clone.setAttribute('height', '1000');
  clone.setAttribute('viewBox', '0 0 1000 1000');
  clone.querySelectorAll('[tabindex]').forEach((element) => element.removeAttribute('tabindex'));

  // Limpiar estilos e indicadores de selección o conexión activa en la exportación
  clone.querySelectorAll('.node-selected, .relation-selected, .node-connect-source').forEach((el) => {
    el.classList.remove('node-selected', 'relation-selected', 'node-connect-source');
  });
  // Quitar controles de edición que no forman parte del mapa
  clone.querySelectorAll('.relation-hitbox, .connect-pulse, .relation-delete-btn, .node-label-empty')
    .forEach((el) => el.remove());
  clone.querySelectorAll('[stroke="#fbbf24"]').forEach((element) => {
    // Halo de selección de los personajes: se elimina. Borde de los iconos: vuelve a su color normal.
    if (element.getAttribute('fill') === 'none') {
      element.remove();
      return;
    }
    element.setAttribute('stroke', '#f8fafc');
    element.setAttribute('stroke-width', '3');
  });

  const styles = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  styles.textContent = `
    .clock-hour-label circle { fill: ${isDark.value ? '#0f172a' : '#ffffff'}; fill-opacity: .92; stroke: #94a3b8; stroke-opacity: .4; }
    .clock-hour-label text { fill: ${isDark.value ? '#c7d2fe' : '#312e81'}; text-anchor: middle; font: 600 18px Arial, sans-serif; }
    .node-label rect { fill: ${isDark.value ? '#080d19' : '#ffffff'}; fill-opacity: .95; stroke: #94a3b8; stroke-opacity: .42; }
    .node-label text { fill: ${isDark.value ? '#f8fafc' : '#0f172a'}; text-anchor: middle; font: 600 18px Arial, sans-serif; }
    .node-label text.node-label-sub { fill: ${isDark.value ? '#cbd5e1' : '#475569'}; font: 500 13px Arial, sans-serif; }
    .clock-cardinal-label { fill: ${isDark.value ? '#818cf8' : '#4f46e5'}; opacity: .7; font: 700 13px Arial, sans-serif; letter-spacing: 2.5px; text-transform: uppercase; }
    .relation-badge text { text-anchor: middle; font: 600 13px Arial, sans-serif; }
    .relation-badge text.relation-phrase-text { font: italic 500 11px Arial, sans-serif; }
    .board-center { fill: #818cf8; stroke: ${isDark.value ? '#e0e7ff' : '#312e81'}; stroke-width: 3; }
  `;
  clone.insertBefore(styles, clone.firstChild);
  // Incrusta cada imagen como data URL con su tipo real (PNG, SVG, WebP…);
  // una misma imagen usada por varias figuras se descarga una sola vez.
  const embedded = new Map<string, Promise<string>>();
  await Promise.all(Array.from(clone.querySelectorAll('image')).map(async (image) => {
    const source = image.getAttribute('href');
    if (!source) throw new Error('Un icono del tablero no tiene una ruta de imagen.');
    if (source.startsWith('data:')) return;
    if (!embedded.has(source)) embedded.set(source, imageToDataUrl(source));
    image.setAttribute('href', await embedded.get(source)!);
  }));
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`;
}

async function exportPng() {
  try {
    const image = new Image();
    image.src = await svgDataUrl();
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 1600;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No se pudo crear el lienzo de exportación.');
    context.fillStyle = isDark.value ? '#0b1020' : '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) => result ? resolve(result) : reject(new Error('No se pudo generar la imagen PNG.')), 'image/png'));
    downloadBlob(blob, `${safeFileName(session.value.name)}.png`);
    showToast('Mapa exportado como PNG.');
  } catch (error) {
    showToast(`No se pudo exportar la imagen: ${error instanceof Error ? error.message : 'error desconocido'}`);
  }
}

async function printReport() {
  try {
    reportImage.value = await svgDataUrl();
    reportVisible.value = true;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    window.print();
  } catch (error) {
    showToast(`No se pudo preparar el informe: ${error instanceof Error ? error.message : 'error desconocido'}`);
  } finally {
    reportVisible.value = false;
  }
}

function handleKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement;
  const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target.isContentEditable;
  const modifier = event.ctrlKey || event.metaKey;
  if (!typing && modifier && event.key.toLowerCase() === 'd') {
    event.preventDefault();
    duplicateSelected();
  } else if (!typing && modifier && event.key.toLowerCase() === 'a') {
    event.preventDefault();
    selectAllNodes();
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    event.shiftKey ? redo() : undo();
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    redo();
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    window.clearTimeout(saveTimer);
    void persistSession();
  } else if (!typing && selectedNodes.value.length && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault();
    const step = snapToGrid.value ? 20 : 10;
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    for (const node of selectedNodes.value) {
      const next = clampToField(node.x + dx, node.y + dy);
      node.x = next.x;
      node.y = next.y;
    }
    window.clearTimeout(keyboardMoveTimer);
    keyboardMoveTimer = window.setTimeout(flushKeyboardMove, 600);
  } else if (!typing && (event.key === 'Delete' || event.key === 'Backspace')) {
    deleteSelected();
  } else if (event.key === 'Escape') {
    if (presenting.value) {
      void exitPresentation();
      return;
    }
    multiSelectMode.value = false;
    selectedNodeId.value = null;
    selectedLineId.value = null;
    connectMode.value = false;
    firstConnectionNode.value = null;
  }
}

async function installApp() {
  if (!installEvent.value) return;
  await installEvent.value.prompt();
  installEvent.value = null;
}

function onBeforeInstall(event: Event) {
  event.preventDefault();
  installEvent.value = event as InstallEvent;
}

onMounted(async () => {
  window.addEventListener('keydown', handleKeydown);
  window.addEventListener('beforeinstallprompt', onBeforeInstall);
  document.addEventListener('fullscreenchange', onFullscreenChange);
  window.addEventListener('resize', clampPanelWidthsToViewport);
  clampPanelWidthsToViewport();
  try {
    spriteLibrary.value = await loadPreloadedSpriteLibrary();
  } catch (error) {
    showToast(`No se pudo cargar la biblioteca: ${error instanceof Error ? error.message : 'error desconocido'}`);
  }
  try {
    sessions.value = await listSessions();
    if (sessions.value.length) {
      session.value = restoreSessionSpritePreviews(cloneState(sessions.value[0]!));
    }
    else {
      sessions.value = [cloneState(session.value)];
      await saveSession(cloneState(session.value));
    }
  } catch (error) {
    saveStatus.value = 'error';
    showToast(`No se pudo abrir el almacenamiento local: ${error instanceof Error ? error.message : 'error desconocido'}`);
  }
  resetHistory();
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown);
  window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  document.removeEventListener('fullscreenchange', onFullscreenChange);
  window.removeEventListener('resize', clampPanelWidthsToViewport);
  stopResize();
  window.clearTimeout(saveTimer);
  window.clearTimeout(toastTimer);
  window.clearTimeout(keyboardMoveTimer);
});
</script>

<template>
  <div class="app-shell" :class="{ 'large-text': largeText, 'theme-light': !isDark, 'theme-dark': isDark, presenting }">
    <!-- Cortina de fondo móvil para cerrar paneles laterales al hacer clic fuera -->
    <div
      v-if="showCatalog || showDetails"
      class="panel-backdrop"
      aria-hidden="true"
      @click="showCatalog = false; showDetails = false"
    />

    <header class="topbar">
      <a class="brand" href="./" aria-label="Campo Sistémico, inicio">
        <span class="brand-mark"><UiIcon name="spark" :size="21" /></span>
        <span class="brand-copy"><strong>Campo Sistémico</strong><small>Espacio de trabajo</small></span>
      </a>
      <div class="session-controls">
        <SessionPicker :sessions="sessions" :current-id="session.id" @select="switchSession" />
        <button class="icon-button" title="Crear nueva sesión" aria-label="Crear nueva sesión" @click="createNewSession"><UiIcon name="plus" /></button>
        <button class="icon-button" title="Duplicar constelación (Movimiento / Imagen solución)" aria-label="Duplicar constelación" @click="duplicateSession"><UiIcon name="copy" /></button>
      </div>
      <div class="top-actions">
        <span class="save-indicator" :class="`save-${saveStatus}`" role="status">
          <i></i>{{ saveStatus === 'saved' ? 'Guardado' : saveStatus === 'saving' ? 'Guardando…' : 'Error al guardar' }}
        </span>
        <button
          class="icon-button theme-toggle"
          :title="isDark ? 'Cambiar a modo blanco' : 'Cambiar a modo negro'"
          :aria-label="isDark ? 'Cambiar a modo blanco' : 'Cambiar a modo negro'"
          @click="toggleTheme"
        >
          <UiIcon :name="isDark ? 'sun' : 'moon'" />
        </button>
        <button class="icon-button text-size-toggle" :aria-pressed="largeText" :title="largeText ? 'Reducir tamaño del texto' : 'Aumentar tamaño del texto'" :aria-label="largeText ? 'Reducir tamaño del texto' : 'Aumentar tamaño del texto'" @click="largeText = !largeText">A+</button>
        <button v-if="installEvent" class="button button-subtle install-button" @click="installApp">Instalar app</button>
        <button class="icon-button mobile-toggle" aria-label="Abrir biblioteca" @click="showCatalog = !showCatalog"><UiIcon name="menu" /></button>
      </div>
    </header>

    <div
      ref="workspaceEl"
      class="workspace"
      :class="{
        'catalog-collapsed': catalogCollapsed,
        'details-collapsed': detailsCollapsed,
        'is-resizing': resizingSide !== null,
      }"
      :style="{
        '--catalog-width': `${catalogWidth}px`,
        '--details-width': `${detailsWidth}px`,
      }"
    >
      <aside class="catalog-panel" :class="{ 'mobile-open': showCatalog }">
        <div class="panel-heading">
          <div><span class="eyebrow">BIBLIOTECA</span><h2>Personajes</h2></div>
          <span class="count-pill">{{ spriteLibraryCount }}</span>
          <button
            type="button"
            class="icon-button panel-collapse-btn"
            title="Ocultar biblioteca"
            aria-label="Ocultar biblioteca"
            @click="hideCatalogPanel"
          >
            <UiIcon name="left" />
          </button>
        </div>
        <SpriteCatalog
          :items="spriteLibrary"
          :selected-src="selectedNode?.sprite?.src ?? null"
          :theme="theme"
          @select="addSpriteNode"
        />
        <div class="privacy-note">
          <span><UiIcon name="shield" :size="20" /></span>
          <div><p>Imágenes locales, sin envío a servidores.</p><small>Para ampliar la biblioteca, agrega imágenes en public/sapiens o public/sprites-3x3.</small></div>
        </div>
        <div
          class="panel-resizer panel-resizer-left"
          role="separator"
          aria-orientation="vertical"
          aria-label="Cambiar ancho de la biblioteca de personajes"
          tabindex="0"
          title="Arrastra para ampliar o reducir (doble clic para restablecer)"
          @pointerdown.prevent="startResize('left', $event)"
          @dblclick="resetPanelWidth('left')"
          @keydown.left.prevent="adjustPanelWidthByStep('left', -16)"
          @keydown.right.prevent="adjustPanelWidthByStep('left', 16)"
          @keydown.home.prevent="resetPanelWidth('left')"
        >
          <span class="resizer-grip" aria-hidden="true" />
        </div>
      </aside>

      <main class="work-area">
        <div class="canvas-toolbar">
          <div class="canvas-context">
            <span class="eyebrow">SESIÓN</span>
            <input v-model="session.name" class="session-title" aria-label="Nombre de la sesión" />
            <span class="session-client">{{ session.client || 'Sin cliente asignado' }}</span>
          </div>
          <div class="toolbar-actions">
            <button class="tool-button" :disabled="historyIndex <= 0" title="Deshacer (Ctrl+Z)" aria-label="Deshacer" @click="undo"><UiIcon name="undo" /></button>
            <button class="tool-button" :disabled="historyIndex >= history.length - 1" title="Rehacer (Ctrl+Y)" aria-label="Rehacer" @click="redo"><UiIcon name="redo" /></button>
            <span class="toolbar-divider"></span>
            <button class="tool-button" :class="{ 'tool-active': connectMode }" :aria-pressed="connectMode" title="Conectar dos elementos" @click="toggleConnect"><UiIcon name="link" /> <span class="tool-label">Vínculo</span></button>
            <button class="tool-button" :class="{ 'tool-active': multiSelectMode }" :aria-pressed="multiSelectMode" title="Selección múltiple (también con Shift o Ctrl + clic)" aria-label="Selección múltiple" @click="toggleMultiSelect"><UiIcon name="select" /></button>
            <button class="tool-button" :class="{ 'tool-active': snapToGrid }" :aria-pressed="snapToGrid" title="Ajustar posiciones a cuadrícula" @click="snapToGrid = !snapToGrid"><UiIcon name="grid" /></button>
            <button class="tool-button" title="Modo presentación (pantalla completa)" aria-label="Modo presentación" @click="enterPresentation"><UiIcon name="present" /></button>
            <button class="tool-button" title="Exportar mapa a PNG" @click="exportPng"><UiIcon name="download" /> <span class="tool-label">PNG</span></button>
            <span class="toolbar-divider"></span>
            <button class="button button-primary report-button" title="Imprimir informe o guardar en PDF" @click="printReport"><UiIcon name="print" :size="16" /><span class="tool-label">Informe PDF</span></button>
            <button class="icon-button mobile-toggle" aria-label="Abrir detalles de sesión" @click="showDetails = !showDetails"><UiIcon name="panel" /></button>
          </div>
        </div>

        <div
          ref="mainBoardHost"
          class="canvas-stage"
          :class="{ 'connection-mode': connectMode, 'multi-select-mode': multiSelectMode }"
          @pointerdown="handleStagePointerDown"
        >
          <button
            v-if="catalogCollapsed"
            type="button"
            class="panel-reopen-tab panel-reopen-left"
            title="Mostrar biblioteca de personajes"
            aria-label="Mostrar biblioteca de personajes"
            @click="catalogCollapsed = false; clampPanelWidthsToViewport()"
          >
            <UiIcon name="right" :size="15" />
            <span>Personajes</span>
          </button>
          <button
            v-if="detailsCollapsed"
            type="button"
            class="panel-reopen-tab panel-reopen-right"
            title="Mostrar panel de propiedades"
            aria-label="Mostrar panel de propiedades"
            @click="detailsCollapsed = false; clampPanelWidthsToViewport()"
          >
            <UiIcon name="left" :size="15" />
            <span>Propiedades</span>
          </button>
          <div class="canvas-meta"><span><b>{{ totalCount }}</b> elementos</span><span class="meta-dot"></span><span><b>{{ session.lines.length }}</b> vínculos</span></div>
          <div v-if="connectMode" class="mode-banner"><UiIcon name="link" :size="16" />{{ firstConnectionNode ? 'Selecciona el segundo elemento' : 'Selecciona el primer elemento' }} <button @click="toggleConnect">Cancelar</button></div>
          <div v-else-if="multiSelectMode" class="mode-banner"><UiIcon name="select" :size="16" />Selección múltiple · {{ selectedNodeIds.length }} {{ selectedNodeIds.length === 1 ? 'figura' : 'figuras' }} <button @click="toggleMultiSelect">Terminar</button></div>
          <FieldBoard
            :nodes="session.nodes"
            :lines="session.lines"
            :selected-node-ids="selectedNodeIds"
            :selected-line-id="selectedLineId"
            :connect-mode="connectMode"
            :first-connection-node-id="firstConnectionNode"
            :snap-to-grid="snapToGrid"
            :multi-select="multiSelectMode"
            :theme="theme"
            @activate="activateNode"
            @select-line="selectedLineId = $event; selectedNodeId = null; if (isMobileViewport()) showDetails = true"
            @delete-line="deleteLineById"
            @move="moveNode"
            @drag-end="commitHistory"
            @edit-label="editNodeLabel"
          />
          <div v-if="presenting" class="presentation-bar">
            <span class="presentation-title">{{ session.name }}</span>
            <button type="button" class="tool-button" :disabled="historyIndex <= 0" title="Deshacer" aria-label="Deshacer" @click="undo"><UiIcon name="undo" /></button>
            <button type="button" class="tool-button" title="Salir de la presentación (Esc)" aria-label="Salir de la presentación" @click="exitPresentation"><UiIcon name="exit" /> <span>Salir</span></button>
          </div>
          <div class="canvas-legend"><span><i class="legend-core"></i>Núcleo</span><span><i class="legend-mid"></i>Medio</span><span><i class="legend-outer"></i>Exterior</span></div>
        </div>
        <footer class="workspace-footer"><span>Uso de apoyo visual · No sustituye evaluación profesional</span><span class="shortcut-hints"><span><kbd>Shift</kbd> + clic Selección múltiple</span><span><kbd>Ctrl</kbd> + <kbd>D</kbd> Duplicar</span><span><kbd>Ctrl</kbd> + <kbd>Z</kbd> Deshacer</span></span></footer>
      </main>

      <aside class="details-panel" :class="{ 'mobile-open': showDetails }">
        <div
          class="panel-resizer panel-resizer-right"
          role="separator"
          aria-orientation="vertical"
          aria-label="Cambiar ancho del panel de propiedades"
          tabindex="0"
          title="Arrastra para ampliar o reducir (doble clic para restablecer)"
          @pointerdown.prevent="startResize('right', $event)"
          @dblclick="resetPanelWidth('right')"
          @keydown.left.prevent="adjustPanelWidthByStep('right', 16)"
          @keydown.right.prevent="adjustPanelWidthByStep('right', -16)"
          @keydown.home.prevent="resetPanelWidth('right')"
        >
          <span class="resizer-grip" aria-hidden="true" />
        </div>
        <div class="panel-heading">
          <div><span class="eyebrow">PROPIEDADES</span><h2>{{ selectedLine ? 'Vínculo' : selectedNode ? 'Elemento' : selectedNodeIds.length > 1 ? `${selectedNodeIds.length} figuras` : 'Sesión' }}</h2></div>
          <button
            type="button"
            class="icon-button panel-collapse-btn"
            title="Ocultar propiedades"
            aria-label="Ocultar propiedades"
            @click="hideDetailsPanel"
          >
            <UiIcon name="right" />
          </button>
        </div>
        <div class="details-panel-scroll">

        <!-- Propiedades del elemento seleccionado -->
        <template v-if="selectedNode">
          <div class="selected-preview" :style="{ '--accent': selectedNode.color }">
            <span
              v-if="selectedNode.sprite"
              class="sprite-preview"
              :style="{
                backgroundImage: `url('${selectedNode.sprite.src}')`,
                backgroundSize: selectedNode.sprite.spriteSheet ? '300% 300%' : '600% 600%',
                backgroundPosition: selectedNode.sprite.spriteSheet
                  ? `${selectedNode.sprite.direction % 3 * 50}% ${Math.floor(selectedNode.sprite.direction / 3) * 50}%`
                  : '35% 12%',
              }"
            />
            <span v-else><img :class="{ 'sapiens-asset': selectedNode.icon.startsWith('sapiens:') }" :src="getTwemojiAssetPath(selectedNode.icon)" alt="" /></span>
            <div><strong>{{ selectedNode.name || 'Sin información asignada' }}</strong><small>{{ formatClockPosition(selectedNode.x, selectedNode.y) }}</small></div>
          </div>
          <label class="field-label">Información o rol<input ref="nodeNameInput" v-model="selectedNode.name" maxlength="80" placeholder="Ej. Papá, Mamá, El síntoma, Miedo, Consultante…" @change="commitHistory" /></label>
          <div class="field-label">
            <span>Estado en el campo</span>
            <div class="status-options" role="group" aria-label="Estado de la figura">
              <button
                v-for="option in figureStatusOptions"
                :key="option.value"
                type="button"
                :class="{ active: (selectedNode.status ?? 'present') === option.value }"
                :aria-pressed="(selectedNode.status ?? 'present') === option.value"
                @click="setStatus([selectedNode], option.value)"
              >{{ option.label }}</button>
            </div>
          </div>
          <div v-if="selectedNode.sprite" class="field-label direction-control sprite-direction-control">
            <span>Dirección de mirada <output>{{ spriteDirections[selectedNode.sprite.direction]?.label }}</output></span>
            <div class="sprite-direction-options" role="group" aria-label="Dirección de mirada">
              <button
                v-for="direction in spriteDirections"
                :key="direction.index"
                type="button"
                :class="{ active: selectedNode.sprite.direction === direction.index }"
                :aria-pressed="selectedNode.sprite.direction === direction.index"
                :aria-label="direction.label"
                :title="direction.label"
                @click="selectedNode.sprite.direction = direction.index; commitHistory()"
              >{{ direction.icon }}</button>
            </div>
          </div>
          <div v-else class="field-label direction-control">
            <span>Orientación en el tablero <output>{{ getOrientationLabel(selectedNode.rotation) }}</output></span>
            <div class="direction-options" role="group" aria-label="Orientación en el tablero">
              <button
                v-for="direction in directions"
                :key="direction.rotation"
                type="button"
                :class="{ active: selectedNode.rotation === direction.rotation }"
                :aria-pressed="selectedNode.rotation === direction.rotation"
                :aria-label="direction.label"
                :title="direction.label"
                @click="selectedNode.rotation = direction.rotation; commitHistory()"
              ><UiIcon :name="direction.icon" /></button>
            </div>
          </div>
          <div class="field-label">
            <span>Color del elemento</span>
            <div class="color-picker-row">
              <input v-model="selectedNode.color" type="color" aria-label="Color personalizado" @change="commitHistory" />
              <div class="color-palette" role="group" aria-label="Paleta rápida de colores">
                <button
                  v-for="c in quickColors"
                  :key="c"
                  type="button"
                  class="palette-swatch"
                  :style="{ backgroundColor: c }"
                  :class="{ active: selectedNode.color.toLowerCase() === c.toLowerCase() }"
                  :title="`Color ${c}`"
                  @click="selectedNode.color = c; commitHistory()"
                />
              </div>
            </div>
          </div>
          <label class="field-label">Tamaño <output>{{ selectedNode.scale.toFixed(1) }}×</output><input v-model.number="selectedNode.scale" type="range" min="1.0" max="2.8" step="0.1" @change="commitHistory" /></label>
          <label class="field-label">
            <span>Frase sanadora / Hipótesis</span>
            <input v-model="selectedNode.phrase" placeholder="Ej. «Te veo», «Tomo la vida de ti»…" maxlength="200" @change="commitHistory" />
          </label>
          <label class="field-label">
            <span>Lo que expresa o siente</span>
            <textarea
              v-model="selectedNode.notes"
              rows="4"
              :maxlength="NODE_NOTES_LIMIT"
              placeholder="Sensaciones, movimientos o frases del representante…"
              @change="commitHistory"
            ></textarea>
            <small class="character-count">{{ selectedNode.notes?.length ?? 0 }} / {{ NODE_NOTES_LIMIT }}</small>
          </label>
          <div class="coordinates">Posición <span>{{ formatClockPosition(selectedNode.x, selectedNode.y) }} ({{ selectedNode.x }}, {{ selectedNode.y }})</span></div>
          <div class="button-row">
            <button class="button button-subtle" title="Duplicar figura (Ctrl+D)" @click="duplicateSelected"><UiIcon name="copy" :size="16" />Duplicar</button>
            <button class="button button-danger" @click="deleteSelected"><UiIcon name="trash" :size="16" />Eliminar</button>
          </div>
        </template>

        <!-- Varias figuras seleccionadas -->
        <template v-else-if="selectedNodeIds.length > 1">
          <div class="multi-summary">
            <p><strong>{{ selectedNodeIds.length }} figuras seleccionadas.</strong> Arrástralas o usa las flechas del teclado para moverlas juntas.</p>
            <ul>
              <li v-for="node in selectedNodes" :key="node.id">{{ node.name || 'Sin información' }}<small v-if="node.status"> · {{ statusLabel(node) }}</small></li>
            </ul>
          </div>
          <div class="field-label">
            <span>Estado para todas</span>
            <div class="status-options" role="group" aria-label="Estado de las figuras seleccionadas">
              <button
                v-for="option in figureStatusOptions"
                :key="option.value"
                type="button"
                :class="{ active: selectedNodes.every((node) => (node.status ?? 'present') === option.value) }"
                @click="setStatus(selectedNodes, option.value)"
              >{{ option.label }}</button>
            </div>
          </div>
          <div class="button-row">
            <button class="button button-subtle" title="Duplicar selección (Ctrl+D)" @click="duplicateSelected"><UiIcon name="copy" :size="16" />Duplicar</button>
            <button class="button button-danger" @click="deleteSelected"><UiIcon name="trash" :size="16" />Eliminar</button>
          </div>
          <button class="secondary-row" @click="selectedNodeIds = []">Quitar selección</button>
        </template>

        <!-- Propiedades del vínculo seleccionado -->
        <template v-else-if="selectedLine">
          <div class="selected-preview line-preview">
            <span><UiIcon name="link" :size="22" /></span>
            <div><strong>{{ selectedLine.label }}</strong><small>Conexión entre dos elementos</small></div>
          </div>
          <div class="field-label">
            <span>Plantillas rápidas</span>
            <div class="relation-presets" role="group" aria-label="Plantillas rápidas de vínculos">
              <button
                v-for="preset in relationshipPresets"
                :key="preset.label"
                type="button"
                class="preset-chip"
                @click="applyLinePreset(preset)"
              >{{ preset.label }}</button>
            </div>
          </div>
          <label class="field-label">Tipo de vínculo<input v-model="selectedLine.label" maxlength="60" placeholder="Ej. apoyo, tensión…" @change="commitHistory" /></label>
          <label class="field-label">
            <span>Frase sanadora de vínculo</span>
            <input v-model="selectedLine.phrase" placeholder="Ej. «Te honro y te dejo ir en paz»…" maxlength="200" @change="commitHistory" />
          </label>
          <label class="field-label">Estilo de línea
            <select v-model="selectedLine.kind" @change="commitHistory">
              <option value="solid">Continuo</option>
              <option value="dashed">Discontinuo</option>
              <option value="dotted">Punteado</option>
            </select>
          </label>
          <label class="field-label">Direccionalidad
            <select v-model="selectedLine.arrow" @change="commitHistory">
              <option value="none">Sin flecha (bidireccional tácita)</option>
              <option value="forward">Hacia elemento destino (→)</option>
              <option value="both">Bidireccional explícita (↔)</option>
            </select>
          </label>
          <label class="field-label">Color<input v-model="selectedLine.color" type="color" @change="commitHistory" /></label>
          <button class="button button-danger full-width" @click="deleteSelected"><UiIcon name="trash" :size="16" />Eliminar vínculo</button>
        </template>

        <!-- Propiedades y formulario de la sesión -->
        <template v-else>
          <div class="session-form">
            <label class="field-label">Facilitador/a<input v-model="session.facilitator" maxlength="120" placeholder="Nombre profesional" /></label>
            <label class="field-label">Cliente o motivo<input v-model="session.client" maxlength="120" placeholder="Nombre o tema de sesión" /></label>
            <label class="field-label">Objetivo de la sesión<textarea v-model="session.objective" rows="3" maxlength="500" placeholder="¿Qué desea explorar la persona?"></textarea></label>
            <label class="field-label">Pregunta al campo<textarea v-model="session.fieldQuestion" rows="3" maxlength="500" placeholder="¿Qué pregunta o movimiento consulta la persona al campo?"></textarea></label>
            <label class="consent-check"><input v-model="session.consent" type="checkbox" /> <span>La persona comprende que este mapa representa percepciones y puede cambiarlo o detener la sesión.</span></label>
            <label class="field-label">Observaciones<textarea v-model="session.notes" rows="6" maxlength="6000" placeholder="Registra lo que la persona expresa, sin convertirlo en una conclusión…"></textarea><small class="character-count">{{ session.notes.length }} / 6000</small></label>
            <label class="field-label">Cierre y seguimiento<textarea v-model="session.closing" rows="4" maxlength="2000" placeholder="Acuerdos, recursos y próximos pasos…"></textarea></label>
          </div>
          <div class="details-section">
            <div class="section-title"><span>Relaciones</span><small>{{ session.lines.length }}</small></div>
            <button v-for="line in session.lines" :key="line.id" class="relation-row" :class="{ chosen: selectedLineId === line.id }" @click="selectedLineId = line.id">
              <i :style="{ backgroundColor: line.color }"></i><span>{{ line.label }} {{ line.arrow === 'forward' ? '→' : line.arrow === 'both' ? '↔' : '' }}</span><small>{{ session.nodes.find(node => node.id === line.from)?.name }} ↔ {{ session.nodes.find(node => node.id === line.to)?.name }}</small>
            </button>
            <p v-if="!session.lines.length" class="muted-copy">Los vínculos que dibujes aparecerán aquí.</p>
          </div>
          <div class="details-section">
            <div class="section-title"><span>Respaldo y datos</span></div>
            <button class="secondary-row" @click="exportJson">Exportar sesión actual (JSON) <span><UiIcon name="arrow-up-right" :size="16" /></span></button>
            <button class="secondary-row" @click="importInput?.click()">Importar sesión (JSON) <span><UiIcon name="arrow-up-right" :size="16" /></span></button>
            <input ref="importInput" class="sr-only" type="file" accept=".json,application/json" @change="importJson" />

            <button class="secondary-row" @click="exportAllSessionsJson">Descargar copia completa de todas las sesiones <span><UiIcon name="download" :size="16" /></span></button>
            <button class="secondary-row" @click="importBackupInput?.click()">Restaurar copia completa (JSON) <span><UiIcon name="arrow-up-right" :size="16" /></span></button>
            <input ref="importBackupInput" class="sr-only" type="file" accept=".json,application/json" @change="importBackup" />

            <button class="secondary-row danger-row" @click="deleteSession">Eliminar esta sesión <span><UiIcon name="trash" :size="16" /></span></button>
          </div>
          <p class="disclaimer">Las notas son registros de trabajo; esta herramienta no realiza diagnósticos ni interpreta resultados.</p>
        </template>
        </div>
      </aside>
    </div>

    <div v-if="toastMessage" class="toast" role="status">{{ toastMessage }}</div>

    <div v-if="updateAvailable" class="update-banner" role="alert">
      <UiIcon name="refresh" :size="18" />
      <span>Hay una versión nueva de la app.</span>
      <button type="button" class="button button-primary" @click="reloadForUpdate">Recargar</button>
      <button type="button" class="button button-subtle" @click="dismissUpdate">Más tarde</button>
    </div>


    <!-- Sección de informe impreso / PDF -->
    <section v-if="reportVisible" class="print-report" aria-label="Informe de sesión">
      <header class="report-header">
        <div>
          <div class="report-brand"><span class="brand-mark"><UiIcon name="spark" :size="18" /></span> Campo Sistémico</div>
          <h1>Informe de sesión</h1>
        </div>
        <div class="report-metadata">
          <strong>{{ session.name }}</strong>
          <span>Fecha de la sesión: {{ new Date(session.createdAt).toLocaleDateString('es') }}</span>
          <span>Facilitador/a: {{ session.facilitator || 'No especificado' }}</span>
          <span>Cliente: {{ session.client || 'No especificado' }}</span>
        </div>
      </header>
      <div class="report-stats">
        <div><strong>{{ session.nodes.length }}</strong><span>Elementos</span></div>
        <div><strong>{{ session.lines.length }}</strong><span>Vínculos</span></div>
        <div><strong>{{ session.notes ? 'Sí' : 'No' }}</strong><span>Observaciones</span></div>
      </div>
      <section class="report-section report-session-context">
        <h2>Contexto de la sesión</h2>
        <dl>
          <dt>Objetivo</dt>
          <dd>{{ session.objective || 'No especificado' }}</dd>
          <dt>Pregunta al campo</dt>
          <dd>{{ session.fieldQuestion || 'No especificada' }}</dd>
          <dt>Consentimiento</dt>
          <dd>{{ session.consent ? 'Registrado' : 'No registrado' }}</dd>
          <dt>Observaciones</dt>
          <dd>{{ session.notes || 'Sin observaciones registradas.' }}</dd>
          <dt>Cierre y seguimiento</dt>
          <dd>{{ session.closing || 'Sin acuerdos de cierre registrados.' }}</dd>
        </dl>
      </section>
      <section class="report-section">
        <h2>Mapa del campo</h2>
        <img :src="reportImage" alt="Vista del reloj sistémico con elementos y vínculos" />
      </section>
      <section class="report-section">
        <h2>Elementos en el campo</h2>
        <table>
          <thead>
            <tr>
              <th>Elemento</th>
              <th>Ubicación y hora</th>
              <th>Dirección</th>
              <th>Escala</th>
              <th v-if="session.nodes.some(n => n.status)">Estado</th>
              <th v-if="session.nodes.some(n => n.phrase)">Frase sanadora / Hipótesis</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="node in session.nodes" :key="node.id">
              <td>
                <svg
                  v-if="node.sprite"
                  class="report-icon"
                  :viewBox="node.sprite.spriteSheet ? `${node.sprite.direction % 3} ${Math.floor(node.sprite.direction / 3)} 1 1` : '0 0 1 1'"
                  aria-hidden="true"
                ><image
                  :href="node.sprite.src"
                  x="0"
                  y="0"
                  :width="node.sprite.spriteSheet ? 3 : 1"
                  :height="node.sprite.spriteSheet ? 3 : 1"
                  :preserveAspectRatio="node.sprite.spriteSheet ? 'none' : 'xMidYMid meet'"
                /></svg>
                <img v-else class="report-icon" :src="getTwemojiAssetPath(node.icon)" alt="" />
                {{ node.name }}
              </td>
              <td>{{ formatClockPosition(node.x, node.y) }}</td>
              <td>{{ node.sprite ? spriteDirections[node.sprite.direction]?.label : getOrientationLabel(node.rotation) }}</td>
              <td>{{ node.scale.toFixed(1) }}×</td>
              <td v-if="session.nodes.some(n => n.status)">{{ statusLabel(node) }}</td>
              <td v-if="session.nodes.some(n => n.phrase)">{{ node.phrase || '—' }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="!session.nodes.length" class="report-empty">No se agregaron elementos a esta sesión.</p>
      </section>
      <section v-if="session.nodes.some(n => n.notes)" class="report-section">
        <h2>Lo que expresan los representantes</h2>
        <dl class="report-figure-notes">
          <template v-for="node in session.nodes" :key="node.id">
            <template v-if="node.notes">
              <dt>{{ node.name || 'Figura sin nombre' }}</dt>
              <dd>{{ node.notes }}</dd>
            </template>
          </template>
        </dl>
      </section>
      <section class="report-section">
        <h2>Vínculos</h2>
        <ul>
          <li v-for="line in session.lines" :key="line.id">
            <strong>{{ line.label }}</strong> ({{ line.arrow === 'forward' ? '→' : line.arrow === 'both' ? '↔' : '—' }}):
            {{ session.nodes.find(node => node.id === line.from)?.name }} y {{ session.nodes.find(node => node.id === line.to)?.name }}
            <span v-if="line.phrase" class="report-phrase"> — «{{ line.phrase }}»</span>
          </li>
        </ul>
        <p v-if="!session.lines.length" class="report-empty">No se registraron vínculos.</p>
      </section>
      <section class="report-section">
        <h2>Notas y observaciones</h2>
        <p class="report-notes">{{ session.notes || 'Sin notas registradas.' }}</p>
      </section>
      <footer class="report-footer">Informe generado localmente. Documento de apoyo visual; no constituye un diagnóstico.</footer>
    </section>
  </div>
</template>
