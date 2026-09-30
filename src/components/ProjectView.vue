<script setup lang="ts">
import { ref, computed } from 'vue'
import {
  FolderGit2,
  HardDrive,
  RefreshCw,
  ArrowDownToLine,
  ArrowUpToLine,
  FileCode2,
  CheckCircle2,
  AlertCircle,
  Clock,
  ExternalLink,
  GitCompare,
  ArrowRight
} from 'lucide-vue-next'
import type { ProjectEntry, FileSyncItem, SyncStatus } from '../types'

const props = defineProps<{
  project: ProjectEntry
  files: FileSyncItem[]
  isLoading: boolean
  isSyncing: boolean
}>()

const emit = defineEmits<{
  (e: 'refresh'): void
  (e: 'sync-all', direction: 'push' | 'pull'): void
  (e: 'sync-file', filePath: string, direction: 'push' | 'pull'): void
  (e: 'open-diff', filePath: string): void
}>()

const filterQuery = ref('')
const activeTab = ref<'all' | 'pending' | 'synced'>('all')

const pendingFiles = computed(() => props.files.filter((f) => f.status !== 'IN_SYNC'))
const inSyncFiles = computed(() => props.files.filter((f) => f.status === 'IN_SYNC'))

const filteredFiles = computed(() => {
  let list = props.files
  if (activeTab.value === 'pending') list = pendingFiles.value
  if (activeTab.value === 'synced') list = inSyncFiles.value

  if (!filterQuery.value.trim()) return list
  const q = filterQuery.value.toLowerCase()
  return list.filter((f) => f.relativePath.toLowerCase().includes(q))
})

function getStatusBadge(status: SyncStatus) {
  switch (status) {
    case 'IN_SYNC':
      return {
        label: 'In Sync',
        class: 'bg-emerald-950/40 text-emerald-400 border-emerald-800/60',
        dot: 'bg-emerald-400'
      }
    case 'REMOTE_AHEAD':
      return {
        label: 'Server Ahead',
        class: 'bg-sky-950/40 text-sky-400 border-sky-800/60',
        dot: 'bg-sky-400'
      }
    case 'LOCAL_AHEAD':
      return {
        label: 'Local Ahead',
        class: 'bg-amber-950/40 text-amber-400 border-amber-800/60',
        dot: 'bg-amber-400'
      }
    case 'REMOTE_ONLY':
      return {
        label: 'Missing Locally',
        class: 'bg-cyan-950/40 text-cyan-400 border-cyan-800/60',
        dot: 'bg-cyan-400'
      }
    case 'LOCAL_ONLY':
      return {
        label: 'Not on Server',
        class: 'bg-purple-950/40 text-purple-400 border-purple-800/60',
        dot: 'bg-purple-400'
      }
    case 'CONFLICT':
      return {
        label: 'Conflict',
        class: 'bg-rose-950/40 text-rose-400 border-rose-800/60',
        dot: 'bg-rose-400'
      }
  }
}

function formatRelativeTime(dateStr?: string) {
  if (!dateStr) return '—'
  const diffMs = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diffMs / 60000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}
</script>

