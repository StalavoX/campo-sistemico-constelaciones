import { describe, expect, it } from 'vitest';
import { clampToField, formatClockPosition, getClockHour, getOrientationLabel, getTwemojiAssetFilename, getZone, normalizeOrientation, validateSession } from './utils';

const validSession = {
  id: 'session-1',
  name: 'Sesión de prueba',
  client: '',
  notes: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  nodes: [
    { id: 'node-1', name: 'Persona', icon: '👤', color: '#818cf8', x: 500, y: 500, rotation: 0, scale: 1 },
    { id: 'node-2', name: 'Destino', icon: '🧭', color: '#64748b', x: 800, y: 500, rotation: 45, scale: 1.2 },
  ],
  lines: [
    { id: 'line-1', from: 'node-1', to: 'node-2', kind: 'dashed', label: 'Apoyo', color: '#a5b4fc' },
  ],
};

describe('validación de sesiones', () => {
  it('usa un recurso local cuando una sesión contiene un icono ajeno al catálogo', () => {
    expect(getTwemojiAssetFilename('👤')).toBe('2b50.svg');
  });

  it('acepta los datos de sesión y conserva los vínculos válidos', () => {
    const result = validateSession({
      ...validSession,
      lines: [{ ...validSession.lines[0], arrow: 'forward' }],
    });
    expect(result.nodes).toHaveLength(2);
    expect(result.lines[0]?.label).toBe('Apoyo');
    expect(result.lines[0]?.arrow).toBe('forward');
  });

  it('rechaza vínculos que apuntan a elementos inexistentes', () => {
    expect(() => validateSession({
      ...validSession,
      lines: [{ id: 'broken', from: 'missing', to: 'node-2' }],
    })).toThrow('El vínculo 1 referencia elementos inválidos.');
  });

  it('rechaza identificadores de vínculos duplicados', () => {
    expect(() => validateSession({
      ...validSession,
      lines: [validSession.lines[0], { ...validSession.lines[0], from: 'node-2', to: 'node-1' }],
    })).toThrow('El identificador del vínculo 2 está duplicado.');
  });

  it('limita posiciones y tamaños al tablero', () => {
    const result = validateSession({
      ...validSession,
      lines: [],
      nodes: [{ ...validSession.nodes[0], x: 4000, y: -40, scale: 10 }],
    });
    expect(result.nodes[0]).toMatchObject({ x: 960, y: 40, scale: 2.8 });
  });

  it('reemplaza colores inválidos importados por valores seguros', () => {
    const result = validateSession({
      ...validSession,
      lines: [],
      nodes: [{ ...validSession.nodes[0], color: 'url(https://example.invalid)' }],
    });
    expect(result.nodes[0]?.color).toBe('#6366f1');
  });

  it('conserva ilustraciones completas válidas y descarta estilos importados no seguros', () => {
    const figure = {
      skin: '#c98258',
      hair: '#29201f',
      outfit: '#9d77c9',
      hairStyle: 'long',
      body: 'pants',
    };
    const valid = validateSession({
      ...validSession,
      lines: [],
      nodes: [{ ...validSession.nodes[0], figure }],
    });
    expect(valid.nodes[0]?.figure).toEqual(figure);

    const invalid = validateSession({
      ...validSession,
      lines: [],
      nodes: [{ ...validSession.nodes[0], figure: { ...figure, skin: 'url(javascript:alert(1))' } }],
    });
    expect(invalid.nodes[0]?.figure).toBeUndefined();
  });

  it('conserva figuras y hojas 3×3 válidas y descarta rutas o direcciones inválidas', () => {
    const sprite = { src: 'data:image/png;base64,AAAA', direction: 8, spriteSheet: true };
    const valid = validateSession({
      ...validSession,
      lines: [],
      nodes: [{ ...validSession.nodes[0], sprite }],
    });
    expect(valid.nodes[0]?.sprite).toEqual(sprite);

    const figure = { ...sprite, direction: 4, spriteSheet: false };
    const individual = validateSession({
      ...validSession,
      lines: [],
      nodes: [{ ...validSession.nodes[0], sprite: figure }],
    });
    expect(individual.nodes[0]?.sprite).toEqual(figure);

    const localSprite = { src: '/sprites-3x3/hombre%201.jpg', direction: 4, spriteSheet: true };
    const local = validateSession({
      ...validSession,
      lines: [],
      nodes: [{ ...validSession.nodes[0], sprite: localSprite }],
    });
    expect(local.nodes[0]?.sprite).toEqual(localSprite);

    const invalid = validateSession({
      ...validSession,
      lines: [],
      nodes: [{ ...validSession.nodes[0], sprite: { src: 'https://example.invalid/sprite.png', direction: 4 } }],
    });
    expect(invalid.nodes[0]?.sprite).toBeUndefined();

    const invalidDirection = validateSession({
      ...validSession,
      lines: [],
      nodes: [{ ...validSession.nodes[0], sprite: { ...localSprite, direction: 9 } }],
    });
    expect(invalidDirection.nodes[0]?.sprite).toBeUndefined();
  });

  it('conserva iconos de persona locales para mantener sus rasgos visuales', () => {
    const result = validateSession({
      ...validSession,
      lines: [],
      nodes: [{
        ...validSession.nodes[0],
        name: 'Mujer Afro',
        icon: '👩🏿‍🦱',
        figure: {
          skin: '#603b32',
          hair: '#181517',
          outfit: '#d07182',
          hairStyle: 'curly',
          body: 'dress',
        },
      }],
    });
    expect(result.nodes[0]?.icon).toMatch(/^sapiens:persona-sapiens-/u);
  });
});

