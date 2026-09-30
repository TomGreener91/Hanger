<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import {
  Boxes,
  KeyRound,
  Eye,
  EyeOff,
  Copy,
  Check,
  ChevronDown,
  ChevronRight,
  Search,
  ArrowDownToLine,
  ArrowUpToLine,
  GitCompare,
  FileCode2,
  RefreshCw,
  Plus,
  Trash2,
  X,
  ChevronLeft
} from 'lucide-vue-next'
import type { ProjectEntry, FileSyncItem } from '../types'
import {
  buildSecretList,
  setVariableInContent,
  removeVariableFromContent,
  type ParsedSecret
} from '../utils/secretParser'
import { apiService } from '../services/api'

const props = defineProps<{
  project: ProjectEntry
  files: FileSyncItem[]
  isLoading: boolean
  isSyncing: boolean
}>()

const emit = defineEmits<{
  (e: 'back-to-projects'): void
  (e: 'refresh'): void
  (e: 'sync-all', direction: 'push' | 'pull'): void
  (e: 'sync-file', filePath: string, direction: 'push' | 'pull'): void
  (e: 'open-diff', filePath: string): void
}>()

const globalSearch = ref('')
const expandedFiles = ref<Set<string>>(new Set())
const revealedKeys = ref<Set<string>>(new Set())
const revealAllFiles = ref<Set<string>>(new Set())
const copiedKey = ref<string | null>(null)

const fileSecretsMap = ref<Record<string, ParsedSecret[]>>({})
const fileContentsMap = ref<Record<string, { local: string; remote: string }>>({})
const addVarForms = ref<Record<string, { show: boolean; key: string; value: string }>>({})

watch(
  () => props.files,
  async (newFiles) => {
    newFiles.forEach((f) => {
      if (!addVarForms.value[f.relativePath]) {
        addVarForms.value[f.relativePath] = { show: false, key: '', value: '' }
      }
    })
    await reloadAllFileSecrets()
  },
  { immediate: true }
)

async function reloadAllFileSecrets() {
  for (const file of props.files) {
    try {
      const diff = await apiService.getFileDiff(props.project.id, file.relativePath)
      fileContentsMap.value[file.relativePath] = {
        local: diff.localContent || '',
        remote: diff.remoteContent || ''
      }
      fileSecretsMap.value[file.relativePath] = buildSecretList(
        diff.localContent || '',
        diff.remoteContent || '',
        file.relativePath
      )
    } catch (e) {
      console.error(`Failed to load secrets for ${file.relativePath}:`, e)
    }
  }
}

function toggleAccordion(filePath: string) {
  if (expandedFiles.value.has(filePath)) {
    expandedFiles.value.delete(filePath)
  } else {
    expandedFiles.value.add(filePath)
  }
}

function toggleRevealAll(filePath: string) {
  if (revealAllFiles.value.has(filePath)) {
    revealAllFiles.value.delete(filePath)
  } else {
    revealAllFiles.value.add(filePath)
  }
}

function isRevealed(filePath: string, key: string): boolean {
  return (
    revealAllFiles.value.has(filePath) ||
    revealedKeys.value.has(`${filePath}:${key}`)
  )
}

function toggleReveal(filePath: string, key: string) {
  const composite = `${filePath}:${key}`
  if (revealedKeys.value.has(composite)) {
    revealedKeys.value.delete(composite)
  } else {
    revealedKeys.value.add(composite)
  }
}

function copyValue(compositeKey: string, val?: string) {
  if (!val) return
  navigator.clipboard.writeText(val)
  copiedKey.value = compositeKey
  setTimeout(() => {
    if (copiedKey.value === compositeKey) copiedKey.value = null
  }, 1500)
}

function openAddVar(filePath: string) {
  if (!addVarForms.value[filePath]) {
    addVarForms.value[filePath] = { show: true, key: '', value: '' }
  } else {
    addVarForms.value[filePath].show = true
  }
}

function cancelAddVar(filePath: string) {
  if (addVarForms.value[filePath]) {
    addVarForms.value[filePath].show = false
    addVarForms.value[filePath].key = ''
    addVarForms.value[filePath].value = ''
  }
}

async function handleAddVariable(filePath: string) {
  const form = addVarForms.value[filePath]
  if (!form || !form.key.trim()) return

  const cleanKey = form.key.trim()
  const cleanVal = form.value.trim()

  const currentLocal = fileContentsMap.value[filePath]?.local || ''
  const updatedContent = setVariableInContent(currentLocal, filePath, cleanKey, cleanVal)

  await apiService.saveFileContent(props.project.id, filePath, updatedContent)
  cancelAddVar(filePath)
  emit('refresh')
  await reloadAllFileSecrets()
}

