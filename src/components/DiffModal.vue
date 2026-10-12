<template>
  <BaseModal
    size="4xl"
    subtitle="Local workstation vs network share"
    @close="secretsStore.closeDiff()"
  >
    <template #icon>
      <span class="border-primary/30 bg-primary/20 text-primary-fg rounded-lg border p-2">
        <FileText class="size-4" />
      </span>
    </template>
    <template #title>
      <span class="flex items-center gap-2">
        <span class="truncate font-mono">{{ diff.filePath }}</span>
        <span class="badge border-primary/40 bg-primary/20 text-text-main font-mono">
          +{{ stats.added }} / -{{ stats.removed }} lines
        </span>
      </span>
    </template>

    <div
      class="border-border bg-bg-base text-text-muted flex items-center justify-between border-b px-5 py-2 text-xs"
    >
      <div class="flex items-center gap-4">
        <span class="flex items-center gap-1.5">
          <span class="border-success bg-success/30 size-2.5 rounded border" />
          <span>Local addition (Push writes this to the server)</span>
        </span>
        <span class="flex items-center gap-1.5">
          <span class="border-accent bg-accent/30 size-2.5 rounded border" />
          <span>Server addition (Pull writes this locally)</span>
        </span>
      </div>
      <span class="text-text-subtle font-mono text-[11px]">Base: Network Share</span>
    </div>

    <div class="bg-bg-base space-y-0.5 p-4 font-mono text-xs leading-relaxed">
      <template v-for="(part, partIndex) in diffParts" :key="partIndex">
        <div
          v-for="(line, lineIndex) in part.value.split('\n').slice(0, -1)"
          :key="lineIndex"
          class="flex items-start gap-3 rounded-sm px-3 py-0.5 select-text"
          :class="{
            'border-success bg-success/15 text-success border-s-2': part.added,
            'border-accent bg-accent/15 text-accent-fg border-s-2': part.removed,
            'text-text-main hover:bg-surface/60': !part.added && !part.removed,
          }"
        >
          <span class="w-4 shrink-0 font-bold opacity-60 select-none">
            {{ part.added ? '+' : part.removed ? '-' : ' ' }}
          </span>
          <span class="break-all whitespace-pre-wrap">{{ line || ' ' }}</span>
        </div>
      </template>
    </div>

    <template #footer>
      <span class="text-text-subtle me-auto text-xs">
        Pushing snapshots the existing share file into
        <code class="text-primary-fg">.history/</code>
      </span>
      <button class="btn-secondary" @click="secretsStore.closeDiff()">Cancel</button>
      <button
        class="btn-secondary"
        :disabled="secretsStore.isSyncing"
        @click="secretsStore.syncFile(diff.filePath, 'pull')"
      >
        <ArrowDownCircle class="size-3.5" />
        <span>Pull to Local</span>
      </button>
      <button
        class="btn-primary"
        :disabled="secretsStore.isSyncing"
        @click="secretsStore.syncFile(diff.filePath, 'push')"
      >
        <ArrowUpCircle class="size-3.5" />
        <span>Push to Server</span>
      </button>
    </template>
  </BaseModal>
</template>

<script setup lang="ts">
  import { computed } from 'vue';
  import { diffLines, type Change } from 'diff';
  import { ArrowDownCircle, ArrowUpCircle, FileText } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import { useSecretsStore, type OpenDiff } from '@/stores/secrets.store';

  const { diff } = defineProps<{ diff: OpenDiff }>();

  const secretsStore = useSecretsStore();

  /** Line diff with the server copy as the base, so additions are what Push would write. */
  const diffParts = computed<Change[]>(() => diffLines(diff.remoteContent, diff.localContent));

  /** Added/removed line counts for the header badge. */
  const stats = computed(() => {
    let added = 0;
    let removed = 0;
    for (const part of diffParts.value) {
      const lines = part.value.split('\n').filter(Boolean).length;
      if (part.added) added += lines;
      if (part.removed) removed += lines;
    }
    return { added, removed };
  });
</script>
