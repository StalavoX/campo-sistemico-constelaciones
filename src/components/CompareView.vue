<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import type { Session } from '../types';
import FieldBoard from './FieldBoard.vue';
import UiIcon from './UiIcon.vue';

const props = defineProps<{
  current: Session;
  source: Session | null;
  sessions: Session[];
  theme: 'dark' | 'light';
}>();

const emit = defineEmits<{
  changeSource: [id: string];
  close: [];
}>();

const candidates = computed(() =>
  [...props.sessions]
    .filter((item) => item.id !== props.current.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
);

const dialog = ref<HTMLElement | null>(null);
onMounted(() => dialog.value?.focus());

function onSourceChange(event: Event) {
  const id = (event.target as HTMLSelectElement).value;
  if (id) emit('changeSource', id);
}
</script>

<template>
  <div class="modal-backdrop compare-backdrop" @click.self="emit('close')">
    <section
      ref="dialog"
      class="modal compare-view"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compare-title"
      tabindex="-1"
      @keydown.esc.stop="emit('close')"
    >
      <header class="modal-header">
        <div>
          <span class="eyebrow">COMPARAR</span>
          <h2 id="compare-title">Imagen inicial y estado actual</h2>
        </div>
        <label class="compare-source">
          <span>Imagen inicial</span>
          <select :value="source?.id ?? ''" @change="onSourceChange">
            <option value="" disabled>Elige una sesión…</option>
            <option v-for="item in candidates" :key="item.id" :value="item.id">{{ item.name || 'Sesión sin título' }}</option>
          </select>
        </label>
        <button type="button" class="icon-button" aria-label="Cerrar comparación" @click="emit('close')"><UiIcon name="close" /></button>
      </header>

      <div class="compare-columns">
        <figure class="compare-pane">
          <figcaption><strong>Imagen inicial</strong><span>{{ source?.name ?? 'Sin seleccionar' }}</span></figcaption>
          <div class="compare-board">
            <FieldBoard v-if="source" :nodes="source.nodes" :lines="source.lines" :theme="theme" readonly />
            <p v-else class="compare-placeholder">
              Elige arriba la sesión que representa la imagen inicial. Al usar «Duplicar constelación», la copia queda enlazada automáticamente con la original.
            </p>
          </div>
        </figure>
        <figure class="compare-pane">
          <figcaption><strong>Estado actual</strong><span>{{ current.name }}</span></figcaption>
          <div class="compare-board">
            <FieldBoard :nodes="current.nodes" :lines="current.lines" :theme="theme" readonly />
          </div>
        </figure>
      </div>
    </section>
  </div>
</template>