<template>
  <main class="flex-1 flex flex-col overflow-hidden bg-slate-950">
    <!-- Project Header -->
    <div class="px-6 py-4 border-b border-slate-800 bg-slate-900/40 shrink-0">
      <div class="flex items-center justify-between">
        <div>
          <div class="flex items-center gap-3">
            <h1 class="text-lg font-bold text-white tracking-tight">{{ project.name }}</h1>
            <span
              v-if="pendingFiles.length > 0"
              class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-950/50 text-amber-400 border border-amber-800/50"
            >
              {{ pendingFiles.length }} out of sync
            </span>
            <span
              v-else-if="files.length > 0"
              class="px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-950/50 text-emerald-400 border border-emerald-800/50 flex items-center gap-1"
            >
              <CheckCircle2 class="w-3 h-3" /> Fully Synced
            </span>
          </div>

          <div class="flex items-center gap-4 mt-1.5 text-xs text-slate-400">
            <span class="flex items-center gap-1 font-mono text-[11px] text-slate-300">
              <FolderGit2 class="w-3.5 h-3.5 text-slate-500" />
              {{ project.localPath }}
            </span>
            <span class="text-slate-600">/</span>
            <span class="flex items-center gap-1 font-mono text-[11px] text-slate-400">
              <HardDrive class="w-3.5 h-3.5 text-slate-500" />
              \{{ project.remoteFolder || project.id }}
            </span>
          </div>
        </div>

        <!-- Global Project Sync Controls -->
        <div class="flex items-center gap-2">
          <button
            @click="emit('refresh')"
            :disabled="isLoading"
            class="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer disabled:opacity-50"
            title="Rescan and check hash status"
          >
            <RefreshCw class="w-4 h-4" :class="{ 'animate-spin': isLoading }" />
          </button>

          <button
            @click="emit('sync-all', 'pull')"
            :disabled="isSyncing || files.length === 0"
            class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 active:bg-sky-700 text-white text-xs font-medium transition cursor-pointer disabled:opacity-50 shadow-sm shadow-sky-950"
            title="Download all remote files to your local repository"
          >
            <ArrowDownToLine class="w-3.5 h-3.5" />
            <span>Pull All (Downsync)</span>
          </button>

          <button
            @click="emit('sync-all', 'push')"
            :disabled="isSyncing || files.length === 0"
            class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 active:bg-emerald-700 text-white text-xs font-medium transition cursor-pointer disabled:opacity-50 shadow-sm shadow-emerald-950"
            title="Upload local files to network share (with backup snapshot)"
          >
            <ArrowUpToLine class="w-3.5 h-3.5" />
            <span>Push All (Upsync)</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Filter & Tab Toolbar -->
    <div class="px-6 py-2.5 border-b border-slate-800/80 bg-slate-900/20 flex items-center justify-between shrink-0">
      <div class="flex items-center gap-1 p-0.5 rounded-lg bg-slate-900 border border-slate-800 text-xs">
        <button
          @click="activeTab = 'all'"
          class="px-3 py-1 rounded-md transition font-medium cursor-pointer"
          :class="activeTab === 'all' ? 'bg-slate-800 text-white shadow-xs' : 'text-slate-400 hover:text-slate-200'"
        >
          All Files ({{ files.length }})
        </button>
        <button
          @click="activeTab = 'pending'"
          class="px-3 py-1 rounded-md transition font-medium cursor-pointer flex items-center gap-1.5"
          :class="activeTab === 'pending' ? 'bg-slate-800 text-white shadow-xs' : 'text-slate-400 hover:text-slate-200'"
        >
          <span>Pending</span>
          <span
            v-if="pendingFiles.length > 0"
            class="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-950/80 text-amber-300 font-mono"
          >
            {{ pendingFiles.length }}
          </span>
        </button>
        <button
          @click="activeTab = 'synced'"
          class="px-3 py-1 rounded-md transition font-medium cursor-pointer"
          :class="activeTab === 'synced' ? 'bg-slate-800 text-white shadow-xs' : 'text-slate-400 hover:text-slate-200'"
        >
          In Sync ({{ inSyncFiles.length }})
        </button>
      </div>

      <div class="w-64">
        <input
          v-model="filterQuery"
          type="text"
          placeholder="Filter files in project..."
          class="w-full bg-slate-900 border border-slate-800 rounded-lg px-3 py-1 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500/50"
        />
      </div>
    </div>

    <!-- Files Table -->
    <div class="flex-1 overflow-y-auto px-6 py-4">
      <div v-if="files.length === 0" class="text-center py-16 text-slate-500 text-xs">
        <FileCode2 class="w-8 h-8 mx-auto mb-2 text-slate-600" />
        No environment files discovered matching tracked patterns.
      </div>

      <div v-else class="border border-slate-800 rounded-xl overflow-hidden bg-slate-900/30">
        <table class="w-full text-left border-collapse text-xs">
          <thead>
            <tr class="border-b border-slate-800 bg-slate-900/60 text-slate-400 font-medium">
              <th class="py-2.5 px-4">Relative Path</th>
              <th class="py-2.5 px-4 w-36">Status</th>
              <th class="py-2.5 px-4 w-36">Local Modified</th>
              <th class="py-2.5 px-4 w-36">Server Modified</th>
              <th class="py-2.5 px-4 w-44 text-right">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-800/60">
            <tr
              v-for="file in filteredFiles"
              :key="file.relativePath"
              class="hover:bg-slate-800/40 transition group"
            >
              <!-- File Name -->
              <td class="py-3 px-4 font-mono">
                <div class="flex items-center gap-2">
                  <FileCode2 class="w-4 h-4 text-emerald-400 shrink-0" />
                  <span class="text-slate-200 font-semibold truncate">{{ file.relativePath }}</span>
                </div>
              </td>

              <!-- Status Badge -->
              <td class="py-3 px-4">
                <span
                  class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium border"
                  :class="getStatusBadge(file.status).class"
                >
                  <span class="w-1.5 h-1.5 rounded-full" :class="getStatusBadge(file.status).dot"></span>
                  {{ getStatusBadge(file.status).label }}
                </span>
              </td>

              <!-- Local Timestamp -->
              <td class="py-3 px-4 text-slate-400 font-mono text-[11px]">
                {{ formatRelativeTime(file.localMtime) }}
              </td>

              <!-- Remote Timestamp -->
              <td class="py-3 px-4 text-slate-400 font-mono text-[11px]">
                {{ formatRelativeTime(file.remoteMtime) }}
              </td>

              <!-- Action Buttons -->
              <td class="py-3 px-4 text-right">
                <div class="flex items-center justify-end gap-1.5">
                  <button
                    @click="emit('open-diff', file.relativePath)"
                    class="flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium transition cursor-pointer"
                    title="Inspect side-by-side diff"
                  >
                    <GitCompare class="w-3 h-3 text-slate-400" />
                    <span>Diff</span>
                  </button>

                  <button
                    @click="emit('sync-file', file.relativePath, 'pull')"
                    :disabled="isSyncing || !file.remoteExists"
                    class="p-1 rounded-md bg-sky-950/60 hover:bg-sky-900 border border-sky-800/50 text-sky-300 transition cursor-pointer disabled:opacity-30"
                    title="Pull remote changes to local"
                  >
                    <ArrowDownToLine class="w-3.5 h-3.5" />
                  </button>

                  <button
                    @click="emit('sync-file', file.relativePath, 'push')"
                    :disabled="isSyncing || !file.localExists"
                    class="p-1 rounded-md bg-emerald-950/60 hover:bg-emerald-900 border border-emerald-800/50 text-emerald-300 transition cursor-pointer disabled:opacity-30"
                    title="Push local changes to network share"
                  >
                    <ArrowUpToLine class="w-3.5 h-3.5" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </main>
</template>
