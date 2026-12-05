import { describe, expect, it } from 'vitest';
import { linkSpriteCounterparts, migrateRenamedSprites, parseSpriteManifest, restoreLegacySpriteNodes, sortCategorySprites, spriteCategoryOf } from './sprites';

describe('catálogos de sprites precargados', () => {
  it('distingue figuras individuales de hojas 3×3', () => {
    const figures = parseSpriteManifest(['./sapiens/Hombre adulto.png'], 'sapiens');
    const sheets = parseSpriteManifest(['./sprites-3x3/familia-01.png'], 'sprites-3x3');

    expect(figures[0]).toMatchObject({
      name: 'Hombre adulto',
      category: 'Figuras precargadas',
      spriteSheet: false,
    });
    expect(sheets[0]).toMatchObject({
      name: 'Familia 01',
      category: 'Sprites 3×3',
      spriteSheet: true,
    });
  });

  it('vincula por nombre de archivo las figuras con su hoja 3×3 equivalente', () => {
    const library = linkSpriteCounterparts([
      ...parseSpriteManifest(['./sapiens/Hombre 1.png'], 'sapiens'),
      ...parseSpriteManifest(['./sprites-3x3/hombre 1.jpg'], 'sprites-3x3'),
      ...parseSpriteManifest(['./sapiens/Mujer 2.png'], 'sapiens'),
    ]);

    expect(library[0]).toMatchObject({
      equivalentId: './sprites-3x3/hombre 1.jpg',
      isLibraryPrimary: true,
    });
    expect(library[1]).toMatchObject({
      equivalentId: './sapiens/Hombre 1.png',
      isLibraryPrimary: false,
    });
    expect(library[2]?.equivalentId).toBeUndefined();
    expect(library.filter((item) => item.isLibraryPrimary !== false)).toHaveLength(2);
  });

  it('no vincula si hay varias imágenes con el mismo nombre en una carpeta', () => {
    const library = linkSpriteCounterparts([
      ...parseSpriteManifest(['./sapiens/hombre 1.png', './sapiens/hombre 1.svg'], 'sapiens'),
      ...parseSpriteManifest(['./sprites-3x3/hombre 1.jpg'], 'sprites-3x3'),
    ]);

    expect(library.map((item) => item.equivalentId)).toEqual([undefined, undefined, undefined]);
  });

  it('recupera figuras guardadas sin miniatura usando su hoja local equivalente', () => {
    const library = linkSpriteCounterparts([
      ...parseSpriteManifest(['./sapiens/Hombre 1.png'], 'sapiens'),
      ...parseSpriteManifest(['./sprites-3x3/hombre 1.jpg'], 'sprites-3x3'),
    ]);
    const nodes = [{
      id: 'legacy-node',
      name: 'Hombre 1',
      icon: '⭐',
      color: '#6366f1',
      x: 500,
      y: 500,
      rotation: 0,
      scale: 1.5,
    }];

    expect(restoreLegacySpriteNodes(nodes, library)[0]?.sprite).toEqual({
      src: '/sprites-3x3/hombre 1.jpg',
      direction: 4,
      spriteSheet: true,
    });
  });

  it('rechaza rutas fuera de cada carpeta de recursos', () => {
    expect(() => parseSpriteManifest(['./twemoji/1f60a.svg'], 'sapiens')).toThrow('ruta inválida');
    expect(() => parseSpriteManifest(['./sprites-3x3/../../other.svg'], 'sprites-3x3')).toThrow('ruta inválida');
  });

  it('muestra nombres legibles con tildes a partir del archivo', () => {
    const [item] = parseSpriteManifest(['./sapiens/mujer-nina-vestido-rosado-con-corazon.png'], 'sapiens');
    expect(item?.name).toBe('Mujer niña vestido rosado con corazón');
  });

  it('actualiza las figuras guardadas con nombres de archivo anteriores', () => {
    const base = { id: 'a', name: '', icon: '⭐', color: '#6366f1', x: 500, y: 500, rotation: 0, scale: 2 };
    const [renamed, encoded, untouched] = migrateRenamedSprites([
      { ...base, sprite: { src: '/sprites-3x3/MUJERES (42).png', direction: 4, spriteSheet: true } },
      { ...base, sprite: { src: '/sapiens/OBJETOS%20(69).png', direction: 4, spriteSheet: false } },
      { ...base, sprite: { src: '/sapiens/otra.png', direction: 4, spriteSheet: false } },
    ]);
    expect(renamed?.sprite?.src).toBe('/sprites-3x3/mujer-embarazada.png');
    expect(encoded?.sprite?.src).toBe('/sapiens/objeto-corazon.png');
    expect(untouched?.sprite?.src).toBe('/sapiens/otra.png');
  });

  it('asigna la categoría según la primera palabra del archivo', () => {
    const items = parseSpriteManifest([
      './sapiens/mujer-embarazada.png',
      './sapiens/MUJERES (3).png',
      './sapiens/hombre-rey.png',
      './sapiens/familia-padres-con-bebe.png',
      './sapiens/objeto-corazon.png',
      './sapiens/arbol.png',
    ], 'sapiens');
    expect(items.map(spriteCategoryOf)).toEqual(['mujer', 'mujer', 'hombre', 'familia', 'objeto', 'otras']);
  });

  it('ubica perro y gato al inicio de su categoría manteniendo el orden del resto', () => {
    const items = parseSpriteManifest([
      './sapiens/objeto-agua.png',
      './sapiens/objeto-corazon.png',
      './sapiens/objeto-gato.png',
      './sapiens/objeto-llave.png',
      './sapiens/objeto-perro.png',
    ], 'sapiens');

    expect(sortCategorySprites(items).map((item) => item.id)).toEqual([
      './sapiens/objeto-perro.png',
      './sapiens/objeto-gato.png',
      './sapiens/objeto-agua.png',
      './sapiens/objeto-corazon.png',
      './sapiens/objeto-llave.png',
    ]);
  });
});
