<template>
  <main class="flex flex-1 flex-col overflow-hidden">
    <header class="page-header">
      <div>
        <div class="flex items-center gap-2">
          <LayoutDashboard class="text-primary-fg size-5" />
          <h2>Project Overview</h2>
        </div>
        <p class="page-subtitle">
          {{ project.localPath }} &bull; \{{ project.remoteFolder || project.id }}
        </p>
      </div>
      <button
        class="btn-secondary"
        title="Refresh Git status and reload bookmarks"
        :disabled="isLoadingGit"
        @click="refreshAll"
      >
        <RefreshCw class="text-primary-fg size-3.5" :class="{ 'animate-spin': isLoadingGit }" />
        <span>Refresh</span>
      </button>
    </header>

    <div class="flex-1 space-y-6 overflow-y-auto p-6">
      <section class="space-y-3" aria-labelledby="launchpad-heading">
        <h3 id="launchpad-heading" class="section-label">Launchpad</h3>
        <div class="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
          <button
            v-for="action in launchActions"
            :key="action.label"
            class="group focus-visible:ring-primary-fg flex cursor-pointer items-center gap-3 rounded-xl border p-3.5 text-start transition focus-visible:ring-2 focus-visible:outline-none"
            :class="
              action.isFeatured
                ? 'border-primary/50 from-primary/20 to-accent/20 hover:border-accent bg-linear-to-r hover:brightness-110'
                : 'border-border bg-surface hover:border-primary'
            "
            @click="launch(action.run)"
          >
            <span
              class="flex size-10 shrink-0 items-center justify-center rounded-lg"
              :class="
                action.isFeatured
                  ? 'from-primary to-accent bg-linear-to-tr text-white shadow-sm'
                  : 'border-border bg-bg-base border'
              "
            >
              <component :is="action.icon" class="size-5" :class="action.iconClass" />
            </span>
            <span class="min-w-0">
              <span class="text-text-strong block text-sm font-semibold">{{ action.label }}</span>
              <span class="text-text-muted block truncate text-[11px]" :title="action.detail">
                {{ action.detail }}
              </span>
            </span>
          </button>
        </div>
      </section>

      <section class="card space-y-3 p-4" aria-labelledby="git-heading">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <GitBranch class="text-primary-fg size-4" />
            <h3 id="git-heading" class="text-xs tracking-wider uppercase">Git Repository Status</h3>
          </div>
          <span
            v-if="gitStatus.isClean"
            class="border-success/30 bg-success/10 text-success inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium"
          >
            <CheckCircle2 class="size-3.5" />
            <span>Working tree clean</span>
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

        <dl class="border-border/60 grid grid-cols-1 gap-3 border-t pt-2 text-xs sm:grid-cols-2">
          <div
            class="border-border/50 bg-bg-base flex items-center justify-between rounded-lg border px-3 py-2"
          >
            <dt class="text-text-muted">Current Branch</dt>
            <dd class="text-text-strong font-mono font-medium">{{ gitStatus.branch }}</dd>
          </div>
          <div
            class="border-border/50 bg-bg-base flex items-center justify-between rounded-lg border px-3 py-2"
          >
            <dt class="text-text-muted">Local Repository Path</dt>
            <dd class="max-w-[200px] truncate font-mono" :title="project.localPath">
              {{ project.localPath }}
            </dd>
          </div>
        </dl>
      </section>

      <ProjectBookmarks :key="`${refreshCount}-${hubStore.revision}`" :project="project" />
    </div>
  </main>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref, type Component } from 'vue';
  import {
    AlertCircle,
    CheckCircle2,
    Code,
    FolderOpen,
    GitBranch,
    LayoutDashboard,
    RefreshCw,
    Share2,
    Terminal,
  } from '@lucide/vue';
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
  // Bumped by Refresh so the bookmarks panel remounts and reloads
  const refreshCount = ref(0);

  const remoteSharePath = computed(
    () => `${configStore.networkRoot}\\${project.remoteFolder || project.id}`,
  );

  const launchActions = computed<LaunchAction[]>(() => [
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
  ]);

  /** Run a launchpad action, surfacing failures (e.g. a missing folder). */
  async function launch(run: LaunchAction['run']) {
    try {
      await run();
    } catch (err) {
      noticeStore.showError(err);
    }
  }

  /** Read the repo's branch and uncommitted file count. */
  async function loadGitStatus() {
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
