import type { FieldLine, FieldNode, FigureStatus, HumanFigure, Session, SpriteAppearance } from './types';
import { twemojiAssetIds } from './data/twemoji-assets';

export const cloneState = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function getTwemojiAssetFilename(icon: string): string {
  const codepoints = Array.from(icon, (character) => character.codePointAt(0))
    .filter((point): point is number => point !== undefined && point !== 0xfe0f)
    .map((point) => point.toString(16));
  const assetId = codepoints.join('-');
  return `${twemojiAssetIds.has(assetId) ? assetId : '2b50'}.svg`;
}

export function getTwemojiAssetPath(icon: string): string {
  if (icon.startsWith('sapiens:')) return `${import.meta.env.BASE_URL}sapiens/${icon.slice('sapiens:'.length).replace('|mirror', '')}`;
  return `${import.meta.env.BASE_URL}twemoji/${getTwemojiAssetFilename(icon)}`;
}

export function getPersonIcon(name: string, _figure: HumanFigure, previousIcon = ''): string {
  if (previousIcon.startsWith('sapiens:')) return previousIcon;
  const hash = Array.from(name).reduce((total, character) => total + character.codePointAt(0)!, 0);
  return `sapiens:persona-sapiens-${String((hash % 18) + 1).padStart(2, '0')}.svg`;

}

export function normalizeOrientation(value: number): number {
  const normalized = ((value % 360) + 360) % 360;
  return (Math.round(normalized / 90) % 4) * 90;
}

export function getOrientationLabel(value: number): string {
  return ['Arriba', 'Derecha', 'Abajo', 'Izquierda'][normalizeOrientation(value) / 90]!;
}

function validateFigure(value: unknown): HumanFigure | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const figure = value as Partial<HumanFigure>;
  const color = (input: unknown): input is string => typeof input === 'string' && /^#[\da-f]{6}$/i.test(input);
  const hairStyles: HumanFigure['hairStyle'][] = ['short', 'long', 'curly', 'braids', 'covered', 'none'];
  const bodyShapes: HumanFigure['body'][] = ['dress', 'pants', 'child-dress', 'child-pants', 'baby', 'pregnant', 'elder', 'memorial'];
  if (!color(figure.skin) || !color(figure.hair) || !color(figure.outfit) ||
      !hairStyles.includes(figure.hairStyle as HumanFigure['hairStyle']) ||
      !bodyShapes.includes(figure.body as HumanFigure['body'])) return undefined;
  return {
    skin: figure.skin,
    hair: figure.hair,
    outfit: figure.outfit,
    hairStyle: figure.hairStyle as HumanFigure['hairStyle'],
    body: figure.body as HumanFigure['body'],
  };
}

function isValidSpriteSource(src: string): boolean {
  if (src.length > 8_000_000) return false;
  if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(src)) return true;

  try {
    const appOrigin = 'https://campo-sistemico.invalid';
    const basePath = new URL(import.meta.env.BASE_URL, appOrigin).pathname.replace(/\/?$/, '/');
    const source = new URL(src, appOrigin);
    if (source.origin !== appOrigin || source.search || source.hash || !source.pathname.startsWith(basePath)) return false;

    const assetPath = decodeURIComponent(source.pathname.slice(basePath.length));
    return /^(?:sapiens|sprites-3x3)\/[^/]+\.(?:svg|png|jpe?g|webp|gif)$/i.test(assetPath);
  } catch {
    return false;
  }
}

function validateSprite(value: unknown): SpriteAppearance | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const sprite = value as Partial<SpriteAppearance>;
  if (typeof sprite.src !== 'string' ||
      !isValidSpriteSource(sprite.src) ||
      !Number.isInteger(sprite.direction) ||
      sprite.direction! < 0 ||
      sprite.direction! > 8) return undefined;
  return {
    src: sprite.src,
    direction: sprite.direction!,
    spriteSheet: typeof sprite.spriteSheet === 'boolean' ? sprite.spriteSheet : true,
  };
}

export const NODE_NOTES_LIMIT = 2000;
const FIGURE_STATUSES: FigureStatus[] = ['present', 'excluded', 'deceased', 'outside'];

export function isFigureStatus(value: unknown): value is FigureStatus {
  return typeof value === 'string' && (FIGURE_STATUSES as string[]).includes(value);
}

/** Radio útil del tablero: las figuras se mantienen dentro del reloj. */
export const FIELD_RADIUS = 466;

/** Limita una posición al círculo del tablero (centro 500,500). */
export function clampToField(rawX: number, rawY: number): { x: number; y: number } {
  let x = Math.min(960, Math.max(40, rawX));
  let y = Math.min(960, Math.max(40, rawY));
  const dx = x - 500;
  const dy = y - 500;
  const distance = Math.hypot(dx, dy);
  if (distance > FIELD_RADIUS) {
    x = 500 + (dx / distance) * FIELD_RADIUS;
    y = 500 + (dy / distance) * FIELD_RADIUS;
  }
  return { x: Math.round(x), y: Math.round(y) };
}

export function createSession(name = 'Nueva sesión'): Session {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    name,
    facilitator: '',
    client: '',
    objective: '',
    fieldQuestion: '',
    consent: false,
    notes: '',
    closing: '',
    createdAt: now,
    updatedAt: now,
    nodes: [],
    lines: [],
  };
}

