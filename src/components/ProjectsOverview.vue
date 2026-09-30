<script setup lang="ts">
import { ref, computed } from 'vue'
import {
  KeyRound,
  Search,
  LayoutGrid,
  List,
  FolderPlus,
  Star,
  Layers,
  ChevronLeft,
  ChevronRight
} from 'lucide-vue-next'
import type { ProjectEntry } from '../types'

const props = defineProps<{
  projects: ProjectEntry[]
}>()

const emit = defineEmits<{
  (e: 'select-project', projectId: string): void
  (e: 'open-add-project'): void
}>()

const searchQuery = ref('')
const activeTab = ref<'my' | 'all'>('my')

const filteredProjects = computed(() => {
  if (!searchQuery.value.trim()) return props.projects
  const q = searchQuery.value.toLowerCase()
  return props.projects.filter(
    (p) => p.name.toLowerCase().includes(q) || p.localPath.toLowerCase().includes(q)
  )
})
</script>

<template>
  <div class="flex-1 flex flex-col overflow-y-auto bg-[#0e1b22] p-8 text-[#bedae5] select-none">
    <!-- Title with Blue/Purple accent -->
    <div class="flex items-center gap-3 mb-6">
      <div class="w-8 h-8 rounded-lg flex items-center justify-center bg-gradient-to-br from-[#3F32F1] to-[#BE02F8] text-white shadow-md shadow-[#3F32F1]/30">
        <KeyRound class="w-5 h-5" />
      </div>
      <h1 class="text-xl font-bold tracking-tight text-white border-b-2 border-[#3F32F1] pb-0.5">
        Secrets Management
      </h1>
    </div>

    <!-- Action Toolbar -->
    <div class="flex items-center justify-between gap-4 mb-6">
      <!-- Search Input -->
      <div class="relative flex-1 max-w-lg">
        <Search class="w-3.5 h-3.5 absolute left-3 top-3 text-[#bedae5]/50" />
        <input
          v-model="searchQuery"
          type="text"
          placeholder="Search by project name..."
          class="w-full bg-[#182d38] border border-[#274758] rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-[#bedae5]/40 focus:outline-none focus:border-[#3F32F1] focus:ring-1 focus:ring-[#3F32F1]"
        />
      </div>

      <!-- Right Controls -->
      <div class="flex items-center gap-3">
        <!-- My Projects / All Projects Pills -->
        <div class="flex items-center p-0.5 rounded-lg bg-[#182d38] border border-[#274758] text-xs">
          <button
            @click="activeTab = 'my'"
            class="px-3 py-1 rounded-md transition font-medium cursor-pointer"
            :class="activeTab === 'my' ? 'bg-[#0e1b22] text-white shadow-xs' : 'text-[#bedae5]/70 hover:text-white'"
          >
            My Projects
          </button>
          <button
            @click="activeTab = 'all'"
            class="px-3 py-1 rounded-md transition font-medium cursor-pointer"
            :class="activeTab === 'all' ? 'bg-[#0e1b22] text-white shadow-xs' : 'text-[#bedae5]/70 hover:text-white'"
          >
            All Projects
          </button>
        </div>

        <!-- View Switcher -->
        <div class="flex items-center p-1 rounded-lg bg-[#182d38] border border-[#274758] text-[#bedae5]/60">
          <button class="p-1 rounded bg-[#0e1b22] text-white">
            <LayoutGrid class="w-3.5 h-3.5" />
          </button>
          <button class="p-1 rounded hover:text-white">
            <List class="w-3.5 h-3.5" />
          </button>
        </div>

        <!-- New Project Button -->
        <button
          @click="emit('open-add-project')"
          class="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#3F32F1] to-[#BE02F8] hover:opacity-95 text-white text-xs font-semibold transition cursor-pointer shadow-md shadow-[#3F32F1]/30"
        >
          <FolderPlus class="w-3.5 h-3.5" />
          <span>+ New Project</span>
        </button>
      </div>
    </div>

    <!-- Project Cards Grid -->
    <div v-if="filteredProjects.length === 0" class="text-center py-20 text-[#bedae5]/60 text-xs">
      No projects found. Click "+ New Project" to link a project.
    </div>

    <div v-else class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      <div
        v-for="project in filteredProjects"
        :key="project.id"
        @click="emit('select-project', project.id)"
        class="bg-[#182d38] border border-[#274758] hover:border-[#3F32F1] rounded-xl p-5 transition cursor-pointer group flex flex-col justify-between h-48 shadow-sm hover:shadow-lg hover:shadow-[#3F32F1]/15"
      >
        <!-- Top Section -->
        <div>
          <div class="flex items-start justify-between">
            <div class="flex items-center gap-3">
              <div class="w-9 h-9 rounded-lg bg-[#0e1b22] border border-[#274758] flex items-center justify-center text-[#3F32F1] group-hover:scale-105 transition">
                <KeyRound class="w-4 h-4" />
              </div>
              <div>
                <h3 class="text-sm font-semibold text-white group-hover:text-[#BEDAE5] transition tracking-tight">
                  {{ project.name }}
                </h3>
                <span class="text-[11px] text-[#bedae5]/60 font-medium">Secrets Management</span>
              </div>
            </div>

            <button class="text-[#bedae5]/40 hover:text-[#BE02F8] transition">
              <Star class="w-4 h-4" />
            </button>
          </div>

          <p class="text-xs text-[#bedae5]/80 mt-3 font-mono truncate" :title="project.localPath">
            {{ project.localPath }}
          </p>
        </div>

        <!-- Bottom Section -->
        <div class="border-t border-[#274758] pt-3 flex items-center justify-between text-xs text-[#bedae5]/60">
          <div class="flex items-center gap-1.5 text-[#bedae5]">
            <Layers class="w-3.5 h-3.5 text-[#BE02F8]" />
            <span class="font-mono text-[11px]">\{{ project.remoteFolder || project.id }}</span>
          </div>

          <span class="text-[11px] text-[#bedae5]/60">
            Synced Recently
          </span>
        </div>
      </div>
    </div>

    <!-- Pagination Footer -->
    <div class="mt-8 flex items-center justify-end gap-3 text-xs text-[#bedae5]/60">
      <span>1 - {{ filteredProjects.length }} of {{ filteredProjects.length }}</span>
      <div class="flex items-center gap-1">
        <button class="p-1 rounded hover:bg-[#182d38] disabled:opacity-30" disabled>
          <ChevronLeft class="w-4 h-4" />
        </button>
        <button class="p-1 rounded hover:bg-[#182d38] disabled:opacity-30" disabled>
          <ChevronRight class="w-4 h-4" />
        </button>
      </div>
    </div>
  </div>
</template>
