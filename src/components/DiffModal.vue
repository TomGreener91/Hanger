<template>
  <BaseModal
    size="4xl"
    :subtitle="
      keyConflicts.length
        ? 'Both sides changed the same variables. Choose a value for each.'
        : 'Local workstation vs network share'
    "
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
        <span
          v-if="secretsStore.conflictQueue.length"
          class="badge border-warning/30 bg-warning/15 text-warning"
        >
          {{ secretsStore.conflictQueue.length }} more
          {{ secretsStore.conflictQueue.length === 1 ? 'file' : 'files' }} after this
        </span>
      </span>
    </template>

    <section
      v-if="keyConflicts.length"
      class="border-border bg-bg-subtle space-y-3 border-b p-4"
      aria-labelledby="conflict-heading"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p id="conflict-heading" class="text-text-main text-xs">
          Pick which value to keep for each variable. Every other change, on either side, is merged
          automatically.
        </p>
        <div v-if="keyConflicts.length > 1" class="flex shrink-0 items-center gap-2">
          <button
            v-for="side in SIDES"
            :key="side.choice"
            type="button"
            class="btn-secondary px-2.5 py-1 text-xs"
            @click="chooseAll(side.choice)"
          >
            {{ side.bulkLabel }}
          </button>
        </div>
      </div>
      <div
        v-for="conflict in keyConflicts"
        :key="conflict.key"
        class="card space-y-2 p-3"
        role="group"
        :aria-label="`Choose a value for ${conflict.key}`"
      >
        <span class="text-text-strong font-mono text-xs font-bold">{{ conflict.key }}</span>
        <div class="grid grid-cols-2 gap-2">
          <button
            v-for="side in SIDES"
            :key="side.choice"
            type="button"
            class="focus-visible:ring-primary-fg flex cursor-pointer flex-col gap-1 rounded-lg border p-2.5 text-start transition focus-visible:ring-2 focus-visible:outline-none"
            :class="choices[conflict.key] === side.choice ? side.activeClass : IDLE_CLASS"
            :aria-pressed="choices[conflict.key] === side.choice"
            @click="choices[conflict.key] = side.choice"
          >
            <span class="flex items-center justify-between text-[11px] font-bold">
              <span class="text-text-strong">{{ side.label }}</span>
              <Check v-if="choices[conflict.key] === side.choice" class="size-3.5" />
            </span>
            <span
              v-if="conflict[side.choice] !== undefined"
              class="text-text-main font-mono text-[11px] break-all whitespace-pre-wrap"
            >
              {{ conflict[side.choice] || '(empty)' }}
            </span>
            <span v-else class="text-text-subtle text-[11px] italic">Deleted</span>
          </button>
        </div>
      </div>
    </section>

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
        {{
          keyConflicts.length
            ? "Pull or Push replaces the whole file, dropping the other side's other changes (a backup is kept)."
            : 'Pushing snapshots the existing share file into .history/'
        }}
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
        :class="keyConflicts.length ? 'btn-secondary' : 'btn-primary'"
        :disabled="secretsStore.isSyncing"
        @click="secretsStore.syncFile(diff.filePath, 'push')"
      >
        <ArrowUpCircle class="size-3.5" />
        <span>Push to Server</span>
      </button>
      <button
        v-if="keyConflicts.length"
        class="btn-primary"
        :disabled="secretsStore.isSyncing || !allChosen"
        :title="allChosen ? '' : 'Choose a value for every variable first'"
        @click="secretsStore.syncFile(diff.filePath, 'sync', { ...choices })"
      >
        <GitMerge class="size-3.5" />
        <span>Merge with My Choices</span>
      </button>
    </template>
  </BaseModal>
</template>

<script setup lang="ts">
  import { computed, ref, watch } from 'vue';
  import { diffLines, type Change } from 'diff';
  import { ArrowDownCircle, ArrowUpCircle, Check, FileText, GitMerge } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import { useSecretsStore, type OpenDiff } from '@/stores/secrets.store';
  import type { SecretResolution } from '@/types';

  const { diff } = defineProps<{ diff: OpenDiff }>();

  const IDLE_CLASS = 'border-border bg-bg-base hover:border-text-subtle';
  const SIDES = [
    {
      choice: 'local',
      label: 'Mine (this computer)',
      bulkLabel: 'Use all mine',
      activeClass: 'border-primary bg-primary/15 text-primary-fg shadow-xs',
    },
    {
      choice: 'remote',
      label: 'Server (team copy)',
      bulkLabel: 'Use all server',
      activeClass: 'border-success bg-success/15 text-success shadow-xs',
    },
  ] as const;

  const secretsStore = useSecretsStore();

  // variable -> chosen side; reset whenever a different conflict opens
  const choices = ref<Record<string, SecretResolution>>({});
  watch(
    () => diff,
    () => (choices.value = {}),
  );

  /** Conflicting variables that can be settled one by one (not whole-file conflicts). */
  const keyConflicts = computed(() => diff.conflicts ?? []);
  // `in` (not Object.hasOwn) so Vue tracks it: hasOwn bypasses the proxy's `has` trap, which left
  // this stuck at false and Merge disabled after every choice was made
  const allChosen = computed(() => keyConflicts.value.every((c) => c.key in choices.value));

  /** Pick one side for every conflicting variable; individual cards can still be changed after. */
  function chooseAll(side: SecretResolution): void {
    choices.value = Object.fromEntries(keyConflicts.value.map((c) => [c.key, side]));
  }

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
