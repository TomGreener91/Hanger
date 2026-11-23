<template>
  <div
    v-if="noticeStore.notice"
    class="flex shrink-0 items-start justify-between gap-4 border-b px-4 py-2 text-xs"
    :class="
      noticeStore.notice.kind === 'error'
        ? 'border-danger/40 bg-danger/15 text-danger'
        : 'border-primary/40 bg-primary/15 text-text-main'
    "
    role="alert"
  >
    <span class="break-all select-text">{{ noticeStore.notice.text }}</span>
    <button
      class="shrink-0 cursor-pointer opacity-70 hover:opacity-100"
      aria-label="Dismiss message"
      @click="noticeStore.clear()"
    >
      <X class="size-3.5" />
    </button>
  </div>
</template>

<script setup lang="ts">
  import { X } from '@lucide/vue';
  import { useNoticeStore } from '@/stores/notice.store';

  const noticeStore = useNoticeStore();
</script>
