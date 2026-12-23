<template>
  <div
    v-if="shown"
    class="flex shrink-0 items-start justify-between gap-4 border-b px-4 py-2 text-xs"
    :class="KIND_CLASSES[shown.kind]"
    role="alert"
  >
    <span class="min-w-0 wrap-anywhere select-text">{{ shown.text }}</span>
    <slot v-if="notice" />
    <button
      v-else
      class="shrink-0 cursor-pointer opacity-70 hover:opacity-100"
      aria-label="Dismiss message"
      @click="noticeStore.clear()"
    >
      <X class="size-3.5" />
    </button>
  </div>
</template>

<script setup lang="ts">
  import { computed } from 'vue';
  import { X } from '@lucide/vue';
  import { type Notice, useNoticeStore } from '@/stores/notice.store';

  /** A fixed notice belongs to its page and stays until its cause is gone; otherwise the app-wide one shows. */
  const { notice = undefined } = defineProps<{ notice?: Notice }>();

  const KIND_CLASSES: Record<Notice['kind'], string> = {
    error: 'border-danger/40 bg-danger/15 text-danger',
    warning: 'border-warning/40 bg-warning/15 text-text-main',
    info: 'border-primary/40 bg-primary/15 text-text-main',
  };

  const noticeStore = useNoticeStore();
  const shown = computed(() => notice ?? noticeStore.notice);
</script>
