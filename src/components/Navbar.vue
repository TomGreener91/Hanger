<script setup lang="ts">
import {
  KeyRound,
  FolderPlus
} from 'lucide-vue-next'
import type { ProjectEntry } from '../types'

const props = defineProps<{
  networkRoot?: string
  selectedProject: ProjectEntry | null
}>()

defineEmits<{
  (e: 'open-add-project'): void
  (e: 'go-home'): void
}>()
</script>

<template>
  <header class="h-13 border-b border-[#274758] bg-[#0e1b22] px-4 flex items-center justify-between z-20 shrink-0 select-none">
    <!-- Left: App Brand & Project Breadcrumb -->
    <div class="flex items-center gap-2">
      <!-- CD Projects Brand Button -->
      <button
        @click="$emit('go-home')"
        class="flex items-center gap-2.5 px-2 py-1.5 rounded-md hover:bg-[#182d38] transition text-[#bedae5] text-xs font-medium cursor-pointer group"
      >
        <div class="w-6 h-6 rounded flex items-center justify-center bg-gradient-to-br from-[#3F32F1] to-[#BE02F8] text-white shadow-sm shadow-[#3F32F1]/30">
          <KeyRound class="w-3.5 h-3.5" />
        </div>
        <span class="font-bold text-white tracking-tight text-sm">CD Projects</span>
      </button>

      <!-- Active Project Breadcrumb if selected -->
      <template v-if="selectedProject">
        <span class="text-[#bedae5]/40 text-xs">/</span>
        <div class="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#182d38] border border-[#274758] text-xs">
          <span class="text-white font-semibold">{{ selectedProject.name }}</span>
          <span class="text-[10px] px-1.5 py-0.2 rounded bg-[#3F32F1]/20 text-[#bedae5] border border-[#3F32F1]/40">
            Project
          </span>
        </div>
      </template>
    </div>

    <!-- Right Controls -->
    <div class="flex items-center gap-2.5">
      <button
        @click="$emit('open-add-project')"
        class="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-gradient-to-r from-[#3F32F1] to-[#BE02F8] hover:opacity-95 active:scale-98 text-white text-xs font-semibold transition cursor-pointer shadow-md shadow-[#3F32F1]/25"
      >
        <FolderPlus class="w-3.5 h-3.5" />
        <span>+ New Project</span>
      </button>
    </div>
  </header>
</template>
