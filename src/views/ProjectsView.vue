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
          placeholder="Search by project name or path..."
          class="input bg-surface ps-9"
        />
      </div>
      <button class="btn-primary" @click="uiStore.isAddProjectOpen = true">
        <FolderPlus class="size-3.5" />
        <span>New Project</span>
      </button>
    </div>

    <p v-if="filteredProjects.length === 0" class="text-text-subtle py-20 text-center text-xs">
      No projects found. Click "New Project" to link a project.
    </p>

    <div v-else class="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
      <article
        v-for="project in filteredProjects"
        :key="project.id"
        class="group card hover:border-primary hover:shadow-primary/15 relative flex h-48 flex-col justify-between p-5 shadow-sm transition hover:shadow-lg"
      >
        <div>
          <div class="flex items-start justify-between">
            <div class="flex items-center gap-3">
              <span
                class="border-border bg-bg-base text-primary-fg flex size-9 items-center justify-center rounded-lg border transition motion-safe:group-hover:scale-105"
              >
                <FolderGit2 class="size-4" />
              </span>
              <div>
                <!-- Stretched link: the whole card opens the project -->
                <RouterLink
                  :to="{ name: 'project-overview', params: { projectId: project.id } }"
                  class="text-text-strong focus-visible:after:ring-primary-fg text-sm font-semibold tracking-tight after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2"
                >
                  {{ project.name }}
                </RouterLink>
              </div>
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

          <p class="text-text-muted mt-3 truncate font-mono text-xs" :title="project.localPath">
            {{ project.localPath || 'Remote team project (click to clone/view)' }}
          </p>
        </div>

        <div class="border-border text-text-main flex items-center justify-between border-t pt-3 text-xs">
          <div class="flex items-center gap-1.5">
            <Layers class="text-accent-fg size-3.5" />
            <span class="font-mono text-[11px]">\{{ project.remoteFolder || project.id }}</span>
          </div>
          <span
            v-if="!project.localPath || project.isRemoteOnly"
            class="badge border-accent/40 bg-accent/10 text-accent-fg"
          >
            Remote
          </span>
          <span
            v-else
            class="badge border-success/30 bg-success/10 text-success"
          >
            Linked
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
  import { FolderGit2, FolderPlus, Layers, Search, Trash2 } from '@lucide/vue';
  import DeleteProjectModal from '@/components/DeleteProjectModal.vue';
  import { useConfigStore } from '@/stores/config.store';
  import { useUiStore } from '@/stores/ui.store';
  import type { ProjectEntry } from '@/types';

  const configStore = useConfigStore();
  const uiStore = useUiStore();

  const searchQuery = ref('');
  const projectToDelete = ref<ProjectEntry | null>(null);

  /** Projects matching the search box by name or local path. */
  const filteredProjects = computed(() => {
    const query = searchQuery.value.trim().toLowerCase();
    if (!query) return configStore.projects;
    return configStore.projects.filter(
      (p) => p.name.toLowerCase().includes(query) || p.localPath.toLowerCase().includes(query),
    );
  });
</script>
