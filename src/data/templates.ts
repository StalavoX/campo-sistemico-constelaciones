import type { FieldNode, SpriteLibraryItem } from '../types';

/** Tipo de figura que la plantilla necesita; se resuelve contra la biblioteca disponible. */
export type FigureKind = 'man' | 'woman' | 'boy' | 'girl' | 'adult' | 'child';

export interface TemplateFigure {
  role: string;
  kind: FigureKind;
  x: number;
  y: number;
  /** Índice de mirada de la hoja 3×3 (0–8, 4 = al frente). */
  direction: number;
}

export interface SessionTemplate {
  id: string;
  name: string;
  description: string;
  figures: TemplateFigure[];
}

const DOWN = 7;
const UP = 1;
const LEFT = 3;
const RIGHT = 5;

export const sessionTemplates: SessionTemplate[] = [
  {
    id: 'familia-origen',
    name: 'Familia de origen',
    description: 'Padre y madre frente a la persona consultante.',
    figures: [
      { role: 'Padre', kind: 'man', x: 375, y: 400, direction: DOWN },
      { role: 'Madre', kind: 'woman', x: 625, y: 400, direction: DOWN },
      { role: 'Consultante', kind: 'adult', x: 500, y: 640, direction: UP },
    ],
  },
  {
    id: 'pareja',
    name: 'Pareja',
    description: 'La persona consultante y su pareja, frente a frente.',
    figures: [
      { role: 'Consultante', kind: 'adult', x: 380, y: 500, direction: RIGHT },
      { role: 'Pareja', kind: 'adult', x: 620, y: 500, direction: LEFT },
    ],
  },
  {
    id: 'familia-hijos',
    name: 'Familia con hijos',
    description: 'Padre, madre y dos hijos o hijas.',
    figures: [
      { role: 'Padre', kind: 'man', x: 375, y: 390, direction: DOWN },
      { role: 'Madre', kind: 'woman', x: 625, y: 390, direction: DOWN },
      { role: 'Hijo/a mayor', kind: 'child', x: 390, y: 640, direction: UP },
      { role: 'Hijo/a menor', kind: 'child', x: 610, y: 640, direction: UP },
    ],
  },
  {
    id: 'tres-generaciones',
    name: 'Tres generaciones',
    description: 'Abuelos, padres y la persona consultante.',
    figures: [
      { role: 'Abuelo', kind: 'man', x: 370, y: 290, direction: DOWN },
      { role: 'Abuela', kind: 'woman', x: 630, y: 290, direction: DOWN },
      { role: 'Padre', kind: 'man', x: 375, y: 490, direction: DOWN },
      { role: 'Madre', kind: 'woman', x: 625, y: 490, direction: DOWN },
      { role: 'Consultante', kind: 'adult', x: 500, y: 700, direction: UP },
    ],
  },
  {
    id: 'consultante-tema',
    name: 'Consultante y tema',
    description: 'La persona frente al tema, síntoma u objetivo que explora.',
    figures: [
      { role: 'Consultante', kind: 'adult', x: 500, y: 640, direction: UP },
      { role: 'Tema / Síntoma', kind: 'adult', x: 500, y: 370, direction: DOWN },
    ],
  },
];

function normalize(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('es');
}

const EMOTION_PATTERN = /asustad|enojad|feliz|sorprendid|triste/;

function kindOf(item: SpriteLibraryItem): Exclude<FigureKind, 'adult' | 'child'> | null {
  const name = normalize(item.name);
  if (/\bnina\b/.test(name)) return 'girl';
  if (/\bnino\b/.test(name)) return 'boy';
  if (/\bmujer\b|\bwoman\b/.test(name)) return 'woman';
  if (/\bhombre\b|\bman\b/.test(name)) return 'man';
  return null;
}

function matches(kind: FigureKind, item: SpriteLibraryItem): boolean {
  const actual = kindOf(item);
  if (kind === 'adult') return actual === 'man' || actual === 'woman';
  if (kind === 'child') return actual === 'boy' || actual === 'girl';
  return actual === kind;
}

/**
 * Elige una figura de la biblioteca para el tipo pedido, prefiriendo
 * expresiones neutras y figuras que todavía no se usaron en la plantilla.
 * Devuelve la hoja 3×3 equivalente cuando existe, para conservar las 9 miradas.
 */
export function pickSprite(kind: FigureKind, library: SpriteLibraryItem[], used: Set<string>): SpriteLibraryItem | null {
  const primary = library.filter((item) => item.isLibraryPrimary !== false);
  const ranked = (candidates: SpriteLibraryItem[]) => [
    ...candidates.filter((item) => !used.has(item.id) && !EMOTION_PATTERN.test(normalize(item.name))),
    ...candidates.filter((item) => !used.has(item.id)),
    ...candidates.filter((item) => !EMOTION_PATTERN.test(normalize(item.name))),
    ...candidates,
  ];
  const fallbackKind: FigureKind | null = kind === 'man' || kind === 'woman' ? 'adult' : kind === 'boy' || kind === 'girl' ? 'child' : null;
  const choice = ranked(primary.filter((item) => matches(kind, item)))[0]
    ?? (fallbackKind ? ranked(primary.filter((item) => matches(fallbackKind, item)))[0] : undefined)
    ?? ranked(primary)[0];
  if (!choice) return null;
  used.add(choice.id);
  const sheet = choice.equivalentId && !choice.spriteSheet
    ? library.find((item) => item.id === choice.equivalentId && item.spriteSheet)
    : undefined;
  return sheet ?? choice;
}

export function buildTemplateNodes(
  template: SessionTemplate,
  library: SpriteLibraryItem[],
  createId: () => string = () => crypto.randomUUID(),
): FieldNode[] {
  const used = new Set<string>();
  return template.figures.map((figure) => {
    const sprite = pickSprite(figure.kind, library, used);
    return {
      id: createId(),
      name: figure.role,
      icon: '⭐',
      color: '#6366f1',
      ...(sprite ? { sprite: { src: sprite.src, direction: sprite.spriteSheet ? figure.direction : 4, spriteSheet: sprite.spriteSheet } } : {}),
      x: figure.x,
      y: figure.y,
      rotation: 0,
      scale: 2.0,
    };
  });
}
