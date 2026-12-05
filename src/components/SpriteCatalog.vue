<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { sortCategorySprites, spriteCategories, spriteCategoryOf, type SpriteCategoryId } from '../data/sprites';
import type { SpriteLibraryItem } from '../types';

const props = defineProps<{
  items: SpriteLibraryItem[];
  selectedSrc: string | null;
  theme?: 'dark' | 'light';
}>();

const emit = defineEmits<{
  (e: 'select', item: SpriteLibraryItem): void;
}>();

type Filter = SpriteCategoryId | 'all';
const STORAGE_KEY = 'campo-sistemico-catalog-category';

function loadFilter(): Filter {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'all' || spriteCategories.some((category) => category.id === saved)) return saved as Filter;
  } catch {
    // almacenamiento no disponible
  }
  return 'all';
}

const activeFilter = ref<Filter>(loadFilter());
watch(activeFilter, (value) => {
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // noop
  }
});

const visibleItems = computed(() =>
  props.items.filter((item) => item.isLibraryPrimary !== false),
);

/** Grupos por categoría, en el orden definido y solo con las que tienen imágenes. */
const groups = computed(() => {
  const byCategory = new Map<SpriteCategoryId, SpriteLibraryItem[]>();
  for (const item of visibleItems.value) {
    const id = spriteCategoryOf(item);
    const list = byCategory.get(id) ?? [];
    list.push(item);
    byCategory.set(id, list);
  }
  return spriteCategories
    .filter((category) => byCategory.has(category.id))
    .map((category) => ({ ...category, items: sortCategorySprites(byCategory.get(category.id)!) }));
});

// Si la categoría guardada ya no tiene imágenes, se vuelve a «Todas».
const effectiveFilter = computed<Filter>(() =>
  activeFilter.value !== 'all' && !groups.value.some((group) => group.id === activeFilter.value) ? 'all' : activeFilter.value,
);

const shownGroups = computed(() =>
  effectiveFilter.value === 'all' ? groups.value : groups.value.filter((group) => group.id === effectiveFilter.value),
);

const scroller = ref<HTMLElement | null>(null);
const hoveredItem = ref<SpriteLibraryItem | null>(null);
const previewPos = ref({ x: 0, y: 0 });

function chooseFilter(value: Filter) {
  activeFilter.value = value;
  hoveredItem.value = null;
  scroller.value?.scrollTo({ top: 0 });
}

