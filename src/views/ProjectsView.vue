<template>
  <main class="flex flex-1 flex-col overflow-y-auto p-8">
    <div class="mb-6 flex items-center gap-3">
      <span
        class="from-primary to-accent shadow-primary/30 flex size-8 items-center justify-center rounded-lg bg-linear-to-br text-white shadow-md"
      >
        <FolderGit2 class="size-5" />
      </span>
      <h1 class="border-primary border-b-2 pb-0.5">Projects</h1>
    </div>

    <div class="mb-6 flex items-center justify-between gap-4">
      <div class="relative max-w-lg flex-1">
        <Search class="text-text-subtle absolute start-3 top-2.5 size-3.5" aria-hidden="true" />
        <input
          v-model="searchQuery"
          type="search"
          aria-label="Search projects"
          placeholder="Search by project name, path or tag..."
          class="input bg-surface ps-9"
        />
      </div>
      <div
        class="border-border bg-surface flex shrink-0 rounded-lg border p-0.5"
        role="group"
        aria-label="Filter by link status"
      >
        <button
          v-for="option in LINK_FILTERS"
          :key="option.value"
          type="button"
          class="focus-visible:ring-primary-fg flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition focus-visible:ring-2 focus-visible:outline-none"
          :class="
            linkFilter === option.value
              ? 'bg-bg-base text-text-strong shadow-xs'
              : 'text-text-muted hover:text-text-strong'
          "
          :aria-pressed="linkFilter === option.value"
          @click="linkFilter = option.value"
        >
          <span
            v-if="option.dotClass"
            class="size-1.5 rounded-full"
            :class="option.dotClass"
            aria-hidden="true"
          />
          {{ option.label }}
          <span class="text-text-subtle font-mono text-[10px]">{{ counts[option.value] }}</span>
        </button>
      </div>
      <button class="btn-primary ms-auto" @click="uiStore.isAddProjectOpen = true">
        <FolderPlus class="size-3.5" />
        <span>New Project</span>
      </button>
    </div>

    <div
      v-if="configStore.allTags.length"
      class="-mt-3 mb-6 flex flex-wrap items-center gap-1.5"
      role="group"
      aria-label="Filter by tag"
    >
      <Tag class="text-text-subtle me-1 size-3.5" aria-hidden="true" />
      <button
        v-for="tag in configStore.allTags"
        :key="tag"
        type="button"
        class="focus-visible:ring-primary-fg cursor-pointer rounded border px-2 py-0.5 text-[11px] font-medium transition focus-visible:ring-2 focus-visible:outline-none"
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

    <p v-if="filteredProjects.length === 0" class="text-text-subtle py-20 text-center text-xs">
      {{
        configStore.projects.length === 0
          ? 'No projects yet. Click "New Project" to add one.'
          : 'No projects match this search or filter.'
      }}
    </p>

    <div v-else class="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
      <article
        v-for="project in filteredProjects"
        :key="project.id"
        class="group card hover:border-x-primary hover:border-b-primary hover:shadow-primary/15 relative flex h-44 flex-col border-t-[3px] p-5 shadow-sm transition hover:shadow-lg"
        :class="isLinked(project) ? 'border-t-success' : 'border-t-accent'"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="flex min-w-0 items-center gap-3">
            <span
              class="bg-bg-base flex size-9 shrink-0 items-center justify-center rounded-lg border transition motion-safe:group-hover:scale-105"
              :class="
                isLinked(project)
                  ? 'border-success/35 text-success'
                  : 'border-accent/40 text-accent-fg'
              "
            >
              <FolderCheck v-if="isLinked(project)" class="size-4" />
              <Cloud v-else class="size-4" />
            </span>
            <!-- Stretched link: the whole card opens the project -->
            <RouterLink
              :to="{ name: 'project-overview', params: { projectId: project.id } }"
              class="text-text-strong focus-visible:after:ring-primary-fg truncate text-sm font-semibold tracking-tight after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2"
            >
              {{ project.name }}
            </RouterLink>
          </div>

          <button
            class="icon-btn hover:bg-danger/10 hover:text-danger relative z-10 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            :aria-label="`Manage or delete ${project.name}`"
            title="Unlink or delete project"
            @click.stop="projectToDelete = project"
          >
            <Trash2 class="size-4" />
          </button>
        </div>

        <p
          class="text-text-muted mt-3 truncate font-mono text-xs"
          :title="project.localPath || undefined"
        >
          {{ isLinked(project) ? project.localPath : 'Team project on the share' }}
        </p>

        <div v-if="project.tags?.length" class="mt-2 flex items-center gap-1.5 overflow-hidden">
          <!-- Above the stretched link, so a tag click filters instead of opening the project -->
          <button
            v-for="tag in project.tags.slice(0, VISIBLE_CARD_TAGS)"
            :key="tag"
            type="button"
            class="focus-visible:ring-primary-fg relative z-10 shrink-0 cursor-pointer rounded border px-1.5 py-px text-[10px] font-medium transition focus-visible:ring-2 focus-visible:outline-none"
            :class="isTagSelected(tag) ? TAG_SELECTED_CLASS : TAG_IDLE_CLASS"
            :title="isTagSelected(tag) ? `Stop filtering by ${tag}` : `Show only ${tag} projects`"
            @click.stop="toggleTag(tag)"
          >
            {{ tag }}
          </button>
          <span
            v-if="project.tags.length > VISIBLE_CARD_TAGS"
            class="text-text-subtle shrink-0 text-[10px]"
            :title="project.tags.slice(VISIBLE_CARD_TAGS).join(', ')"
          >
            +{{ project.tags.length - VISIBLE_CARD_TAGS }}
          </span>
        </div>

        <div
          class="border-border text-text-main mt-auto flex items-center justify-between gap-2 border-t pt-3 text-xs"
        >
          <span class="flex items-center gap-2">
            <span
              class="size-1.5 rounded-full"
              :class="isLinked(project) ? 'bg-success' : 'bg-accent-fg'"
              aria-hidden="true"
            />
            {{ isLinked(project) ? 'Linked on this computer' : 'Not cloned here' }}
          </span>
          <span class="text-primary-fg flex items-center gap-1 font-medium">
            {{ isLinked(project) ? 'Open' : 'Clone or link' }}
            <ArrowRight
              class="size-3.5 transition motion-safe:group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </span>
        </div>
      </article>
    </div>

    <DeleteProjectModal
      v-if="projectToDelete"
      :project="projectToDelete"
      @close="projectToDelete = null"
      @deleted="projectToDelete = null"
    />
  </main>
