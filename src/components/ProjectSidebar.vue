<script setup lang="ts">
import {
  ChevronLeft,
  KeyRound,
  Boxes,
  LayoutDashboard,
  Terminal,
  BookOpen,
  Settings
} from 'lucide-vue-next'
import type { ProjectEntry } from '../types'

const props = withDefaults(
  defineProps<{
    projects: ProjectEntry[]
    selectedProject: ProjectEntry | null
    activeTab?: 'overview' | 'secrets' | 'scripts' | 'docs'
  }>(),
  {
    activeTab: 'overview'
  }
)

const emit = defineEmits<{
  (e: 'select', projectId: string | null): void
  (e: 'change-tab', tab: 'overview' | 'secrets' | 'scripts' | 'docs'): void
  (e: 'open-settings'): void
}>()

const tabs = [
  { id: 'overview' as const, label: 'Overview', icon: LayoutDashboard },
  { id: 'secrets' as const, label: 'Secrets', icon: Boxes },
  { id: 'scripts' as const, label: 'Scripts', icon: Terminal },
  { id: 'docs' as const, label: 'Docs', icon: BookOpen }
]
</script>

<template>
  <aside class="w-56 border-r border-[#274758] bg-[#0e1b22] flex flex-col shrink-0 text-xs select-none">
    <!-- Back Navigation Link (only visible inside a project) -->
    <div v-if="selectedProject" class="p-3 border-b border-[#274758]">
      <button
        @click="emit('select', null)"
        class="flex items-center gap-1.5 text-[#bedae5] hover:text-white transition cursor-pointer text-[11px] font-medium"
      >
        <ChevronLeft class="w-3.5 h-3.5 text-[#3F32F1]" />
        <span>All Projects</span>
      </button>
    </div>

    <!-- Navigation Menu: Inside Project Mode -->
    <template v-if="selectedProject">
      <div class="flex-1 overflow-y-auto p-2 flex flex-col justify-between">
        <!-- Top Section: Project Tabs -->
        <div class="space-y-1">
          <button
            v-for="tab in tabs"
            :key="tab.id"
            @click="emit('change-tab', tab.id)"
            class="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg font-medium transition cursor-pointer"
            :class="[
              activeTab === tab.id
                ? 'bg-[#182d38] text-white border-l-3 border-[#BE02F8] shadow-xs'
                : 'text-[#bedae5]/80 hover:text-white hover:bg-[#182d38]/50 border-l-3 border-transparent'
            ]"
          >
            <component
              :is="tab.icon"
              class="w-4 h-4"
              :class="activeTab === tab.id ? 'text-[#3F32F1]' : 'text-[#bedae5]/60'"
            />
            <span>{{ tab.label }}</span>
          </button>
        </div>

        <!-- Bottom Section with Separator -->
        <div class="pt-2 border-t border-[#274758]/80 mt-4 space-y-1">
          <button
            @click="emit('open-settings')"
            class="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg font-medium text-[#bedae5]/80 hover:text-white hover:bg-[#182d38]/60 transition cursor-pointer"
          >
            <Settings class="w-4 h-4 text-[#bedae5]/60" />
            <span>Settings</span>
          </button>
        </div>
      </div>
    </template>

    <!-- Navigation Menu: Org / Projects List Mode -->
    <template v-else>
      <div class="flex-1 overflow-y-auto p-2 flex flex-col justify-between">
        <div class="space-y-1">
          <button
            class="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg font-medium transition cursor-pointer bg-[#182d38] text-white border-l-3 border-[#BE02F8] shadow-xs"
          >
            <KeyRound class="w-4 h-4 text-[#3F32F1]" />
            <span>Projects</span>
          </button>
        </div>

        <!-- Bottom Section with Separator -->
        <div class="pt-2 border-t border-[#274758]/80 mt-4 space-y-1">
          <button
            @click="emit('open-settings')"
            class="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg font-medium text-[#bedae5]/80 hover:text-white hover:bg-[#182d38]/60 transition cursor-pointer"
          >
            <Settings class="w-4 h-4 text-[#bedae5]/60" />
            <span>Settings</span>
          </button>
        </div>
      </div>
    </template>

    <!-- Bottom Footer -->
    <div class="p-3 border-t border-[#274758] text-[11px] text-[#bedae5]/60 flex items-center justify-between">
      <span class="truncate">{{ projects.length }} {{ projects.length === 1 ? 'Project' : 'Projects' }}</span>
      <span class="text-[#bedae5]/40 font-mono text-[10px]">v1.0.0</span>
    </div>
  </aside>
</template>
