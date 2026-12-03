import { describe, expect, it } from 'vitest';
import type { SpriteLibraryItem } from '../types';
import { linkSpriteCounterparts } from './sprites';
import { buildTemplateNodes, pickSprite, sessionTemplates } from './templates';

function item(name: string, spriteSheet: boolean): SpriteLibraryItem {
  const folder = spriteSheet ? 'sprites-3x3' : 'sapiens';
  return { id: `./${folder}/${name}.png`, name, category: folder, src: `/${folder}/${name}.png`, spriteSheet };
}

const names = ['Hombre Moreno', 'Hombre Rubio', 'Man B Triste', 'Mujer Morena', 'Woman B Neutra', 'Niño Rubio', 'Niña Rubia'];
const library = linkSpriteCounterparts([
  ...names.map((name) => item(name, false)),
  ...names.map((name) => item(name, true)),
]);

describe('plantillas de inicio', () => {
  it('elige figuras del tipo pedido y usa la hoja 3×3 equivalente', () => {
    const used = new Set<string>();
    const woman = pickSprite('woman', library, used);
    expect(woman?.spriteSheet).toBe(true);
    expect(woman?.src).toMatch(/Mujer Morena|Woman B Neutra/);
    const girl = pickSprite('girl', library, used);
    expect(girl?.src).toContain('Niña Rubia');
  });

  it('no repite figuras mientras haya alternativas y evita expresiones emocionales', () => {
    const used = new Set<string>();
    const picks = [pickSprite('man', library, used), pickSprite('man', library, used)].map((pick) => pick?.src);
    expect(new Set(picks).size).toBe(2);
    expect(picks.some((src) => src?.includes('Triste'))).toBe(false);
  });

  it('construye la familia de origen con roles, posiciones y miradas', () => {
    let counter = 0;
    const template = sessionTemplates.find((entry) => entry.id === 'familia-origen')!;
    const nodes = buildTemplateNodes(template, library, () => `n${counter++}`);
    expect(nodes.map((node) => node.name)).toEqual(['Padre', 'Madre', 'Consultante']);
    expect(nodes.every((node) => node.sprite?.spriteSheet)).toBe(true);
    expect(nodes[0]?.sprite?.direction).toBe(7);
    expect(nodes[2]?.sprite?.direction).toBe(1);
    expect(new Set(nodes.map((node) => node.id)).size).toBe(3);
  });

  it('funciona aunque la biblioteca esté vacía', () => {
    const nodes = buildTemplateNodes(sessionTemplates[0]!, []);
    expect(nodes).toHaveLength(3);
    expect(nodes[0]?.sprite).toBeUndefined();
  });
});
