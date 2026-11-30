<template>
  <aside class="border-border bg-bg-base flex w-56 shrink-0 flex-col border-e text-xs select-none">
    <div v-if="project" class="border-border flex items-center justify-between border-b p-3">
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
            v-for="tab in TABS"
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
            <span class="flex-1">{{ tab.label }}</span>
            <AlertTriangle
              v-if="tab.needsClone && !isLinked"
              class="text-warning size-3"
              aria-label="Needs a local clone"
            />
          </RouterLink>
        </template>
        <RouterLink
          v-else
          :to="{ name: 'projects' }"
          class="nav-item"
          :class="route.name === 'projects' ? 'nav-item-active' : 'nav-item-idle'"
        >
          <FolderGit2
            class="size-4"
            :class="route.name === 'projects' ? 'text-primary-fg' : 'text-text-subtle'"
          />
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
        <RouterLink
          :to="{ name: 'settings' }"
          class="nav-item"
          :class="route.name === 'settings' ? 'nav-item-active' : 'nav-item-idle'"
        >
          <Settings
            class="size-4"
            :class="route.name === 'settings' ? 'text-primary-fg' : 'text-text-subtle'"
          />
          <span>Settings</span>
        </RouterLink>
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
    AlertTriangle,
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

  // Every tab is always shown; ones that need a clone explain how to get one
  const TABS = [
    { routeName: 'project-overview', label: 'Overview', icon: LayoutDashboard, needsClone: false },
    { routeName: 'project-secrets', label: 'Secrets', icon: Boxes, needsClone: true },
    { routeName: 'project-scripts', label: 'Scripts', icon: Terminal, needsClone: true },
    { routeName: 'project-docs', label: 'Docs', icon: BookOpen, needsClone: true },
  ];
  const APP_VERSION = import.meta.env.APP_VERSION;

  const route = useRoute();
  const configStore = useConfigStore();
  const hubStore = useHubStore();
  const { project } = useCurrentProject();

  const isLinked = computed(() => !!project.value?.localPath && !project.value.isRemoteOnly);
</script>
