<template>
  <aside class="border-border bg-bg-base flex w-60 shrink-0 flex-col border-e text-xs select-none">
    <RouterLink
      :to="{ name: 'projects' }"
      class="focus-visible:ring-primary-fg flex h-13 shrink-0 items-center gap-2.5 px-4 focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
      aria-label="Hangar, all projects"
    >
      <span
        class="from-primary to-accent flex size-6 items-center justify-center rounded bg-linear-to-br text-white"
      >
        <!-- Hangar mark; same glyph as public/icon-small.svg -->
        <svg viewBox="0 0 512 512" class="size-6" fill="currentColor" aria-hidden="true">
          <path
            fill-rule="evenodd"
            d="M56 448V224A200 152 0 0 1 456 224V448ZM144 448V208h80v80h64v-80h80v240h-80v-88h-64v88Z"
          />
        </svg>
      </span>
      <span class="text-text-strong text-sm font-bold tracking-tight">Hangar</span>
    </RouterLink>

    <nav class="flex flex-1 flex-col overflow-y-auto px-2 pb-2" aria-label="Main">
      <RouterLink
        :to="{ name: 'projects' }"
        class="nav-item"
        :class="isAllProjectsActive ? 'nav-item-active' : 'nav-item-idle'"
      >
        <LayoutGrid
          class="size-4"
          :class="isAllProjectsActive ? 'text-primary-fg' : 'text-text-subtle'"
        />
        <span class="flex-1">All Projects</span>
        <span
          v-if="statusStore.needsSyncCount"
          class="badge border-warning/40 bg-warning/10 text-warning"
          :title="`${statusStore.needsSyncCount} linked projects have files to sync`"
        >
          {{ statusStore.needsSyncCount }}
        </span>
        <span v-else class="text-text-subtle font-mono text-[10px]">
          {{ configStore.projects.length }}
        </span>
      </RouterLink>

      <section v-for="group in groups" :key="group.key" class="mt-4">
        <button
          type="button"
          class="section-label hover:text-text-main focus-visible:ring-primary-fg flex w-full cursor-pointer items-center gap-1 rounded px-1 py-1 text-[11px] focus-visible:ring-2 focus-visible:outline-none"
          :aria-expanded="!uiStore.isGroupCollapsed(group.key)"
          @click="uiStore.toggleGroup(group.key)"
        >
          <ChevronDown
            class="size-3 transition"
            :class="{ '-rotate-90': uiStore.isGroupCollapsed(group.key) }"
            aria-hidden="true"
          />
          <component :is="group.icon" v-if="group.icon" class="size-3" aria-hidden="true" />
          <span class="flex-1 text-start">{{ group.label }}</span>
          <span class="font-mono text-[10px] normal-case">{{ group.total }}</span>
        </button>

        <!-- Long lists get a filter so the sidebar stays usable past a dozen or so clones -->
        <div
          v-if="group.isFilterable && !uiStore.isGroupCollapsed(group.key)"
          class="relative mt-1 px-1"
        >
          <Search
            class="text-text-subtle pointer-events-none absolute start-3 top-2 size-3"
            aria-hidden="true"
          />
          <input
            v-model="linkedFilter"
            type="search"
            :aria-label="`Filter ${group.label.toLowerCase()} projects`"
            placeholder="Filter..."
            class="input bg-surface py-1 ps-7 text-[11px]"
          />
        </div>

        <ul v-show="!uiStore.isGroupCollapsed(group.key)" class="mt-1 space-y-0.5">
          <li v-if="!group.projects.length" class="text-text-subtle px-3 py-1.5 text-[11px]">
            No matches
          </li>
          <li v-for="item in group.projects" :key="item.id">
            <RouterLink
              :to="{ name: 'project-overview', params: { projectId: item.id } }"
              class="nav-item py-1.5"
              :class="item.id === project?.id ? 'nav-item-active' : 'nav-item-idle'"
              :aria-current="item.id === project?.id ? 'true' : undefined"
              :title="badgeFor(item).title"
            >
              <span
                class="size-2 shrink-0 rounded-full"
                :class="[
                  badgeFor(item).dotClass,
                  { 'motion-safe:animate-pulse': statusStore.isChecking(item.id) },
                ]"
                aria-hidden="true"
              />
              <span class="min-w-0 flex-1 truncate">{{ item.name }}</span>
              <span class="sr-only">{{ badgeFor(item).label }}</span>
              <span
                v-if="(statusStore.summaryFor(item.id)?.outOfSync ?? 0) > 0"
                class="text-text-subtle font-mono text-[10px]"
                aria-hidden="true"
              >
                {{ statusStore.summaryFor(item.id)?.outOfSync }}
              </span>
            </RouterLink>

            <!-- The open project's tabs nest under it, so where you are is visible in one place -->
            <ul
              v-if="item.id === project?.id"
              class="border-border ms-4 mt-0.5 mb-1 space-y-0.5 border-s ps-2"
              :aria-label="`${item.name} sections`"
            >
              <li v-for="tab in TABS" :key="tab.routeName">
                <RouterLink
                  :to="{ name: tab.routeName, params: { projectId: item.id } }"
                  class="nav-item py-1.5"
                  :class="route.name === tab.routeName ? 'nav-item-active' : 'nav-item-idle'"
                >
                  <component
                    :is="tab.icon"
                    class="size-3.5"
                    :class="route.name === tab.routeName ? 'text-primary-fg' : 'text-text-subtle'"
                  />
                  <span class="flex-1">{{ tab.label }}</span>
                  <AlertTriangle
                    v-if="tab.needsClone && !isLinkedProject(item)"
                    class="text-warning size-3"
                    aria-label="Needs a local clone"
                  />
                </RouterLink>
              </li>
              <li>
                <button
                  type="button"
                  class="nav-item nav-item-idle py-1.5"
                  :disabled="hubStore.isSyncing"
                  title="Two-way sync of this project's bookmarks with the team copy on the share (portal.json)"
                  @click="hubStore.syncHub(item.id)"
                >
                  <RefreshCw
                    class="text-text-subtle size-3.5"
                    :class="{ 'animate-spin': hubStore.isSyncing }"
                  />
                  <span>{{ hubStore.isSyncing ? 'Syncing bookmarks...' : 'Sync Bookmarks' }}</span>
                </button>
              </li>
            </ul>
          </li>
        </ul>
      </section>

      <!-- Team projects not cloned here live on the Projects page, which scales to the whole catalogue -->
      <RouterLink
        v-if="remoteCount"
        :to="{ name: 'projects', query: { show: 'remote' } }"
        class="nav-item mt-3"
        :class="isBrowsingTeam ? 'nav-item-active' : 'nav-item-idle text-text-muted'"
      >
        <Users class="size-4" />
        <span class="flex-1">Browse team projects</span>
        <span class="text-text-subtle font-mono text-[10px]">{{ remoteCount }}</span>
      </RouterLink>

      <button
        type="button"
        class="nav-item nav-item-idle text-text-muted"
        :class="remoteCount ? '' : 'mt-3'"
        @click="uiStore.isAddProjectOpen = true"
      >
        <Plus class="size-4" />
        <span>New Project</span>
      </button>
    </nav>

    <div class="border-border border-t p-2">
      <RouterLink
        :to="{ name: 'settings' }"
        class="nav-item"
        :class="route.name === 'settings' ? 'nav-item-active' : 'nav-item-idle'"
      >
        <Settings
          class="size-4"
          :class="route.name === 'settings' ? 'text-primary-fg' : 'text-text-subtle'"
        />
        <span class="flex-1">Settings</span>
        <span class="text-text-subtle font-mono text-[10px]">v{{ APP_VERSION }}</span>
      </RouterLink>
    </div>
  </aside>
