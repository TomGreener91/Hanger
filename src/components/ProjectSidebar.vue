<template>
  <aside class="border-border bg-bg-base flex w-56 shrink-0 flex-col border-e text-xs select-none">
    <div v-if="project" class="border-border border-b p-3 flex items-center justify-between">
      <RouterLink
        :to="{ name: 'projects' }"
        class="text-text-main hover:text-text-strong flex items-center gap-1.5 text-[11px] font-medium transition"
      >
        <ChevronLeft class="text-primary-fg size-3.5" />
        <span>All Projects</span>
      </RouterLink>
      <span
        v-if="!project.localPath || project.isRemoteOnly"
        class="badge border-accent/40 bg-accent/10 text-accent-fg text-[10px]"
      >
        Remote
      </span>
    </div>

    <nav
      class="flex flex-1 flex-col justify-between overflow-y-auto p-2"
      :aria-label="project ? 'Project' : 'Main'"
    >
      <div class="space-y-1">
        <template v-if="project">
          <RouterLink
            v-for="tab in visibleTabs"
            :key="tab.routeName"
            :to="{ name: tab.routeName, params: { projectId: project.id } }"
            class="nav-item"
            :class="route.name === tab.routeName ? 'nav-item-active' : 'nav-item-idle'"
          >
            <component
              :is="tab.icon"
              class="size-4"
              :class="route.name === tab.routeName ? 'text-primary-fg' : 'text-text-subtle'"
            />
            <span>{{ tab.label }}</span>
          </RouterLink>
        </template>
        <RouterLink v-else :to="{ name: 'projects' }" class="nav-item nav-item-active">
          <FolderGit2 class="text-primary-fg size-4" />
          <span>Projects</span>
        </RouterLink>
      </div>

      <div class="border-border/80 mt-4 space-y-1.5 border-t pt-2">
        <button
          v-if="project"
          class="btn-primary w-full py-2"
          :disabled="hubStore.isSyncing"
          title="Bi-directionally sync project hub bookmarks (portal.json)"
          @click="hubStore.syncHub(project.id)"
        >
          <RefreshCw class="size-3.5" :class="{ 'animate-spin': hubStore.isSyncing }" />
          <span>{{ hubStore.isSyncing ? 'Syncing...' : 'Sync Hub' }}</span>
        </button>
        <button class="nav-item nav-item-idle" @click="uiStore.isSettingsOpen = true">
          <Settings class="text-text-subtle size-4" />
          <span>Settings</span>
        </button>
      </div>
    </nav>

    <footer
      class="border-border text-text-subtle flex items-center justify-between border-t p-3 text-[11px]"
    >
      <span class="truncate">
        {{ configStore.projects.length }}
        {{ configStore.projects.length === 1 ? 'Project' : 'Projects' }}
      </span>
      <span class="font-mono text-[10px]">v{{ APP_VERSION }}</span>
    </footer>
  </aside>
</template>

<script setup lang="ts">
  import { computed } from 'vue';
  import { useRoute } from 'vue-router';
  import {
    BookOpen,
    Boxes,
    ChevronLeft,
    FolderGit2,
    LayoutDashboard,
    RefreshCw,
    Settings,
    Terminal,
  } from '@lucide/vue';
  import { useCurrentProject } from '@/composables/useCurrentProject';
  import { useConfigStore } from '@/stores/config.store';
  import { useHubStore } from '@/stores/hub.store';
  import { useUiStore } from '@/stores/ui.store';

  const TABS = [
    { routeName: 'project-overview', label: 'Overview', icon: LayoutDashboard },
    { routeName: 'project-secrets', label: 'Secrets', icon: Boxes },
    { routeName: 'project-scripts', label: 'Scripts', icon: Terminal },
    { routeName: 'project-docs', label: 'Docs', icon: BookOpen },
  ];
  const APP_VERSION = import.meta.env.APP_VERSION;

  const route = useRoute();
  const configStore = useConfigStore();
  const hubStore = useHubStore();
  const uiStore = useUiStore();
  const { project } = useCurrentProject();

  /** Only show local repository tabs (Secrets, Scripts, Docs) when project is cloned locally. */
  const visibleTabs = computed(() => {
    if (!project.value?.localPath || project.value.isRemoteOnly) {
      return TABS.filter((tab) => tab.routeName === 'project-overview');
    }
    return TABS;
  });
</script>