export function validateSession(value: unknown): Session {
  if (!value || typeof value !== 'object') {
    throw new Error('El archivo no contiene una sesión válida.');
  }
  const data = value as Partial<Session>;
  if (typeof data.name !== 'string' || !Array.isArray(data.nodes) || !Array.isArray(data.lines)) {
    throw new Error('La sesión debe incluir nombre, elementos y vínculos.');
  }
  const ids = new Set<string>();
  const nodes = data.nodes.map((node, index): FieldNode => {
    if (!node || typeof node !== 'object' || typeof node.id !== 'string' ||
        typeof node.name !== 'string' || node.name.length > 80 || !Number.isFinite(node.x) ||
        !Number.isFinite(node.y)) {
      throw new Error(`El elemento ${index + 1} tiene datos inválidos.`);
    }
    if (ids.has(node.id)) throw new Error(`El identificador del elemento ${index + 1} está duplicado.`);
    ids.add(node.id);
    const figure = validateFigure(node.figure);
    const sprite = validateSprite(node.sprite);
    return {
      id: node.id,
      name: node.name,
      icon: figure
        ? getPersonIcon(node.name, figure, typeof node.icon === 'string' ? node.icon : '')
        : typeof node.icon === 'string' && node.icon.length <= 16 ? node.icon : '⭐',
      color: typeof node.color === 'string' && /^#[\da-f]{6}$/i.test(node.color) ? node.color : '#6366f1',
      x: Math.min(960, Math.max(40, node.x)),
      y: Math.min(960, Math.max(40, node.y)),
      rotation: Number.isFinite(node.rotation) ? normalizeOrientation(node.rotation) : 0,
      scale: Number.isFinite(node.scale) ? Math.min(2.8, Math.max(0.6, node.scale)) : 2.0,
      ...(typeof node.phrase === 'string' && node.phrase.trim() ? { phrase: node.phrase.slice(0, 200) } : {}),
      ...(typeof node.notes === 'string' && node.notes.trim() ? { notes: node.notes.slice(0, NODE_NOTES_LIMIT) } : {}),
      ...(isFigureStatus(node.status) && node.status !== 'present' ? { status: node.status } : {}),
      ...(figure ? { figure } : {}),
      ...(sprite ? { sprite } : {}),
    };
  });
  const lineIds = new Set<string>();
  const lines = data.lines.map((line, index): FieldLine => {
    if (!line || typeof line !== 'object' || !ids.has(line.from) || !ids.has(line.to) || line.from === line.to) {
      throw new Error(`El vínculo ${index + 1} referencia elementos inválidos.`);
    }
    const id = typeof line.id === 'string' && line.id.length <= 120 ? line.id : crypto.randomUUID();
    if (lineIds.has(id)) throw new Error(`El identificador del vínculo ${index + 1} está duplicado.`);
    lineIds.add(id);
    const kind = ['solid', 'dashed', 'dotted'].includes(line.kind) ? line.kind : 'solid';
    const arrow = line.arrow && ['none', 'forward', 'both'].includes(line.arrow) ? line.arrow : 'none';
    return {
      id,
      from: line.from,
      to: line.to,
      kind,
      arrow,
      label: typeof line.label === 'string' && line.label.length <= 60 ? line.label : 'Vínculo',
      color: typeof line.color === 'string' && /^#[\da-f]{6}$/i.test(line.color) ? line.color : '#a5b4fc',
      ...(typeof line.phrase === 'string' && line.phrase.trim() ? { phrase: line.phrase.slice(0, 200) } : {}),
    };
  });
  const now = new Date().toISOString();
  return {
    id: typeof data.id === 'string' ? data.id : crypto.randomUUID(),
    name: data.name.slice(0, 120),
    facilitator: typeof data.facilitator === 'string' ? data.facilitator.slice(0, 120) : '',
    client: typeof data.client === 'string' ? data.client.slice(0, 120) : '',
    objective: typeof data.objective === 'string' ? data.objective.slice(0, 500) : '',
    fieldQuestion: typeof data.fieldQuestion === 'string' ? data.fieldQuestion.slice(0, 500) : '',
    consent: data.consent === true,
    notes: typeof data.notes === 'string' ? data.notes.slice(0, 6000) : '',
    closing: typeof data.closing === 'string' ? data.closing.slice(0, 2000) : '',
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : now,
    updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : now,
    ...(typeof data.sourceSessionId === 'string' && data.sourceSessionId.length <= 120 ? { sourceSessionId: data.sourceSessionId } : {}),
    nodes,
    lines,
  };
}

export function getZone(x: number, y: number): string {
  const distance = Math.hypot(x - 500, y - 500) / 466;
  return distance <= 0.4 ? 'Núcleo' : distance <= 0.73 ? 'Medio' : 'Exterior';
}

export function getClockHour(x: number, y: number): number | null {
  if (Math.hypot(x - 500, y - 500) < 24) return null;
  return Math.round((Math.atan2(x - 500, 500 - y) * 6 / Math.PI + 12) % 12) || 12;
}

export function formatClockPosition(x: number, y: number): string {
  const zone = getZone(x, y);
  const hour = getClockHour(x, y);
  return hour === null ? `${zone} · Centro` : `${zone} · ${hour}h`;
}
