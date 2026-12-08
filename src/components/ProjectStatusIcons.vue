<template>
  <!-- Icons match the tabs they point to (Secrets, Git); a project with nothing to do shows none -->
  <span class="flex shrink-0 items-center gap-2 font-mono text-[10px] empty:hidden">
    <Boxes
      v-if="isChecking && badge.signal !== 'remote'"
      class="text-text-subtle size-3 motion-safe:animate-pulse"
      aria-hidden="true"
    />
    <span
      v-else-if="showsSecrets"
      class="flex items-center gap-0.5"
      :class="badge.toneClass"
      :title="badge.title"
      aria-hidden="true"
    >
      <Boxes class="size-3" />
      <span v-if="badge.count">{{ badge.count }}</span>
    </span>
    <Cloud
      v-else-if="badge.signal === 'remote'"
      class="text-text-subtle size-3"
      aria-hidden="true"
    />

    <span
      v-if="gitText"
      class="text-git flex items-center gap-0.5"
      :title="`Git: ${gitSummary}`"
      aria-hidden="true"
    >
      <GitBranch class="size-3" />
      <span>{{ gitText }}</span>
    </span>

    <span v-if="announce" class="sr-only">
      {{ isChecking ? 'Checking' : badge.label }}{{ gitText ? `. Git: ${gitSummary}` : '' }}
    </span>
  </span>
</template>

<script setup lang="ts">
  import { computed } from 'vue';
  import { Boxes, Cloud, GitBranch } from '@lucide/vue';
  import { useProjectStatusStore } from '@/stores/projectStatus.store';
  import type { ProjectEntry } from '@/types';
  import { describeGitStatus, gitNeedsAttention } from '@/utils/gitStatus';
  import { healthBadge } from '@/utils/projectHealth';

  const { project, announce = true } = defineProps<{
    project: ProjectEntry;
    /** Read the state out for screen readers; off where the same text is already visible. */
    announce?: boolean;
  }>();

  const statusStore = useProjectStatusStore();

  const badge = computed(() => healthBadge(project, statusStore.summaryFor(project.id)));
  const isChecking = computed(() => statusStore.isChecking(project.id));
  const showsSecrets = computed(() => ['sync', 'conflict', 'error'].includes(badge.value.signal));

  const git = computed(() => statusStore.gitStatusFor(project.id));
  const gitSummary = computed(() => (git.value ? describeGitStatus(git.value) : ''));

  /** Uncommitted file count, else commits to pull; empty when git needs nothing. */
  const gitText = computed(() => {
    if (!gitNeedsAttention(git.value)) return '';
    if (git.value?.modifiedCount) return String(git.value.modifiedCount);
    return `↓${git.value?.behind ?? 0}`;
  });
</script>
