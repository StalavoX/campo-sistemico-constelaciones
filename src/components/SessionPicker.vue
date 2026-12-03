<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref } from 'vue';
import type { Session } from '../types';
import UiIcon from './UiIcon.vue';

const props = defineProps<{
  sessions: Session[];
  currentId: string;
}>();

const emit = defineEmits<{
  select: [id: string];
}>();

const open = ref(false);
const query = ref('');
const root = ref<HTMLElement | null>(null);
const searchInput = ref<HTMLInputElement | null>(null);

const current = computed(() => props.sessions.find((item) => item.id === props.currentId) ?? null);

const dateFormat = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' });

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : dateFormat.format(date);
}

function normalize(value: string) {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('es');
}

const filtered = computed(() => {
  const terms = normalize(query.value).split(/\s+/).filter(Boolean);
  return [...props.sessions]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .filter((item) => {
      if (!terms.length) return true;
      const haystack = normalize(`${item.name} ${item.client} ${item.facilitator}`);
      return terms.every((term) => haystack.includes(term));
    });
});

function onDocumentPointerDown(event: PointerEvent) {
  if (root.value && !root.value.contains(event.target as Node)) close();
}

async function toggle() {
  if (open.value) {
    close();
    return;
  }
  open.value = true;
  query.value = '';
  document.addEventListener('pointerdown', onDocumentPointerDown, true);
  await nextTick();
  searchInput.value?.focus();
}

function close() {
  open.value = false;
  document.removeEventListener('pointerdown', onDocumentPointerDown, true);
}

function choose(id: string) {
  close();
  if (id !== props.currentId) emit('select', id);
}

function onSearchKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && filtered.value[0]) {
    event.preventDefault();
    choose(filtered.value[0].id);
  }
}

onUnmounted(() => document.removeEventListener('pointerdown', onDocumentPointerDown, true));
</script>

<template>
  <div ref="root" class="session-picker" @keydown.esc.stop="close">
    <button
      type="button"
      class="session-picker-trigger"
      :aria-expanded="open"
      aria-haspopup="dialog"
      aria-label="Elegir sesión"
      @click="toggle"
    >
      <span>{{ current?.name || 'Sesión sin título' }}</span>
      <UiIcon name="chevron-down" :size="16" />
    </button>

    <div v-if="open" class="session-picker-popover" role="dialog" aria-label="Sesiones guardadas">
      <label class="session-search">
        <UiIcon name="search" :size="16" />
        <input
          ref="searchInput"
          v-model="query"
          type="search"
          placeholder="Buscar por nombre o cliente…"
          aria-label="Buscar sesión"
          @keydown="onSearchKeydown"
        />
      </label>
      <p class="session-picker-count">{{ filtered.length }} de {{ sessions.length }} sesiones</p>
      <ul class="session-list">
        <li v-for="item in filtered" :key="item.id">
          <button
            type="button"
            class="session-item"
            :class="{ current: item.id === currentId }"
            :aria-current="item.id === currentId ? 'true' : undefined"
            @click="choose(item.id)"
          >
            <strong>{{ item.name || 'Sesión sin título' }}</strong>
            <span class="session-item-meta">
              <span>{{ item.client || 'Sin cliente' }}</span>
              <span>· {{ item.nodes.length }} {{ item.nodes.length === 1 ? 'figura' : 'figuras' }}</span>
            </span>
            <small>Modificada {{ formatDate(item.updatedAt) }}</small>
          </button>
        </li>
      </ul>
      <p v-if="!filtered.length" class="session-empty">No hay sesiones que coincidan con «{{ query }}».</p>
    </div>
  </div>
</template>
