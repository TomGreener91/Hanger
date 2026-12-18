<template>
  <main class="flex flex-1 flex-col overflow-hidden">
    <header class="page-header">
      <div>
        <div class="flex items-center gap-2">
          <h2>{{ project.name }}</h2>
        </div>
        <p class="page-subtitle">
          {{ project.localPath || 'No local directory linked' }}
        </p>
      </div>
      <div class="flex items-center gap-2">
        <button
          class="btn-secondary"
          title="Edit project name, git origin, and local directory"
          @click="isEditModalOpen = true"
        >
          <Pencil class="text-accent-fg size-3.5" />
          <span>Edit Details</span>
        </button>
        <button
          class="btn-secondary hover:border-danger hover:text-danger"
          title="Delete project from server and unregister"
          @click="isDeleteModalOpen = true"
        >
          <Trash2 class="size-3.5" />
          <span>Delete</span>
        </button>
        <button class="btn-secondary" title="Reload bookmarks and floorplan" @click="refreshAll">
          <RefreshCw class="text-primary-fg size-3.5" />
          <span>Refresh</span>
        </button>
      </div>
    </header>

    <div class="flex-1 space-y-6 overflow-y-auto p-6">
      <section class="space-y-2.5" aria-labelledby="launchpad-heading">
        <h3 id="launchpad-heading" class="section-label">Launchpad</h3>
        <div class="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <button
            v-for="action in launchActions"
            :key="action.label"
            class="group focus-visible:ring-primary-fg flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-start transition focus-visible:ring-2 focus-visible:outline-none"
            :class="
              action.isFeatured
                ? 'border-primary/50 bg-primary/10 hover:bg-primary/20 hover:border-primary text-text-strong shadow-xs'
                : 'border-border/80 bg-surface/80 hover:bg-surface hover:border-primary/50 text-text-main'
            "
            :title="action.detail"
            @click="launch(action.run)"
          >
            <span
              class="flex size-7 shrink-0 items-center justify-center rounded-md border transition motion-safe:group-hover:scale-105"
              :class="
                action.isFeatured
                  ? 'border-primary/40 bg-primary/20 text-primary-fg'
                  : 'border-border/60 bg-bg-base text-text-muted'
              "
            >
              <component :is="action.icon" class="size-3.5" :class="action.iconClass" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="text-text-strong block truncate text-xs leading-tight font-semibold">
                {{ action.label }}
              </span>
              <span
                class="text-text-subtle mt-0.5 block truncate font-mono text-[10px] leading-tight"
                :title="action.detail"
              >
                {{ action.detail }}
              </span>
            </span>
          </button>
        </div>
      </section>

      <ProjectFloorplan :key="refreshCount" :project="project" />

      <ProjectBookmarks :key="`${refreshCount}-${hubStore.revision}`" :project="project" />
    </div>

    <!-- Modals -->
    <EditProjectModal
      v-if="isEditModalOpen"
      :project="project"
      @close="isEditModalOpen = false"
      @updated="refreshAll"
    />

    <CloneProjectModal
      v-if="isCloneModalOpen"
      :project="project"
      :git-remote-url="effectiveGitRemote"
      @close="isCloneModalOpen = false"
      @cloned="refreshAll"
    />

    <DeleteProjectModal
      v-if="isDeleteModalOpen"
      :project="project"
      @close="isDeleteModalOpen = false"
    />
  </main>
</template>

