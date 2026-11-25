<template>
  <main class="flex flex-1 flex-col overflow-hidden">
    <header class="page-header">
      <div>
        <div class="flex items-center gap-2">
          <LayoutDashboard class="text-primary-fg size-5" />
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
        <button
          class="btn-secondary"
          title="Refresh Git status and reload bookmarks"
          :disabled="isLoadingGit"
          @click="refreshAll"
        >
          <RefreshCw class="text-primary-fg size-3.5" :class="{ 'animate-spin': isLoadingGit }" />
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

      <!-- Side-by-side: Bookmarks (3/5) & Git Status (2/5) -->
      <div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-5">
        <!-- Bookmarks: 3/5 width -->
        <div class="lg:col-span-3">
          <ProjectBookmarks :key="`${refreshCount}-${hubStore.revision}`" :project="project" />
        </div>

        <!-- Git Repository Status: 2/5 width -->
        <div class="lg:col-span-2">
          <section class="card space-y-3 p-4" aria-labelledby="git-heading">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2">
                <GitBranch class="text-primary-fg size-4" />
                <h3 id="git-heading" class="text-xs tracking-wider uppercase">Git Status</h3>
              </div>
              <span
                v-if="!project.localPath"
                class="border-border bg-surface text-text-subtle inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium"
              >
                <span>Remote Only</span>
              </span>
              <span
                v-else-if="gitStatus.isClean"
                class="border-success/30 bg-success/10 text-success inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium"
              >
                <CheckCircle2 class="size-3.5" />
                <span>Clean</span>
              </span>
              <span
                v-else
                class="border-accent/30 bg-accent/10 text-accent-fg inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium"
              >
                <AlertCircle class="size-3.5" />
                <span>
                  {{ gitStatus.modifiedCount }} uncommitted
                  {{ gitStatus.modifiedCount === 1 ? 'file' : 'files' }}
                </span>
              </span>
            </div>

            <div class="border-border/60 space-y-2.5 border-t pt-2 text-xs">
              <!-- Origin Remote Row with 1-click Copy Button -->
              <div
                v-if="effectiveGitRemote"
                class="border-border/50 bg-bg-base flex flex-col gap-2 rounded-lg border p-3"
              >
                <div class="text-text-muted flex items-center justify-between gap-2">
                  <div class="flex items-center gap-1.5">
                    <GitBranch class="text-accent-fg size-3.5" />
                    <span class="text-xs font-medium">Origin Remote</span>
                  </div>
                  <button
                    type="button"
                    class="hover:bg-surface text-text-subtle hover:text-text-strong border-border flex shrink-0 cursor-pointer items-center gap-1 rounded border px-2 py-0.5 text-[11px] transition"
                    :title="isCopiedGit ? 'Copied Git Origin URL!' : 'Copy Git URL'"
                    @click="handleCopyGit"
                  >
                    <Check v-if="isCopiedGit" class="text-success size-3" />
                    <Copy v-else class="size-3" />
                    <span>{{ isCopiedGit ? 'Copied' : 'Copy' }}</span>
                  </button>
                </div>
                <div
                  class="text-text-strong min-w-0 font-mono text-[11px] break-all select-all"
                  :title="effectiveGitRemote"
                >
                  {{ effectiveGitRemote }}
                </div>
              </div>

              <!-- Branch & Local Path -->
              <dl class="space-y-2">
                <div
                  class="border-border/50 bg-bg-base flex items-center justify-between rounded-lg border px-3 py-2"
                >
                  <dt class="text-text-muted">Current Branch</dt>
                  <dd class="text-text-strong max-w-[180px] truncate font-mono font-medium">
                    {{ gitStatus.branch }}
                  </dd>
                </div>
                <div
                  class="border-border/50 bg-bg-base flex items-center justify-between rounded-lg border px-3 py-2"
                >
                  <dt class="text-text-muted">Local Path</dt>
                  <dd
                    class="text-text-main max-w-[180px] truncate font-mono text-[11px]"
                    :title="project.localPath"
                  >
                    {{ project.localPath || 'Not set' }}
                  </dd>
                </div>
              </dl>
            </div>
          </section>
        </div>
      </div>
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
  import { computed, onMounted, ref, type Component } from 'vue';
  import {
    AlertCircle,
    Check,
    CheckCircle2,
    Code,
    Copy,
    FolderDown,
    FolderOpen,
    GitBranch,
    LayoutDashboard,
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
  import { portalService } from '@/services/portal.service';
  import { useConfigStore } from '@/stores/config.store';
  import { useHubStore } from '@/stores/hub.store';
  import { useNoticeStore } from '@/stores/notice.store';
  import { useUiStore } from '@/stores/ui.store';
  import type { GitStatus, ProjectEntry } from '@/types';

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
  const uiStore = useUiStore();

  const gitStatus = ref<GitStatus>({ branch: 'loading...', isClean: true, modifiedCount: 0 });
  const isLoadingGit = ref(false);
  const isCopiedGit = ref(false);
  const isEditModalOpen = ref(false);
  const isCloneModalOpen = ref(false);
  const isDeleteModalOpen = ref(false);

  // Bumped by Refresh so the bookmarks panel remounts and reloads
  const refreshCount = ref(0);

  const effectiveGitRemote = computed(() => gitStatus.value.remoteUrl || project.gitRemote || '');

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
              run: () => Promise.resolve((uiStore.isSettingsOpen = true)),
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
            run: () => Promise.resolve((uiStore.isSettingsOpen = true)),
          },
    ];
  });

  /** Copy Git origin URL to clipboard. */
  async function handleCopyGit() {
    if (!effectiveGitRemote.value) return;
    try {
      await navigator.clipboard.writeText(effectiveGitRemote.value);
      isCopiedGit.value = true;
      setTimeout(() => {
        isCopiedGit.value = false;
      }, 1800);
    } catch {
      // Ignore clipboard issues
    }
  }

  /** Run a launchpad action, surfacing failures (e.g. a missing folder). */
  async function launch(run: LaunchAction['run']) {
    try {
      await run();
    } catch (err) {
      noticeStore.showError(err);
    }
  }

  /** Read the repo's branch, remote url, and uncommitted file count. */
  async function loadGitStatus() {
    if (!project.localPath) {
      gitStatus.value = {
        branch: 'No local clone',
        isClean: true,
        modifiedCount: 0,
        remoteUrl: project.gitRemote || null,
      };
      return;
    }
    isLoadingGit.value = true;
    try {
      gitStatus.value = await portalService.getGitStatus(project.localPath);
    } catch (err) {
      noticeStore.showError(err, 'Could not read Git status');
    } finally {
      isLoadingGit.value = false;
    }
  }

  /** Reload Git status and bookmarks. */
  function refreshAll() {
    refreshCount.value++;
    void loadGitStatus();
  }

  onMounted(() => {
    void loadGitStatus();
  });
</script>