async function handleRemoveVariable(filePath: string, key: string) {
  const confirmed = confirm(`Are you sure you want to remove "${key}" from ${filePath}?`)
  if (!confirmed) return

  const currentLocal = fileContentsMap.value[filePath]?.local || ''
  const updatedContent = removeVariableFromContent(currentLocal, filePath, key)

  await apiService.saveFileContent(props.project.id, filePath, updatedContent)
  emit('refresh')
  await reloadAllFileSecrets()
}

function getFilteredSecrets(filePath: string): ParsedSecret[] {
  const list = fileSecretsMap.value[filePath] || []
  if (!globalSearch.value.trim()) return list
  const q = globalSearch.value.toLowerCase()
  return list.filter(
    (s) =>
      s.key.toLowerCase().includes(q) ||
      (s.localValue && s.localValue.toLowerCase().includes(q))
  )
}

function getFileStatusBadge(status?: string) {
  switch (status) {
    case 'IN_SYNC':
      return { label: 'In Sync', class: 'bg-[#05E560]/15 text-[#05E560] border-[#05E560]/30' }
    case 'LOCAL_AHEAD':
      return { label: 'Local Ahead', class: 'bg-[#BE02F8]/15 text-[#BE02F8] border-[#BE02F8]/30' }
    case 'REMOTE_AHEAD':
      return { label: 'Server Ahead', class: 'bg-[#3F32F1]/20 text-[#BEDAE5] border-[#3F32F1]/40' }
    case 'LOCAL_ONLY':
      return { label: 'Not on Server', class: 'bg-[#BE02F8]/15 text-[#BE02F8] border-[#BE02F8]/30' }
    case 'REMOTE_ONLY':
      return { label: 'Missing Locally', class: 'bg-[#BEDAE5]/15 text-[#BEDAE5] border-[#BEDAE5]/30' }
    default:
      return { label: 'Unknown', class: 'bg-[#182d38] text-[#BEDAE5]/60 border-[#274758]' }
  }
}
</script>