<script setup lang="ts">
  import { computed, ref, type Component } from 'vue';
  import { useRouter } from 'vue-router';
  import {
    Code,
    FolderDown,
    FolderOpen,
    Link2,
    Pencil,
    RefreshCw,
    Share2,
    Terminal,
    Trash2,
  } from '@lucide/vue';
  import CloneProjectModal from '@/components/CloneProjectModal.vue';
  import DeleteProjectModal from '@/components/DeleteProjectModal.vue';
  import EditProjectModal from '@/components/EditProjectModal.vue';
  import ProjectBookmarks from '@/components/ProjectBookmarks.vue';
  import ProjectFloorplan from '@/components/ProjectFloorplan.vue';
  import { portalService } from '@/services/portal.service';
  import { useConfigStore } from '@/stores/config.store';
  import { useHubStore } from '@/stores/hub.store';
  import { useNoticeStore } from '@/stores/notice.store';
  import type { ProjectEntry } from '@/types';

  interface LaunchAction {
    label: string;
    detail: string;
    icon: Component;
    iconClass?: string;
    isFeatured?: boolean;
    run: () => Promise<unknown>;
  }

  const { project } = defineProps<{ project: ProjectEntry }>();

  const configStore = useConfigStore();
  const hubStore = useHubStore();
  const noticeStore = useNoticeStore();
  const router = useRouter();

  const isEditModalOpen = ref(false);
  const isCloneModalOpen = ref(false);
  const isDeleteModalOpen = ref(false);

  // Bumped by Refresh so the bookmarks panel remounts and reloads
  const refreshCount = ref(0);

  // Only used to offer a clone when there is no local copy, so the registered origin is enough
  const effectiveGitRemote = computed(() => project.gitRemote || '');

  const remoteSharePath = computed(
    () => `${configStore.networkRoot}\\${project.remoteFolder || project.id}`,
  );

  const isLinked = computed(() => !!project.localPath && !project.isRemoteOnly);

  const launchActions = computed<LaunchAction[]>(() => {
    if (isLinked.value) {
      return [
        {
          label: 'Open WebStorm',
          detail: 'Launch in JetBrains IDE',
          icon: Code,
          isFeatured: true,
          run: () => portalService.openWebStorm(project.localPath),
        },
        {
          label: 'Open Terminal',
          detail: 'PowerShell in project root',
          icon: Terminal,
          iconClass: 'text-primary-fg',
          run: () => portalService.openTerminal(project.localPath),
        },
        {
          label: 'Local Explorer',
          detail: project.localPath,
          icon: FolderOpen,
          run: () => portalService.openPath(project.localPath),
        },
        configStore.networkRoot
          ? {
              label: 'Remote Share',
              detail: remoteSharePath.value,
              icon: Share2,
              iconClass: 'text-accent-fg',
              run: () => portalService.openPath(remoteSharePath.value),
            }
          : {
              label: 'Remote Share',
              detail: 'Not set on this machine — click to choose',
              icon: Share2,
              iconClass: 'text-accent-fg',
              run: () => router.push({ name: 'settings' }),
            },
      ];
    }

    return [
      ...(effectiveGitRemote.value
        ? [
            {
              label: 'Pull / Clone',
              detail: 'Clone repo from Git origin',
              icon: FolderDown,
              isFeatured: true,
              run: () => Promise.resolve((isCloneModalOpen.value = true)),
            },
          ]
        : []),
      {
        label: 'Link Local Folder',
        detail: 'Attach an existing local clone',
        icon: Link2,
        iconClass: 'text-primary-fg',
        // With no git URL to clone from, linking is the way in
        isFeatured: !effectiveGitRemote.value,
        run: () => Promise.resolve((isEditModalOpen.value = true)),
      },
      configStore.networkRoot
        ? {
            label: 'Remote Share',
            detail: remoteSharePath.value,
            icon: Share2,
            iconClass: 'text-accent-fg',
            run: () => portalService.openPath(remoteSharePath.value),
          }
        : {
            label: 'Remote Share',
            detail: 'Not set on this machine — click to choose',
            icon: Share2,
            iconClass: 'text-accent-fg',
            run: () => router.push({ name: 'settings' }),
          },
    ];
  });

  /** Run a launchpad action, surfacing failures (e.g. a missing folder). */
  async function launch(run: LaunchAction['run']) {
    try {
      await run();
    } catch (err) {
      noticeStore.showError(err);
    }
  }

  /** Reload bookmarks. */
  function refreshAll() {
    refreshCount.value++;
  }
</script>