</template>

<script setup lang="ts">
  import { computed, ref } from 'vue';
  import {
    ArrowRight,
    Cloud,
    FolderCheck,
    FolderGit2,
    FolderPlus,
    Search,
    Tag,
    Trash2,
  } from '@lucide/vue';
  import DeleteProjectModal from '@/components/DeleteProjectModal.vue';
  import { useConfigStore } from '@/stores/config.store';
  import { useUiStore } from '@/stores/ui.store';
  import type { ProjectEntry } from '@/types';
  import { sameTag } from '@/utils/tags';

  const configStore = useConfigStore();
  const uiStore = useUiStore();

  const searchQuery = ref('');
  const projectToDelete = ref<ProjectEntry | null>(null);

  type LinkFilter = 'all' | 'linked' | 'remote';

  const LINK_FILTERS: Array<{ value: LinkFilter; label: string; dotClass?: string }> = [
    { value: 'all', label: 'All' },
    { value: 'linked', label: 'Linked', dotClass: 'bg-success' },
    { value: 'remote', label: 'Not linked', dotClass: 'bg-accent-fg' },
  ];

  const linkFilter = ref<LinkFilter>('all');

  const isLinked = (project: ProjectEntry) => !!project.localPath && !project.isRemoteOnly;

  const matchesLinkFilter = (project: ProjectEntry, filter: LinkFilter) =>
    filter === 'all' || (filter === 'linked') === isLinked(project);

  const counts = computed(() => {
    const linked = configStore.projects.filter(isLinked).length;
    return {
      all: configStore.projects.length,
      linked,
      remote: configStore.projects.length - linked,
    } satisfies Record<LinkFilter, number>;
  });

  const VISIBLE_CARD_TAGS = 3;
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

  /** Projects matching the link filter, the selected tags and the search box. */
  const filteredProjects = computed(() => {
    const query = searchQuery.value.trim().toLowerCase();
    return configStore.projects.filter(
      (p) => matchesLinkFilter(p, linkFilter.value) && matchesTags(p) && matchesSearch(p, query),
    );
  });
</script>