function isItemSelected(item: SpriteLibraryItem): boolean {
  if (!props.selectedSrc) return false;
  if (item.src === props.selectedSrc) return true;
  if (item.equivalentId && item.equivalentId.endsWith(props.selectedSrc.replace(/^.*\//, ''))) return true;
  return false;
}

function getPreviewItem(item: SpriteLibraryItem): SpriteLibraryItem {
  return item.equivalentId && !item.spriteSheet
    ? props.items.find((candidate) => candidate.id === item.equivalentId && candidate.spriteSheet) ?? item
    : item;
}

function handleSelect(item: SpriteLibraryItem) {
  hoveredItem.value = null;
  // Si el elemento es una figura emparejada con una hoja 3x3, pasar la hoja 3x3 para que el tablero tenga las 9 miradas
  emit('select', getPreviewItem(item));
}

function onCardPointerEnter(event: PointerEvent, item: SpriteLibraryItem) {
  if (event.pointerType === 'touch') return;
  const target = event.currentTarget as HTMLElement | null;
  if (!target) return;
  const rect = target.getBoundingClientRect();
  const previewSize = 184;
  const margin = 12;
  const rightCandidate = rect.right + 14;
  const x = rightCandidate + previewSize <= window.innerWidth - margin
    ? rightCandidate
    : Math.max(margin, rect.left - previewSize - 14);
  const rawY = rect.top + rect.height / 2 - previewSize / 2;
  const y = Math.min(Math.max(margin, rawY), window.innerHeight - previewSize - margin);
  previewPos.value = { x: Math.round(x), y: Math.round(y) };
  hoveredItem.value = getPreviewItem(item);
}

function clearHover() {
  hoveredItem.value = null;
}

onUnmounted(() => {
  hoveredItem.value = null;
});
</script>

<template>
  <div class="sprite-catalog" :class="{ 'theme-light': theme === 'light' }">
    <div v-if="!visibleItems.length" class="catalog-empty">
      <p>No hay personajes disponibles.</p>
      <small>Coloca imágenes en <code>public/sapiens</code> o <code>public/sprites-3x3</code> para ampliar la biblioteca.</small>
    </div>

    <template v-else>
      <div class="catalog-categories" role="group" aria-label="Filtrar por categoría">
        <button
          type="button"
          class="category-chip"
          :class="{ active: effectiveFilter === 'all' }"
          :aria-pressed="effectiveFilter === 'all'"
          @click="chooseFilter('all')"
        >Todas <span>{{ visibleItems.length }}</span></button>
        <button
          v-for="group in groups"
          :key="group.id"
          type="button"
          class="category-chip"
          :class="{ active: effectiveFilter === group.id }"
          :aria-pressed="effectiveFilter === group.id"
          @click="chooseFilter(group.id)"
        >{{ group.label }} <span>{{ group.items.length }}</span></button>
      </div>

      <div ref="scroller" class="catalog-scroll" @scroll="clearHover" @pointerleave="clearHover">
        <section v-for="group in shownGroups" :key="group.id" class="catalog-group" :aria-label="group.label">
          <h3 v-if="effectiveFilter === 'all'" class="catalog-group-title">{{ group.label }} <small>{{ group.items.length }}</small></h3>
          <div class="catalog-grid" role="list">
            <button
              v-for="item in group.items"
              :key="item.id"
              type="button"
              class="sprite-card"
              :class="{ 'is-active': isItemSelected(item) }"
              :title="item.name"
              :aria-label="item.name"
              @pointerenter="onCardPointerEnter($event, item)"
              @pointerleave="clearHover"
              @click="handleSelect(item)"
            >
              <span
                class="sprite-crop"
                :class="{ 'is-figure': !item.spriteSheet }"
                :style="{
                  backgroundImage: `url('${item.src}')`,
                  backgroundSize: item.spriteSheet ? '300% 300%' : 'contain',
                  backgroundPosition: item.spriteSheet ? '50% 50%' : 'center center',
                }"
              />
              <span v-if="isItemSelected(item)" class="sprite-badge" aria-hidden="true">✓</span>
            </button>
          </div>
        </section>
      </div>

      <Teleport to="body">
        <div
          v-if="hoveredItem"
          class="sprite-hover-preview"
          :class="{ 'theme-light': theme === 'light' }"
          :style="{ left: `${previewPos.x}px`, top: `${previewPos.y}px` }"
          aria-hidden="true"
        >
          <span
            class="sprite-hover-crop"
            :style="{
              backgroundImage: `url('${hoveredItem.src}')`,
              backgroundSize: hoveredItem.spriteSheet ? '300% 300%' : 'contain',
              backgroundPosition: hoveredItem.spriteSheet ? '50% 50%' : 'center center',
            }"
          />
        </div>
      </Teleport>
    </template>
  </div>
</template>

<style scoped>
.sprite-catalog {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  height: 100%;
}

.catalog-categories {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.category-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border: 1px solid rgba(148, 163, 184, 0.22);
  border-radius: 999px;
  color: #b7c1d5;
  background: rgba(17, 26, 43, 0.9);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s, color 0.15s;
}

.category-chip span {
  color: #7f8aa3;
  font-size: 10px;
  font-weight: 700;
}

.category-chip:hover {
  border-color: rgba(165, 180, 252, 0.5);
  color: #eef2ff;
}

.category-chip.active {
  border-color: rgba(165, 180, 252, 0.7);
  color: #ffffff;
  background: rgba(99, 102, 241, 0.28);
}

.category-chip.active span {
  color: #c7d2fe;
}

.catalog-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}

.catalog-group + .catalog-group {
  margin-top: 14px;
}

.catalog-group-title {
  position: sticky;
  z-index: 1;
  top: 0;
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin: 0 0 8px;
  padding: 6px 2px;
  color: #c7d2fe;
  background: rgba(17, 24, 39, 0.96);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.catalog-group-title small {
  color: #7f8aa3;
  font-size: 10px;
  letter-spacing: 0;
}

.catalog-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
  gap: 8px;
  padding: 4px 2px 6px;
  overflow: visible;
}

