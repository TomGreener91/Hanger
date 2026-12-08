<template>
  <article
    class="group hover:border-border-strong relative flex border transition"
    :class="[
      layout === 'grid'
        ? 'bg-surface flex-col rounded-xl p-4'
        : 'bg-surface/60 items-center gap-4 rounded-lg px-4 py-2.5',
      isSelected ? 'border-primary-fg bg-primary/10' : 'border-border',
    ]"
  >
    <!-- Row: selection or status, name, quick actions -->
    <div
      class="flex min-w-0 items-center gap-2.5"
      :class="layout === 'grid' ? '' : 'w-44 shrink-0'"
    >
      <input
        v-if="isSelecting"
        type="checkbox"
        class="border-border-strong bg-bg-base text-primary focus-visible:ring-primary-fg relative z-10 size-3.5 shrink-0 cursor-pointer rounded"
        :checked="isSelected"
        :aria-label="`Select ${project.name}`"
        @change="emit('toggle-select', project.id)"
      />
      <span
        v-else
        class="size-2 shrink-0 rounded-full"
        :class="[badge.dotClass, { 'motion-safe:animate-pulse': isChecking }]"
        aria-hidden="true"
      />
      <!-- Stretched control: the whole card opens the project, or toggles it while selecting -->
      <button
        v-if="isSelecting"
        type="button"
        class="text-text-strong focus-visible:after:ring-primary-fg min-w-0 cursor-pointer truncate text-start text-sm font-semibold tracking-tight after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:ring-2"
        :aria-pressed="isSelected"
        @click="emit('toggle-select', project.id)"
      >
        {{ project.name }}
      </button>
      <RouterLink
        v-else
        :to="{ name: 'project-overview', params: { projectId: project.id } }"
        class="text-text-strong focus-visible:after:ring-primary-fg min-w-0 truncate text-sm font-semibold tracking-tight after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:ring-2"
      >
        {{ project.name }}
      </RouterLink>
    </div>

    <p
      class="text-text-muted min-w-0 truncate font-mono text-[11px]"
      :class="layout === 'grid' ? 'mt-1.5' : 'flex-1'"
      :title="project.localPath || undefined"
    >
      {{ isLinked ? project.localPath : 'Team project on the share' }}
    </p>

    <div
      v-if="project.tags?.length"
      class="flex items-center gap-1.5 overflow-hidden"
      :class="layout === 'grid' ? 'mt-2.5' : 'w-36 shrink-0'"
    >
      <!-- Above the stretched link, so a tag click filters instead of opening the project -->
      <button
        v-for="tag in project.tags.slice(0, VISIBLE_TAGS)"
        :key="tag"
        type="button"
        class="focus-visible:ring-primary-fg relative z-10 shrink-0 cursor-pointer rounded border px-1.5 py-px text-[10px] font-medium transition focus-visible:ring-2 focus-visible:outline-none"
        :class="isTagSelected(tag) ? TAG_SELECTED_CLASS : TAG_IDLE_CLASS"
        :title="isTagSelected(tag) ? `Stop filtering by ${tag}` : `Show only ${tag} projects`"
        @click.stop="emit('toggle-tag', tag)"
      >
        {{ tag }}
      </button>
      <span
        v-if="project.tags.length > VISIBLE_TAGS"
        class="text-text-subtle shrink-0 text-[10px]"
        :title="project.tags.slice(VISIBLE_TAGS).join(', ')"
      >
        +{{ project.tags.length - VISIBLE_TAGS }}
      </span>
    </div>
    <div v-else-if="layout === 'list'" class="w-36 shrink-0" aria-hidden="true" />

    <!-- Footer: sync state on the left, launchers on the right -->
    <div
      class="flex items-center justify-between gap-2 text-xs"
      :class="layout === 'grid' ? 'border-border mt-auto border-t pt-2.5' : 'w-64 shrink-0'"
    >
      <span class="text-text-main flex min-w-0 items-center gap-1.5 truncate" :title="badge.title">
        <span v-if="isSelecting" class="size-1.5 shrink-0 rounded-full" :class="badge.dotClass" />
        {{ badge.label }}
      </span>

      <span
        class="relative z-10 flex shrink-0 items-center gap-0.5 transition"
        :class="isSelecting ? 'hidden' : ''"
      >
        <template v-if="isLinked">
          <button
            v-for="launcher in LAUNCHERS"
            :key="launcher.label"
            type="button"
            class="icon-btn p-1"
            :aria-label="`${launcher.label}: ${project.name}`"
            :title="launcher.label"
            @click.stop="launch(launcher.run)"
          >
            <component :is="launcher.icon" class="size-3.5" />
          </button>
          <button
            type="button"
            class="icon-btn p-1"
            :aria-label="`Check sync status of ${project.name}`"
            title="Check sync status"
            :disabled="isChecking"
            @click.stop="statusStore.check(project.id)"
          >
            <RefreshCw class="size-3.5" :class="{ 'animate-spin': isChecking }" />
          </button>
        </template>
        <button
          type="button"
          class="icon-btn p-1"
          :class="{ 'text-primary-fg': isPinned }"
          :aria-pressed="isPinned"
          :aria-label="`${isPinned ? 'Unpin' : 'Pin'} ${project.name} in the sidebar`"
          :title="isPinned ? 'Unpin from the sidebar' : 'Pin to the sidebar'"
          @click.stop="uiStore.togglePinned(project.id)"
        >
          <PinOff v-if="isPinned" class="size-3.5" />
          <Pin v-else class="size-3.5" />
        </button>
        <button
          type="button"
          class="icon-btn hover:bg-danger/10 hover:text-danger p-1"
          :aria-label="`Manage or delete ${project.name}`"
          title="Unlink or delete project"
          @click.stop="emit('delete', project)"
        >
          <Trash2 class="size-3.5" />
        </button>
      </span>
    </div>
  </article>
