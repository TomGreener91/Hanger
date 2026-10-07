<script setup lang="ts">
import { ref, computed } from 'vue'
import { X, Folder, CheckCircle2, ArrowRight } from 'lucide-vue-next'
import { apiService } from '../services/api'
import { showError } from '../utils/notify'
import type { ProjectEntry, ProjectManifest } from '../types'

const props = defineProps<{
  networkRoot: string
  existingIds: string[]
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'project-added', project: ProjectEntry): void
}>()

const localPath = ref('')
const projectName = ref('')
const remoteFolder = ref('')
const patterns = ref('**/.env*\napi/local.settings.json\nconfig/serversettings*')
const detectedManifest = ref<ProjectManifest | null>(null)
const isChecking = ref(false)
const isSaving = ref(false)

const projectId = computed(() => projectName.value.trim().toLowerCase().replace(/\s+/g, '-'))
const duplicateId = computed(() => props.existingIds.includes(projectId.value))

async function handleBrowse() {
  const dir = await apiService.selectDirectory()
  if (dir) {
    localPath.value = dir
    await handlePathChange()
  }
}

async function handlePathChange() {
  if (!localPath.value) return
  isChecking.value = true
  try {
    const manifest = await apiService.detectProjectConfig(localPath.value)
    detectedManifest.value = manifest
    if (manifest) {
      projectName.value = manifest.projectId
      remoteFolder.value = manifest.remoteFolder
      patterns.value = (manifest.files ?? []).map((f) => f.pattern).join('\n')
    } else {
      // A new folder always gets its own defaults, never the previous folder's names
      const defaultName = localPath.value.split(/[\\/]/).filter(Boolean).pop() || 'new-project'
      projectName.value = defaultName
      remoteFolder.value = defaultName
    }
  } catch (err) {
    showError(err, 'Could not read .envsync.json')
  } finally {
    isChecking.value = false
  }
}

