<template>
  <main class="flex flex-1 flex-col overflow-y-auto px-8 pt-6 pb-8">
    <header class="border-border mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 border-b pb-4">
      <div class="flex items-center gap-2.5">
        <h1>Projects</h1>
        <span
          class="border-border bg-surface text-text-main rounded-full border px-2 py-px font-mono text-[11px]"
        >
          {{ configStore.projects.length }}
        </span>
      </div>

      <div class="ms-auto flex items-center gap-2">
        <span
          v-if="statusStore.needsSyncCount"
          class="text-warning me-1 flex items-center gap-1.5 text-xs font-medium whitespace-nowrap"
          role="status"
        >
          <CircleAlert class="size-3.5" aria-hidden="true" />
          {{ statusStore.needsSyncCount }} need sync
        </span>
        <button
          type="button"
          class="btn-secondary"
          :disabled="statusStore.isBulkRunning || !linkedIds.length"
          aria-label="Check all"
          title="Scan every linked project for changes on this machine or the share"
          @click="statusStore.checkAll()"
        >
          <RefreshCw class="size-3.5" :class="{ 'animate-spin': statusStore.isBulkRunning }" />
          <span class="hidden xl:inline">Check All</span>
        </button>
        <button
          v-if="needsSyncIds.length"
          type="button"
          class="btn-secondary text-success hover:text-success"
          :disabled="statusStore.isBulkRunning"
          title="Two-way sync of every linked project with files out of sync"
          @click="statusStore.syncProjects(needsSyncIds)"
        >
          <RotateCw class="size-3.5" />
          Sync All ({{ needsSyncIds.length }})
        </button>
        <button class="btn-primary" @click="uiStore.isAddProjectOpen = true">
          <FolderPlus class="size-3.5" />
          <span>New Project</span>
        </button>
      </div>
    </header>

    <div class="mb-3 flex flex-wrap items-center gap-2">
      <div class="relative w-full xl:w-auto xl:max-w-md xl:min-w-48 xl:flex-1">
        <Search class="text-text-subtle absolute start-3 top-2.5 size-3.5" aria-hidden="true" />
        <input
          v-model="searchQuery"
          type="search"
          aria-label="Search projects"
          placeholder="Search by project name, path or tag..."
          class="input bg-surface ps-9"
        />
      </div>

      <div class="toolbar-group gap-0.5" role="group" aria-label="Filter by link status">
        <button
          v-for="option in LINK_FILTERS"
          :key="option.value"
          type="button"
          class="toolbar-btn gap-2 px-3.5 py-1.5"
          :class="linkFilter === option.value ? 'toolbar-btn-active' : ''"
          :aria-pressed="linkFilter === option.value"
          @click="setLinkFilter(option.value)"
        >
          <component
            :is="option.icon"
            v-if="option.icon"
            class="text-text-subtle size-3.5"
            aria-hidden="true"
          />
          {{ option.label }}
          <span class="text-text-subtle font-mono text-[10px]">{{ counts[option.value] }}</span>
        </button>
      </div>

      <!-- View controls share one strip: layout, grouping, selection -->
      <div class="toolbar-group ms-auto gap-0.5" role="group" aria-label="View options">
        <button
          v-for="option in LAYOUTS"
          :key="option.value"
          type="button"
          class="toolbar-btn px-2"
          :class="uiStore.projectsLayout === option.value ? 'toolbar-btn-active' : ''"
          :aria-pressed="uiStore.projectsLayout === option.value"
          :aria-label="option.label"
          :title="option.label"
          @click="uiStore.projectsLayout = option.value"
        >
          <component :is="option.icon" class="size-3.5" />
        </button>

        <span class="bg-border mx-1 h-4 w-px" aria-hidden="true" />

        <MenuSelect
          v-model="uiStore.projectsGrouping"
          label="Group by"
          :icon="Rows3"
          :options="GROUPINGS"
        />

        <span class="bg-border mx-1 h-4 w-px" aria-hidden="true" />

        <button
          type="button"
          class="toolbar-btn"
          :class="isSelecting ? 'toolbar-btn-active' : ''"
          :aria-pressed="isSelecting"
          @click="toggleSelecting"
        >
          <SquareCheck class="size-3.5" />
          Select
        </button>
      </div>
    </div>

    <div
      v-if="configStore.allTags.length"
      class="mb-5 flex flex-wrap items-center gap-1.5"
      role="group"
      aria-label="Filter by tag"
    >
      <Tag class="text-text-subtle me-1 size-3.5" aria-hidden="true" />
      <button
        v-for="tag in configStore.allTags"
        :key="tag"
        type="button"
        class="focus-visible:ring-primary-fg cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition focus-visible:ring-2 focus-visible:outline-none"
        :class="isTagSelected(tag) ? TAG_SELECTED_CLASS : TAG_IDLE_CLASS"
        :aria-pressed="isTagSelected(tag)"
        @click="toggleTag(tag)"
      >
        {{ tag }}
      </button>
      <button
        v-if="activeTags.length"
        type="button"
        class="text-text-subtle hover:text-text-strong ms-1 cursor-pointer text-[11px] underline-offset-2 hover:underline"
        @click="selectedTags = []"
      >
        Clear
      </button>
    </div>

    <div
      v-if="isSelecting"
      class="border-primary/40 bg-primary/10 mb-5 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2"
      role="region"
      aria-label="Selection actions"
    >
      <span class="text-text-strong me-2 text-xs font-semibold" role="status">
        {{ selectedIds.length }} selected
      </span>
      <button type="button" class="btn-secondary py-1" @click="selectAllVisible">
        Select all shown
      </button>
      <button
        type="button"
        class="btn-secondary py-1"
        :disabled="!selectedLinkedIds.length || statusStore.isBulkRunning"
        @click="statusStore.checkAll(selectedLinkedIds)"
      >
        <RefreshCw class="size-3.5" />
        Check
      </button>
      <button
        type="button"
        class="btn-secondary py-1"
        :disabled="!selectedLinkedIds.length || statusStore.isBulkRunning"
        @click="statusStore.syncProjects(selectedLinkedIds)"
      >
        <RotateCw class="size-3.5" />
        Sync
      </button>
      <span
        v-if="selectedIds.length > selectedLinkedIds.length"
        class="text-text-muted text-[11px]"
      >
        Projects not cloned here are skipped
      </span>
      <button
        type="button"
        class="text-text-muted hover:text-text-strong ms-auto cursor-pointer text-xs"
        @click="toggleSelecting"
      >
        Done
      </button>
    </div>

    <p v-if="filteredProjects.length === 0" class="text-text-subtle py-20 text-center text-xs">
      {{
        configStore.projects.length === 0
          ? 'No projects yet. Click "New Project" to add one.'
          : 'No projects match this search or filter.'
      }}
    </p>

    <template v-else>
      <section v-for="group in groups" :key="group.key" class="mb-5">
        <button
          v-if="group.label"
          type="button"
          class="text-text-main hover:text-text-strong focus-visible:ring-primary-fg mb-2.5 flex cursor-pointer items-center gap-1.5 rounded text-xs font-semibold focus-visible:ring-2 focus-visible:outline-none"
          :aria-expanded="!uiStore.isGroupCollapsed(group.key)"
          @click="uiStore.toggleGroup(group.key)"
        >
          <ChevronDown
            class="size-3.5 transition"
            :class="{ '-rotate-90': uiStore.isGroupCollapsed(group.key) }"
            aria-hidden="true"
          />
          {{ group.label }}
          <span class="text-text-subtle font-mono text-[10px] font-normal">
            {{ group.projects.length }}
          </span>
        </button>

        <div
          v-show="!group.label || !uiStore.isGroupCollapsed(group.key)"
          :class="
            uiStore.projectsLayout === 'grid'
              ? 'grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3'
              : 'flex flex-col gap-1.5'
          "
        >
          <ProjectCard
            v-for="project in group.projects"
            :key="project.id"
            :project="project"
            :layout="uiStore.projectsLayout"
            :is-selecting="isSelecting"
            :is-selected="selectedIds.includes(project.id)"
            :is-tag-selected="isTagSelected"
            @toggle-select="toggleSelected"
            @toggle-tag="toggleTag"
            @delete="projectToDelete = $event"
          />
        </div>
      </section>
    </template>

    <DeleteProjectModal
      v-if="projectToDelete"
      :project="projectToDelete"
      @close="projectToDelete = null"
      @deleted="projectToDelete = null"
    />
  </main>