</template>

<script setup lang="ts">
  import { computed } from 'vue';
  import { Code, FolderOpen, Pin, PinOff, RefreshCw, Terminal, Trash2 } from '@lucide/vue';
  import { portalService } from '@/services/portal.service';
  import { useNoticeStore } from '@/stores/notice.store';
  import { useProjectStatusStore } from '@/stores/projectStatus.store';
  import type { ProjectsLayout } from '@/stores/ui.store';
  import { useUiStore } from '@/stores/ui.store';
  import type { ProjectEntry } from '@/types';
  import { healthBadge, isLinkedProject } from '@/utils/projectHealth';

  const props = defineProps<{
    project: ProjectEntry;
    layout: ProjectsLayout;
    isSelecting: boolean;
    isSelected: boolean;
    isTagSelected: (tag: string) => boolean;
  }>();

  const emit = defineEmits<{
    'toggle-select': [projectId: string];
    'toggle-tag': [tag: string];
    delete: [project: ProjectEntry];
  }>();

  const VISIBLE_TAGS = 3;
  const TAG_IDLE_CLASS =
    'border-border bg-bg-base text-text-main hover:border-text-subtle hover:text-text-strong';
  const TAG_SELECTED_CLASS = 'border-primary bg-primary/20 text-text-strong';

  const statusStore = useProjectStatusStore();
  const noticeStore = useNoticeStore();
  const uiStore = useUiStore();

  const isLinked = computed(() => isLinkedProject(props.project));
  const isChecking = computed(() => statusStore.isChecking(props.project.id));
  const isPinned = computed(() => uiStore.isPinned(props.project.id));
  const badge = computed(() =>
    healthBadge(props.project, statusStore.summaryFor(props.project.id)),
  );

  const LAUNCHERS = [
    {
      label: 'Open in WebStorm',
      icon: Code,
      run: () => portalService.openWebStorm(props.project.localPath),
    },
    {
      label: 'Open terminal',
      icon: Terminal,
      run: () => portalService.openTerminal(props.project.localPath),
    },
    {
      label: 'Open folder',
      icon: FolderOpen,
      run: () => portalService.openPath(props.project.localPath),
    },
  ];

  async function launch(run: () => Promise<unknown>) {
    try {
      await run();
    } catch (err) {
      noticeStore.showError(err);
    }
  }
</script>