</template>

<script setup lang="ts">
  import type { Component } from 'vue';
  import { computed, ref } from 'vue';
  import { useRoute } from 'vue-router';
  import {
    AlertTriangle,
    BookOpen,
    Boxes,
    ChevronDown,
    LayoutDashboard,
    LayoutGrid,
    Pin,
    Plus,
    RefreshCw,
    Search,
    Settings,
    Terminal,
    Users,
  } from '@lucide/vue';
  import { useCurrentProject } from '@/composables/useCurrentProject';
  import { useConfigStore } from '@/stores/config.store';
  import { useHubStore } from '@/stores/hub.store';
  import { useProjectStatusStore } from '@/stores/projectStatus.store';
  import { useUiStore } from '@/stores/ui.store';
  import type { ProjectEntry } from '@/types';
  import { healthBadge, isLinkedProject } from '@/utils/projectHealth';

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
  const statusStore = useProjectStatusStore();
  const uiStore = useUiStore();
  const { project } = useCurrentProject();

  /** Above this many clones, "On this computer" gets a filter box. */
  const FILTER_THRESHOLD = 15;

  const byName = (a: ProjectEntry, b: ProjectEntry) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

  const linkedFilter = ref('');

  interface SidebarGroup {
    key: string;
    label: string;
    icon?: Component;
    /** Size before filtering, shown beside the label. */
    total: number;
    projects: ProjectEntry[];
    isFilterable?: boolean;
  }

  /** Pinned projects, in the order they were pinned (ids of deleted projects drop out). */
  const pinnedProjects = computed(() =>
    uiStore.pinnedProjectIds
      .map((id) => configStore.findProject(id))
      .filter((p): p is ProjectEntry => !!p),
  );

  /**
   * The sidebar is the developer's working set, not the team catalogue: pinned projects, then the
   * ones cloned on this machine. A team-only project shows only while it is open.
   */
  const groups = computed<SidebarGroup[]>(() => {
    const pinnedIds = new Set(pinnedProjects.value.map((p) => p.id));
    const linked = configStore.projects
      .filter((p) => isLinkedProject(p) && !pinnedIds.has(p.id))
      .sort(byName);
    const isFilterable = linked.length > FILTER_THRESHOLD;
    const query = isFilterable ? linkedFilter.value.trim().toLowerCase() : '';

    const result: SidebarGroup[] = [];
    const open = project.value;
    if (open && !pinnedIds.has(open.id) && !isLinkedProject(open)) {
      result.push({ key: 'sidebar:open', label: 'Open project', total: 1, projects: [open] });
    }
    if (pinnedProjects.value.length) {
      result.push({
        key: 'sidebar:pinned',
        label: 'Pinned',
        icon: Pin,
        total: pinnedProjects.value.length,
        projects: pinnedProjects.value,
      });
    }
    if (linked.length) {
      result.push({
        key: 'sidebar:linked',
        label: 'On this computer',
        total: linked.length,
        isFilterable,
        projects: query ? linked.filter((p) => p.name.toLowerCase().includes(query)) : linked,
      });
    }
    return result;
  });

  const remoteCount = computed(
    () => configStore.projects.filter((p) => !isLinkedProject(p)).length,
  );
  const isBrowsingTeam = computed(() => route.name === 'projects' && route.query.show === 'remote');
  const isAllProjectsActive = computed(() => route.name === 'projects' && !isBrowsingTeam.value);

  const badgeFor = (item: ProjectEntry) => healthBadge(item, statusStore.summaryFor(item.id));
</script>