</template>

<script setup lang="ts">
  import { computed, ref, type Component } from 'vue';
  import { useRoute, useRouter } from 'vue-router';
  import {
    ChevronDown,
    CircleAlert,
    Cloud,
    FolderPlus,
    HardDrive,
    LayoutGrid,
    List,
    RefreshCw,
    RotateCw,
    Rows3,
    Search,
    SquareCheck,
    Tag,
  } from '@lucide/vue';
  import DeleteProjectModal from '@/components/DeleteProjectModal.vue';
  import ProjectCard from '@/components/ProjectCard.vue';
  import MenuSelect from '@/components/base/MenuSelect.vue';
  import { useConfigStore } from '@/stores/config.store';
  import { useProjectStatusStore } from '@/stores/projectStatus.store';
  import { isLinkedProject } from '@/utils/projectHealth';
  import type { ProjectsGrouping, ProjectsLayout } from '@/stores/ui.store';
  import { useUiStore } from '@/stores/ui.store';
  import type { ProjectEntry } from '@/types';
  import { sameTag } from '@/utils/tags';

  const configStore = useConfigStore();
  const statusStore = useProjectStatusStore();
  const uiStore = useUiStore();

  const searchQuery = ref('');
  const projectToDelete = ref<ProjectEntry | null>(null);

  type LinkFilter = 'all' | 'linked' | 'remote';

  const LINK_FILTERS: Array<{ value: LinkFilter; label: string; icon?: Component }> = [
    { value: 'all', label: 'All' },
    { value: 'linked', label: 'Linked', icon: HardDrive },
    { value: 'remote', label: 'Not linked', icon: Cloud },
  ];

  const LAYOUTS: Array<{ value: ProjectsLayout; label: string; icon: typeof LayoutGrid }> = [
    { value: 'grid', label: 'Grid view', icon: LayoutGrid },
    { value: 'list', label: 'List view', icon: List },
  ];

  const GROUPINGS: Array<{ value: ProjectsGrouping; label: string }> = [
    { value: 'none', label: 'No groups' },
    { value: 'location', label: 'By location' },
    { value: 'tag', label: 'By tag' },
  ];

  const isLinkFilter = (value: unknown): value is LinkFilter =>
    LINK_FILTERS.some((option) => option.value === value);

  // The link filter lives in the URL (?show=remote), so the sidebar can link straight to team projects
  const route = useRoute();
  const router = useRouter();
  const linkFilter = computed<LinkFilter>(() =>
    isLinkFilter(route.query.show) ? route.query.show : 'all',
  );

  function setLinkFilter(value: LinkFilter) {
    void router.replace({ query: value === 'all' ? {} : { show: value } });
  }

  const matchesLinkFilter = (project: ProjectEntry, filter: LinkFilter) =>
    filter === 'all' || (filter === 'linked') === isLinkedProject(project);

  const counts = computed(() => {
    const linked = configStore.projects.filter(isLinkedProject).length;
    return {
      all: configStore.projects.length,
      linked,
      remote: configStore.projects.length - linked,
    } satisfies Record<LinkFilter, number>;
  });

  const linkedIds = computed(() => configStore.projects.filter(isLinkedProject).map((p) => p.id));

  /** Linked projects whose last scan found files to push, pull or resolve. */
  const needsSyncIds = computed(() =>
    linkedIds.value.filter((id) => (statusStore.summaryFor(id)?.outOfSync ?? 0) > 0),
  );

  const TAG_IDLE_CLASS =
    'border-border bg-bg-base text-text-main hover:border-text-subtle hover:text-text-strong';
  const TAG_SELECTED_CLASS = 'border-primary bg-primary/20 text-text-strong';

  const selectedTags = ref<string[]>([]);

  /** Selected tags that some project still has (a tag removed elsewhere drops out of the filter). */
  const activeTags = computed(() =>
    selectedTags.value.filter((t) => configStore.allTags.some((a) => sameTag(a, t))),
  );

  const isTagSelected = (tag: string) => activeTags.value.some((t) => sameTag(t, tag));

  function toggleTag(tag: string) {
    selectedTags.value = isTagSelected(tag)
      ? activeTags.value.filter((t) => !sameTag(t, tag))
      : [...activeTags.value, tag];
  }

  /** With tags selected, a project shows if it has any of them. */
  const matchesTags = (project: ProjectEntry) =>
    !activeTags.value.length ||
    (project.tags ?? []).some((tag) => activeTags.value.some((t) => sameTag(t, tag)));

  const matchesSearch = (project: ProjectEntry, query: string) =>
    !query ||
    project.name.toLowerCase().includes(query) ||
    project.localPath.toLowerCase().includes(query) ||
    (project.tags ?? []).some((tag) => tag.toLowerCase().includes(query));

  /** Projects matching the link filter, the selected tags and the search box, by name. */
  const filteredProjects = computed(() => {
    const query = searchQuery.value.trim().toLowerCase();
    return configStore.projects
      .filter(
        (p) => matchesLinkFilter(p, linkFilter.value) && matchesTags(p) && matchesSearch(p, query),
      )
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  });

  interface ProjectGroup {
    key: string;
    /** Empty for the single ungrouped list, which has no header. */
    label: string;
    projects: ProjectEntry[];
  }

  /** The filtered projects in their groups; under tag grouping a project appears under each tag. */
  const groups = computed<ProjectGroup[]>(() => {
    const projects = filteredProjects.value;
    if (uiStore.projectsGrouping === 'location') {
      return [
        {
          key: 'projects:linked',
          label: 'On this computer',
          projects: projects.filter(isLinkedProject),
        },
        {
          key: 'projects:remote',
          label: 'Team only',
          projects: projects.filter((p) => !isLinkedProject(p)),
        },
      ].filter((g) => g.projects.length);
    }
    if (uiStore.projectsGrouping === 'tag') {
      const tagged = configStore.allTags
        .map((tag) => ({
          key: `projects:tag:${tag.toLowerCase()}`,
          label: tag,
          projects: projects.filter((p) => (p.tags ?? []).some((t) => sameTag(t, tag))),
        }))
        .filter((g) => g.projects.length);
      const untagged = projects.filter((p) => !p.tags?.length);
      return untagged.length
        ? [...tagged, { key: 'projects:untagged', label: 'Untagged', projects: untagged }]
        : tagged;
    }
    return [{ key: 'projects:all', label: '', projects }];
  });

  const isSelecting = ref(false);
  const selectedIds = ref<string[]>([]);

  const selectedLinkedIds = computed(() =>
    selectedIds.value.filter((id) => linkedIds.value.includes(id)),
  );

  function toggleSelecting() {
    isSelecting.value = !isSelecting.value;
    selectedIds.value = [];
  }

  function toggleSelected(projectId: string) {
    selectedIds.value = selectedIds.value.includes(projectId)
      ? selectedIds.value.filter((id) => id !== projectId)
      : [...selectedIds.value, projectId];
  }

  function selectAllVisible() {
    selectedIds.value = filteredProjects.value.map((p) => p.id);
  }
</script>
