<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="titleId"
  >
    <div
      ref="panel"
      tabindex="-1"
      class="card animate-in fade-in zoom-in-95 flex max-h-[85vh] w-full flex-col overflow-hidden shadow-2xl duration-150 focus:outline-none"
      :class="WIDTHS[size]"
    >
      <header
        class="border-border bg-bg-subtle flex items-center justify-between gap-3 border-b px-5 py-3.5"
      >
        <div class="flex min-w-0 items-center gap-3">
          <slot name="icon" />
          <div class="min-w-0">
            <h3 :id="titleId" class="truncate">
              <slot name="title">{{ title }}</slot>
            </h3>
            <p v-if="subtitle" class="muted">{{ subtitle }}</p>
          </div>
        </div>
        <button class="icon-btn" aria-label="Close dialog" @click="emit('close')">
          <X class="size-4" />
        </button>
      </header>

      <div class="flex-1 overflow-y-auto">
        <slot />
      </div>

      <footer
        v-if="$slots.footer"
        class="border-border bg-bg-subtle flex items-center justify-end gap-2 border-t px-5 py-3"
      >
        <slot name="footer" />
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { onMounted, onUnmounted, useId, useTemplateRef } from 'vue';
  import { X } from '@lucide/vue';

  const {
    title = '',
    subtitle = '',
    size = 'md',
  } = defineProps<{
    title?: string;
    subtitle?: string;
    size?: 'md' | 'lg' | '2xl' | '4xl';
  }>();
  const emit = defineEmits<{ (e: 'close'): void }>();

  const WIDTHS = { md: 'max-w-md', lg: 'max-w-lg', '2xl': 'max-w-2xl', '4xl': 'max-w-4xl' };
  const titleId = useId();
  const panel = useTemplateRef<HTMLDivElement>('panel');

  /** Close on Escape from anywhere while the dialog is open. */
  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') emit('close');
  }

  onMounted(() => {
    window.addEventListener('keydown', handleKeydown);
    // Move focus into the dialog so keyboard users start inside it
    panel.value?.focus();
  });
  onUnmounted(() => window.removeEventListener('keydown', handleKeydown));
</script>