describe('posición en el reloj', () => {
  it('clasifica las zonas concéntricas', () => {
    expect(getZone(500, 500)).toBe('Núcleo');
    expect(getZone(700, 500)).toBe('Medio');
    expect(getZone(900, 500)).toBe('Exterior');
  });

  it('calcula las posiciones horarias y reconoce el centro', () => {
    expect(getClockHour(500, 100)).toBe(12);
    expect(getClockHour(900, 500)).toBe(3);
    expect(getClockHour(500, 500)).toBeNull();
  });

  it('formatea la ubicación combinando zona y hora', () => {
    expect(formatClockPosition(500, 500)).toBe('Núcleo · Centro');
    expect(formatClockPosition(900, 500)).toBe('Exterior · 3h');
  });
});

describe('dirección de la mirada', () => {
  it('limita la orientación a cuatro direcciones sin inclinar la figura', () => {
    expect([0, 90, 180, 270].map(getOrientationLabel)).toEqual(['Arriba', 'Derecha', 'Abajo', 'Izquierda']);
    expect(normalizeOrientation(359)).toBe(0);
    expect(normalizeOrientation(360)).toBe(0);
    expect(normalizeOrientation(46)).toBe(90);
    expect(normalizeOrientation(-90)).toBe(270);
  });

  it('normaliza orientaciones antiguas al cargar sesiones', () => {
    const result = validateSession({
      ...validSession,
      lines: [],
      nodes: [
        { ...validSession.nodes[0], rotation: 45 },
        { ...validSession.nodes[1], rotation: 360 },
      ],
    });
    expect(result.nodes.map((node) => node.rotation)).toEqual([90, 0]);
  });
});

describe('notas, estado y sesión de origen', () => {
  it('conserva notas y estado válidos de las figuras', () => {
    const result = validateSession({
      ...validSession,
      sourceSessionId: 'session-0',
      nodes: [
        { ...validSession.nodes[0], notes: 'Siente calor en el pecho', status: 'excluded' },
        { ...validSession.nodes[1], status: 'present' },
      ],
    });
    expect(result.sourceSessionId).toBe('session-0');
    expect(result.nodes[0]?.notes).toBe('Siente calor en el pecho');
    expect(result.nodes[0]?.status).toBe('excluded');
    expect(result.nodes[1]?.status).toBeUndefined();
  });

  it('descarta estados desconocidos', () => {
    const result = validateSession({
      ...validSession,
      nodes: [{ ...validSession.nodes[0], status: 'otro' }, validSession.nodes[1]],
    });
    expect(result.nodes[0]?.status).toBeUndefined();
  });

  it('mantiene las posiciones dentro del reloj', () => {
    expect(clampToField(960, 960)).toEqual({ x: 830, y: 830 });
    expect(clampToField(500, 520)).toEqual({ x: 500, y: 520 });
  });
});