async function handleSave() {
  if (!localPath.value || !projectName.value.trim() || duplicateId.value) return

  // Keep descriptions, excludes and any other fields from an existing manifest
  const existing = detectedManifest.value
  const descriptions = new Map((existing?.files ?? []).map((f) => [f.pattern, f.description]))
  const manifest: ProjectManifest = {
    ...existing,
    projectId: projectId.value,
    remoteFolder: remoteFolder.value.trim() || projectId.value,
    files: patterns.value
      .split('\n')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((pattern) => (descriptions.get(pattern) ? { pattern, description: descriptions.get(pattern) } : { pattern })),
    exclude: existing?.exclude ?? ['**/.env.example', '**/.envsync.json', '**/node_modules/**', '**/.git/**']
  }

  isSaving.value = true
  try {
    // Don't touch a committed manifest unless something actually changed
    if (JSON.stringify(manifest) !== JSON.stringify(existing)) {
      await apiService.saveProjectManifest(localPath.value, manifest)
    }
    emit('project-added', {
      id: manifest.projectId,
      name: projectName.value.trim(),
      localPath: localPath.value,
      remoteFolder: manifest.remoteFolder
    })
  } catch (err) {
    showError(err, 'Could not register project')
  } finally {
    isSaving.value = false
  }
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4">
    <div class="w-full max-w-lg bg-[#182d38] border border-[#274758] rounded-xl shadow-2xl overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150">
      <!-- Header -->
      <div class="px-5 py-4 border-b border-[#274758] flex items-center justify-between bg-[#12222b]">
        <div>
          <h3 class="text-sm font-semibold text-white">Add Project to Secrets Management</h3>
          <p class="text-xs text-[#bedae5]/70">Link a local codebase with your on-prem network share</p>
        </div>
        <button @click="emit('close')" class="p-1 rounded-lg text-[#bedae5]/70 hover:text-white hover:bg-[#284859] transition cursor-pointer">
          <X class="w-4 h-4" />
        </button>
      </div>

      <!-- Form Body -->
      <div class="p-5 space-y-4">
        <!-- Local Path -->
        <div>
          <label class="block text-xs font-medium text-[#bedae5] mb-1">Local Repository Path</label>
          <div class="flex gap-2">
            <input
              v-model="localPath"
              @change="handlePathChange"
              type="text"
              placeholder="e.g. D:\Web\10636014417_DARTEngagement"
              class="flex-1 bg-[#0e1b22] border border-[#274758] rounded-lg px-3 py-2 text-xs text-white placeholder-[#bedae5]/40 focus:outline-none focus:border-[#3F32F1] focus:ring-1 focus:ring-[#3F32F1] font-mono"
            />
            <button
              @click="handleBrowse"
              class="px-3 py-2 bg-[#12222b] hover:bg-[#284859] border border-[#274758] text-white text-xs rounded-lg flex items-center gap-1.5 transition cursor-pointer font-medium"
            >
              <Folder class="w-3.5 h-3.5 text-[#3F32F1]" />
              <span>Browse</span>
            </button>
          </div>
        </div>

        <!-- Manifest Detected Banner -->
        <div v-if="detectedManifest" class="p-3 rounded-lg bg-[#3F32F1]/15 border border-[#3F32F1]/30 flex items-start gap-2.5">
          <CheckCircle2 class="w-4 h-4 text-[#05E560] shrink-0 mt-0.5" />
          <div class="text-xs text-[#bedae5]">
            <span class="font-semibold text-white">.envsync.json detected!</span> Configurations pre-filled from repository manifest.
          </div>
        </div>

        <!-- Project Display Name -->
        <div>
          <label class="block text-xs font-medium text-[#bedae5] mb-1">Project Display Name</label>
          <input
            v-model="projectName"
            type="text"
            placeholder="DARTEngagement"
            class="w-full bg-[#0e1b22] border border-[#274758] rounded-lg px-3 py-2 text-xs text-white placeholder-[#bedae5]/40 focus:outline-none focus:border-[#3F32F1]"
          />
          <p v-if="duplicateId" class="text-[11px] text-rose-300 mt-1">
            A project with id "{{ projectId }}" is already registered. Choose a different name.
          </p>
        </div>

        <!-- Remote Subfolder -->
        <div>
          <label class="block text-xs font-medium text-[#bedae5] mb-1">Network Subfolder Name</label>
          <div class="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#0e1b22] border border-[#274758] text-xs text-[#bedae5] font-mono">
            <span class="text-[#bedae5]/50 truncate">{{ networkRoot }}\</span>
            <input
              v-model="remoteFolder"
              type="text"
              placeholder="10636014417_DARTEngagement"
              class="bg-transparent text-[#05E560] font-mono focus:outline-none flex-1"
            />
          </div>
        </div>

        <!-- Tracked Patterns -->
        <div>
          <label class="block text-xs font-medium text-[#bedae5] mb-1">Tracked File Patterns (.env, .json)</label>
          <textarea
            v-model="patterns"
            rows="3"
            class="w-full bg-[#0e1b22] border border-[#274758] rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-[#3F32F1]"
            placeholder="**/.env*"
          ></textarea>
        </div>
      </div>

      <!-- Footer -->
      <div class="px-5 py-3 border-t border-[#274758] bg-[#12222b] flex items-center justify-end gap-2">
        <button
          @click="emit('close')"
          class="px-3.5 py-1.5 rounded-lg border border-[#274758] hover:bg-[#182d38] text-[#bedae5] text-xs font-medium transition cursor-pointer"
        >
          Cancel
        </button>
        <button
          @click="handleSave"
          :disabled="!localPath || !projectName.trim() || duplicateId || isChecking || isSaving"
          class="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-gradient-to-r from-[#3F32F1] to-[#BE02F8] hover:opacity-95 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50 shadow-md shadow-[#3F32F1]/30"
        >
          <span>Register Project</span>
          <ArrowRight class="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  </div>
</template>
