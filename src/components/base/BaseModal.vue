<template>
  <!-- Native modal dialog: showModal() makes the rest of the app inert (a real focus trap) and Esc closes it -->
  <dialog
    ref="dialog"
    class="text-text-main m-auto max-h-none w-full overflow-visible bg-transparent p-0 backdrop:bg-black/80 backdrop:backdrop-blur-xs"
    :class="WIDTHS[size]"
    :aria-labelledby="titleId"
    :closedby="locked ? 'none' : undefined"
    @close="handleNativeClose"
  >
    <div
      ref="panel"
      tabindex="-1"
      class="card animate-in fade-in zoom-in-95 flex max-h-[85vh] w-full flex-col overflow-hidden shadow-2xl duration-150 focus:outline-none"
    >
      <header
        class="border-border bg-bg-subtle flex items-center justify-between gap-3 border-b px-5 py-3.5"
      >
        <div class="flex min-w-0 items-center gap-3">
          <slot name="icon" />
          <div class="min-w-0">
            <h2 :id="titleId" class="truncate text-sm font-semibold tracking-normal">
              <slot name="title">{{ title }}</slot>
            </h2>
            <p v-if="subtitle" class="muted">{{ subtitle }}</p>
          </div>
        </div>
        <button v-if="!locked" class="icon-btn" aria-label="Close dialog" @click="emit('close')">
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
  </dialog>
</template>

<script setup lang="ts">
  import { onBeforeUnmount, onMounted, useId, useTemplateRef } from 'vue';
  import { X } from '@lucide/vue';

  const {
    title = '',
    subtitle = '',
    size = 'md',
    locked = false,
  } = defineProps<{
    title?: string;
    subtitle?: string;
    size?: 'md' | 'lg' | '2xl' | '3xl' | '4xl';
    /** Work is running that must not be hidden, so neither Esc nor the close button is available. */
    locked?: boolean;
  }>();
  const emit = defineEmits<{ (e: 'close'): void }>();

  const WIDTHS = {
    md: 'max-w-md',
    lg: 'max-w-lg',
    '2xl': 'max-w-2xl',
    '3xl': 'max-w-3xl',
    '4xl': 'max-w-4xl',
  };
  const titleId = useId();
  const dialog = useTemplateRef<HTMLDialogElement>('dialog');
  const panel = useTemplateRef<HTMLDivElement>('panel');

  // Whatever had focus before opening gets it back on close (e.g. the button that opened us)
  let returnFocusTo: HTMLElement | null = null;
  let isUnmounting = false;

  /** Esc (or any native close) asks the owner to close; the owner unmounts us. */
  function handleNativeClose() {
    if (isUnmounting) return;
    // Chromium lets a repeated Esc through whatever the page asks for
    if (locked) dialog.value?.showModal();
    else emit('close');
  }

  onMounted(() => {
    returnFocusTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.value?.showModal();
    // Start keyboard users at the dialog itself rather than on its close button
    panel.value?.focus();
  });

  onBeforeUnmount(() => {
    isUnmounting = true;
    dialog.value?.close();
    if (returnFocusTo?.isConnected) returnFocusTo.focus();
  });
</script>