<template>
  <main class="flex-1 flex flex-col overflow-hidden bg-[#0e1b22] text-[#bedae5] select-none">
    <!-- Top Breadcrumb & Project Header -->
    <div class="px-8 pt-6 pb-4 border-b border-[#274758] shrink-0 bg-[#0e1b22]">
      <button
        @click="emit('back-to-projects')"
        class="flex items-center gap-1.5 text-xs text-[#bedae5]/70 hover:text-white transition mb-3 font-medium cursor-pointer"
      >
        <ChevronLeft class="w-3.5 h-3.5 text-[#3F32F1]" />
        <span>All Projects</span>
      </button>

      <div class="flex items-center justify-between">
        <div class="flex items-center gap-3">
          <div class="w-8 h-8 rounded-lg flex items-center justify-center bg-gradient-to-br from-[#3F32F1] to-[#BE02F8] text-white shadow-md shadow-[#3F32F1]/30">
            <Boxes class="w-5 h-5" />
          </div>
          <div>
            <div class="flex items-center gap-2.5">
              <h1 class="text-xl font-bold tracking-tight text-white">{{ project.name }}</h1>
              <span class="text-[11px] px-2 py-0.5 rounded font-medium bg-[#3F32F1]/20 text-[#bedae5] border border-[#3F32F1]/40">
                Project
              </span>
            </div>
            <p class="text-xs text-[#bedae5]/60 font-mono mt-0.5">
              {{ project.localPath }} &bull; \{{ project.remoteFolder || project.id }}
            </p>
          </div>
        </div>

        <!-- Global Project Sync Controls -->
        <div class="flex items-center gap-2">
          <button
            @click="emit('refresh')"
            :disabled="isLoading"
            class="p-2 rounded-lg bg-[#182d38] border border-[#274758] text-[#bedae5]/70 hover:text-white hover:bg-[#1f3947] transition cursor-pointer disabled:opacity-50"
            title="Refresh hash status"
          >
            <RefreshCw class="w-4 h-4" :class="{ 'animate-spin': isLoading }" />
          </button>

          <button
            @click="emit('sync-all', 'pull')"
            :disabled="isSyncing || files.length === 0"
            class="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#182d38] hover:bg-[#1f3947] border border-[#274758] text-[#bedae5] text-xs font-medium transition cursor-pointer disabled:opacity-50"
            title="Download all remote files to local workstation"
          >
            <ArrowDownToLine class="w-3.5 h-3.5 text-[#BEDAE5]" />
            <span>Pull All</span>
          </button>

          <button
            @click="emit('sync-all', 'push')"
            :disabled="isSyncing || files.length === 0"
            class="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#3F32F1] to-[#BE02F8] hover:opacity-95 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50 shadow-md shadow-[#3F32F1]/30"
            title="Upload local files to network share (with automatic snapshot)"
          >
            <ArrowUpToLine class="w-3.5 h-3.5" />
            <span>Push All</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Global Search Across All Files -->
    <div class="px-8 py-3.5 flex items-center justify-between gap-4 border-b border-[#274758] bg-[#12222b] shrink-0">
      <div class="relative flex-1 max-w-md">
        <Search class="w-3.5 h-3.5 absolute left-3 top-2.5 text-[#bedae5]/50" />
        <input
          v-model="globalSearch"
          type="text"
          placeholder="Filter secrets across all documents..."
          class="w-full bg-[#182d38] border border-[#274758] rounded-lg pl-9 pr-3 py-1.5 text-xs text-white placeholder-[#bedae5]/40 focus:outline-none focus:border-[#3F32F1] focus:ring-1 focus:ring-[#3F32F1]"
        />
      </div>

      <div class="text-xs text-[#bedae5]/70 font-mono">
        {{ files.length }} Tracked Configuration {{ files.length === 1 ? 'Document' : 'Documents' }}
      </div>
    </div>

    <!-- Accordions List of Documents -->
    <div class="flex-1 overflow-y-auto px-8 py-6 space-y-4">
      <div v-if="files.length === 0" class="text-center py-20 text-[#bedae5]/60 text-xs border border-[#274758] rounded-xl bg-[#182d38]">
        No configuration files tracked yet.
      </div>

      <!-- Each Tracked File as an Accordion Card (Dark Grey #182d38) -->
      <div
        v-for="file in files"
        :key="file.relativePath"
        class="border border-[#274758] rounded-xl overflow-hidden bg-[#182d38] transition shadow-xs"
      >
        <!-- Accordion Header Bar -->
        <div
          @click="toggleAccordion(file.relativePath)"
          class="px-5 py-3.5 bg-[#182d38] hover:bg-[#1f3947] flex items-center justify-between cursor-pointer border-b border-transparent transition"
          :class="{ 'border-[#274758]': expandedFiles.has(file.relativePath) }"
        >
          <!-- Left: Chevron + File Path + Badge + Variable Count -->
          <div class="flex items-center gap-3">
            <component
              :is="expandedFiles.has(file.relativePath) ? ChevronDown : ChevronRight"
              class="w-4 h-4 text-[#bedae5]/60 transition"
            />
            <FileCode2 class="w-4 h-4 text-[#3F32F1] shrink-0" />
            <span class="font-bold text-sm text-white font-mono tracking-tight">{{ file.relativePath }}</span>

            <!-- Sync Status Badge -->
            <span
              class="text-[10px] px-2 py-0.5 rounded border font-sans font-medium"
              :class="getFileStatusBadge(file.status).class"
            >
              {{ getFileStatusBadge(file.status).label }}
            </span>

            <!-- Variable Count Pill -->
            <span class="text-[11px] px-2 py-0.5 rounded-full bg-[#0e1b22] text-[#bedae5]/80 font-mono border border-[#274758]">
              {{ (fileSecretsMap[file.relativePath] || []).length }} vars
            </span>
          </div>

          <!-- Right: Direct File Action Controls (Diff, Pull, Push) -->
          <div class="flex items-center gap-2" @click.stop>
            <button
              @click="emit('open-diff', file.relativePath)"
              class="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0e1b22] border border-[#274758] hover:bg-[#182d38] text-[#bedae5] text-xs font-medium transition cursor-pointer"
              title="Inspect raw side-by-side diff"
            >
              <GitCompare class="w-3 h-3 text-[#BE02F8]" />
              <span>Diff</span>
            </button>

            <button
              @click="emit('sync-file', file.relativePath, 'pull')"
              :disabled="isSyncing || !file.remoteExists"
              class="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0e1b22] border border-[#274758] hover:bg-[#182d38] text-[#BEDAE5] text-xs font-medium transition cursor-pointer disabled:opacity-30"
              title="Pull remote version to local workstation"
            >
              <ArrowDownToLine class="w-3 h-3" />
              <span>Pull</span>
            </button>

            <button
              @click="emit('sync-file', file.relativePath, 'push')"
              :disabled="isSyncing || !file.localExists"
              class="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#3F32F1]/20 border border-[#3F32F1]/50 hover:bg-[#3F32F1]/30 text-white text-xs font-medium transition cursor-pointer disabled:opacity-30"
              title="Push local version to network share"
            >
              <ArrowUpToLine class="w-3 h-3 text-[#BE02F8]" />
              <span>Push</span>
            </button>
          </div>
        </div>

        <!-- Accordion Body (Expanded) -->
        <div v-if="expandedFiles.has(file.relativePath)" class="p-4 bg-[#12222b]">
          <!-- Sub-toolbar: Reveal All + Add Variable Button -->
          <div class="flex items-center justify-between mb-3 text-xs">
            <span class="text-[#bedae5]/60 font-mono text-[11px]">
              📁 / {{ file.relativePath }}
            </span>

            <div class="flex items-center gap-2">
              <button
                @click="toggleRevealAll(file.relativePath)"
                class="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#182d38] border border-[#274758] hover:bg-[#1f3947] text-[#bedae5] text-xs font-medium transition cursor-pointer"
              >
                <component :is="revealAllFiles.has(file.relativePath) ? EyeOff : Eye" class="w-3.5 h-3.5 text-[#3F32F1]" />
                <span>{{ revealAllFiles.has(file.relativePath) ? 'Hide All' : 'Reveal All' }}</span>
              </button>

              <button
                @click="openAddVar(file.relativePath)"
                class="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-gradient-to-r from-[#3F32F1] to-[#BE02F8] hover:opacity-95 text-white text-xs font-semibold transition cursor-pointer shadow-xs"
              >
                <Plus class="w-3.5 h-3.5" />
                <span>+ Add Variable</span>
              </button>
            </div>
          </div>

          <!-- Inline Add Variable Form (if triggered) -->
          <div
            v-if="addVarForms[file.relativePath]?.show"
            class="mb-3 p-3 bg-[#182d38] border border-[#3F32F1]/50 rounded-lg flex items-center gap-3 animate-in fade-in duration-100"
          >
            <div class="flex-1">
              <input
                v-model="addVarForms[file.relativePath].key"
                type="text"
                placeholder="VARIABLE_NAME"
                class="w-full bg-[#0e1b22] border border-[#274758] rounded px-3 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-[#3F32F1]"
                @keyup.enter="handleAddVariable(file.relativePath)"
              />
            </div>
            <div class="flex-1">
              <input
                v-model="addVarForms[file.relativePath].value"
                type="text"
                placeholder="Secret value"
                class="w-full bg-[#0e1b22] border border-[#274758] rounded px-3 py-1.5 text-xs text-white font-mono focus:outline-none focus:border-[#3F32F1]"
                @keyup.enter="handleAddVariable(file.relativePath)"
              />
            </div>
            <div class="flex items-center gap-1.5">
              <button
                @click="handleAddVariable(file.relativePath)"
                :disabled="!addVarForms[file.relativePath].key.trim()"
                class="px-3 py-1.5 rounded bg-gradient-to-r from-[#3F32F1] to-[#BE02F8] text-white text-xs font-semibold transition cursor-pointer disabled:opacity-40"
              >
                Save
              </button>
              <button
                @click="cancelAddVar(file.relativePath)"
                class="p-1.5 rounded hover:bg-[#1f3947] text-[#bedae5]/60 hover:text-white transition cursor-pointer"
              >
                <X class="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <!-- Secrets Table -->
          <div class="border border-[#274758] rounded-lg overflow-hidden bg-[#182d38]">
            <table class="w-full text-left border-collapse text-xs">
              <thead>
                <tr class="border-b border-[#274758] bg-[#142630] text-[#bedae5]/80 font-medium">
                  <th class="py-2 px-3 w-10 text-center">
                    <input type="checkbox" class="rounded accent-[#3F32F1]" />
                  </th>
                  <th class="py-2 px-3 w-2/5">Name</th>
                  <th class="py-2 px-3">Value</th>
                  <th class="py-2 px-3 w-28 text-center">Status</th>
                  <th class="py-2 px-3 w-16 text-right">Delete</th>
                </tr>
              </thead>

              <tbody class="divide-y divide-[#274758]/50">
                <tr
                  v-for="secret in getFilteredSecrets(file.relativePath)"
                  :key="secret.key"
                  class="hover:bg-[#1f3947]/70 transition group font-mono"
                >
                  <!-- Checkbox -->
                  <td class="py-2 px-3 text-center">
                    <input type="checkbox" class="rounded accent-[#3F32F1]" />
                  </td>

                  <!-- Variable Name -->
                  <td class="py-2 px-3">
                    <div class="flex items-center gap-2">
                      <KeyRound class="w-3.5 h-3.5 text-[#3F32F1] shrink-0" />
                      <span class="font-bold text-white tracking-tight select-text">{{ secret.key }}</span>
                    </div>
                  </td>

                  <!-- Value (Masked or Revealed) -->
                  <td class="py-2 px-3 select-text">
                    <div class="flex items-center justify-between gap-2 max-w-xl">
                      <span
                        v-if="isRevealed(file.relativePath, secret.key)"
                        class="font-mono text-white break-all select-text"
                      >
                        {{ secret.localValue ?? secret.remoteValue ?? '' }}
                      </span>
                      <span
                        v-else
                        class="font-mono text-[#bedae5]/40 tracking-widest select-none"
                      >
                        ••••••••••••••••••••
                      </span>

                      <!-- Hover Actions (Reveal / Copy) -->
                      <div class="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition shrink-0">
                        <button
                          @click="toggleReveal(file.relativePath, secret.key)"
                          class="p-1 rounded hover:bg-[#284859] text-[#bedae5]/70 hover:text-white transition cursor-pointer"
                          :title="isRevealed(file.relativePath, secret.key) ? 'Hide' : 'Reveal'"
                        >
                          <component :is="isRevealed(file.relativePath, secret.key) ? EyeOff : Eye" class="w-3.5 h-3.5" />
                        </button>

                        <button
                          @click="copyValue(`${file.relativePath}:${secret.key}`, secret.localValue ?? secret.remoteValue)"
                          class="p-1 rounded hover:bg-[#284859] text-[#bedae5]/70 hover:text-white transition cursor-pointer"
                          title="Copy value"
                        >
                          <component
                            :is="copiedKey === `${file.relativePath}:${secret.key}` ? Check : Copy"
                            class="w-3.5 h-3.5"
                            :class="{ 'text-[#05E560]': copiedKey === `${file.relativePath}:${secret.key}` }"
                          />
                        </button>
                      </div>
                    </div>
                  </td>

                  <!-- Sync Status Badge -->
                  <td class="py-2 px-3 text-center">
                    <span
                      v-if="secret.status === 'IN_SYNC'"
                      class="inline-flex items-center gap-1 text-[10px] font-sans font-medium text-[#05E560]"
                    >
                      <span class="w-1.5 h-1.5 rounded-full bg-[#05E560]"></span>
                      In Sync
                    </span>
                    <span
                      v-else-if="secret.status === 'DIFFERS'"
                      class="inline-flex items-center gap-1 text-[10px] font-sans font-medium text-[#BE02F8]"
                      title="Value differs from network share"
                    >
                      <span class="w-1.5 h-1.5 rounded-full bg-[#BE02F8]"></span>
                      Differs
                    </span>
                    <span
                      v-else-if="secret.status === 'LOCAL_ONLY'"
                      class="inline-flex items-center gap-1 text-[10px] font-sans font-medium text-[#3F32F1]"
                      title="Exists locally only"
                    >
                      <span class="w-1.5 h-1.5 rounded-full bg-[#3F32F1]"></span>
                      Local
                    </span>
                    <span
                      v-else-if="secret.status === 'REMOTE_ONLY'"
                      class="inline-flex items-center gap-1 text-[10px] font-sans font-medium text-[#BEDAE5]"
                      title="Exists on server share only"
                    >
                      <span class="w-1.5 h-1.5 rounded-full bg-[#BEDAE5]"></span>
                      Server
                    </span>
                  </td>

                  <!-- Delete Action -->
                  <td class="py-2 px-3 text-right">
                    <button
                      @click="handleRemoveVariable(file.relativePath, secret.key)"
                      class="p-1 rounded hover:bg-rose-950/60 text-[#bedae5]/40 hover:text-rose-400 transition cursor-pointer"
                      title="Remove variable from local file"
                    >
                      <Trash2 class="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>

                <!-- Empty variables placeholder -->
                <tr v-if="getFilteredSecrets(file.relativePath).length === 0">
                  <td colspan="5" class="py-4 text-center text-[#bedae5]/50 italic font-mono text-xs">
                    No variables defined in this file. Click "+ Add Variable" above to add one.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  </main>
</template>