.sprite-card {
  position: relative;
  display: flex;
  justify-content: center;
  align-items: center;
  aspect-ratio: 1;
  padding: 5px;
  border: 1px solid rgba(148, 163, 184, 0.18);
  border-radius: 12px;
  background: rgba(30, 41, 59, 0.7);
  color: #e2e8f0;
  cursor: pointer;
  transition: transform 0.16s ease-out, border-color 0.16s ease-out, background 0.16s ease-out, box-shadow 0.16s ease-out;
}

.sprite-card:hover {
  z-index: 4;
  border-color: #818cf8;
  background: rgba(49, 46, 129, 0.42);
  color: #ffffff;
  transform: translateY(-2px) scale(1.06);
  box-shadow: 0 8px 20px rgba(15, 23, 42, 0.45);
}

.sprite-card.is-active {
  border-color: #c4b5fd;
  background: rgba(79, 70, 229, 0.35);
  box-shadow: 0 0 0 2px rgba(129, 140, 248, 0.4), 0 6px 18px rgba(79, 70, 229, 0.22);
}

.sprite-crop {
  width: 78%;
  height: 78%;
  max-width: 100%;
  max-height: 100%;
  border-radius: 8px;
  background-color: transparent !important;
  background-repeat: no-repeat;
  transition: transform 0.18s ease-out;
}

.sprite-card:hover .sprite-crop {
  transform: scale(1.26);
}

.sprite-hover-preview {
  position: fixed;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 184px;
  height: 184px;
  padding: 12px;
  border: 1px solid rgba(129, 140, 248, 0.45);
  border-radius: 18px;
  background: rgba(15, 23, 42, 0.92);
  backdrop-filter: blur(12px);
  box-shadow: 0 20px 48px rgba(0, 0, 0, 0.52), 0 0 0 1px rgba(255, 255, 255, 0.06);
  pointer-events: none;
  animation: hover-preview-in 0.14s ease-out;
}

.sprite-hover-preview.theme-light {
  border-color: rgba(79, 70, 229, 0.38);
  background: rgba(255, 255, 255, 0.96);
  box-shadow: 0 18px 42px rgba(15, 23, 42, 0.18), 0 0 0 1px rgba(79, 70, 229, 0.1);
}

.sprite-hover-crop {
  display: block;
  width: 156px;
  height: 156px;
  background-color: transparent !important;
  background-repeat: no-repeat;
}

@keyframes hover-preview-in {
  from {
    opacity: 0;
    transform: scale(0.92);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}

.sprite-name {
  flex: 1;
  font-size: 11.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sprite-badge {
  position: absolute;
  top: -5px;
  right: -5px;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border: 2px solid #0f172a;
  border-radius: 50%;
  background: #818cf8;
  color: #0f172a;
  font-size: 10px;
  font-weight: 800;
  line-height: 1;
}

.catalog-empty {
  padding: 24px 12px;
  text-align: center;
  color: #94a3b8;
  font-size: 12px;
  line-height: 1.5;
}

.catalog-empty code {
  color: #c7d2fe;
  background: rgba(15, 23, 42, 0.6);
  padding: 1px 4px;
  border-radius: 4px;
}

/* Modo claro */
.theme-light .category-chip {
  border-color: #cbd5e1;
  color: #334155;
  background: #ffffff;
}

.theme-light .category-chip span {
  color: #64748b;
}

.theme-light .category-chip.active {
  border-color: #6366f1;
  color: #312e81;
  background: #eef2ff;
}

.theme-light .catalog-group-title {
  color: #4338ca;
  background: rgba(248, 250, 252, 0.97);
}

.theme-light .sprite-card {
  border-color: #cbd5e1;
  background: #ffffff;
  color: #1e293b;
}

.theme-light .sprite-card:hover {
  border-color: #6366f1;
  background: #f1f5f9;
  color: #0f172a;
}

.theme-light .sprite-card.is-active {
  border-color: #4f46e5;
  background: #eef2ff;
  box-shadow: 0 0 0 2px rgba(79, 70, 229, 0.3), 0 6px 18px rgba(79, 70, 229, 0.15);
}

.theme-light .sprite-badge {
  border-color: #ffffff;
  background: #4f46e5;
  color: #ffffff;
}
</style>
