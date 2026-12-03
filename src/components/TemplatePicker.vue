<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { SessionTemplate } from '../data/templates';
import UiIcon from './UiIcon.vue';

defineProps<{
  templates: SessionTemplate[];
  /** 'new' crea una sesión nueva; 'current' agrega las figuras a la sesión actual. */
  mode: 'new' | 'current';
}>();

const emit = defineEmits<{
  choose: [templateId: string | null];
  close: [];
}>();

const dialog = ref<HTMLElement | null>(null);
onMounted(() => dialog.value?.focus());
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <section
      ref="dialog"
      class="modal template-picker"
      role="dialog"
      aria-modal="true"
      aria-labelledby="template-picker-title"
      tabindex="-1"
      @keydown.esc.stop="emit('close')"
    >
      <header class="modal-header">
        <div>
          <span class="eyebrow">{{ mode === 'new' ? 'NUEVA SESIÓN' : 'PLANTILLAS' }}</span>
          <h2 id="template-picker-title">{{ mode === 'new' ? '¿Cómo quieres empezar?' : 'Agregar figuras desde una plantilla' }}</h2>
        </div>
        <button type="button" class="icon-button" aria-label="Cerrar" @click="emit('close')"><UiIcon name="close" /></button>
      </header>
      <div class="template-grid">
        <button v-if="mode === 'new'" type="button" class="template-card template-empty" @click="emit('choose', null)">
          <strong>Sesión vacía</strong>
          <span>Empieza con el tablero limpio.</span>
        </button>
        <button
          v-for="template in templates"
          :key="template.id"
          type="button"
          class="template-card"
          @click="emit('choose', template.id)"
        >
          <strong>{{ template.name }}</strong>
          <span>{{ template.description }}</span>
          <small>{{ template.figures.map((figure) => figure.role).join(' · ') }}</small>
        </button>
      </div>
      <p class="modal-note">Las figuras se colocan con su rol y su mirada; puedes moverlas o cambiarlas después.</p>
    </section>
  </div>
</template>
