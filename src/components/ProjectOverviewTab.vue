<script setup lang="ts">
import { ref, onMounted } from 'vue'
import {
  Code,
  Terminal,
  FolderOpen,
  Share2,
  GitBranch,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Plus,
  Trash2,
  RefreshCw,
  Globe,
  LayoutDashboard
} from 'lucide-vue-next'
import { apiService } from '../services/api'
import type { ProjectEntry, GitStatus, ProjectLink } from '../types'

const props = defineProps<{
  project: ProjectEntry
  globalNetworkRoot: string
}>()

const gitStatus = ref<GitStatus>({
  branch: 'loading...',
  isClean: true,
  modifiedCount: 0
})
const isLoadingGit = ref(false)
const links = ref<ProjectLink[]>([])
const showAddLinkModal = ref(false)
const newLinkTitle = ref('')
const newLinkUrl = ref('')
const newLinkCategory = ref('')
const isLaunching = ref<string | null>(null)

async function loadGitStatus() {
  isLoadingGit.value = true
  try {
    gitStatus.value = await apiService.getGitStatus(props.project.localPath)
  } catch (err) {
    console.error('Failed to get git status:', err)
  } finally {
    isLoadingGit.value = false
  }
}

async function loadProjectLinks() {
  try {
    const manifest = await apiService.getManifest(props.project.localPath)
    if (manifest && manifest.links) {
      links.value = manifest.links
    } else {
      links.value = []
    }
  } catch (err) {
    console.error('Failed to load project manifest links:', err)
  }
}

async function handleLaunchWebStorm() {
  isLaunching.value = 'webstorm'
  try {
    await apiService.openWebStorm(props.project.localPath)
  } finally {
    setTimeout(() => {
      isLaunching.value = null
    }, 1500)
  }
}

async function handleLaunchTerminal() {
  isLaunching.value = 'terminal'
  try {
    await apiService.openTerminal(props.project.localPath)
  } finally {
    setTimeout(() => {
      isLaunching.value = null
    }, 1500)
  }
}

async function handleOpenLocalFolder() {
  await apiService.openPath(props.project.localPath)
}

async function handleOpenRemoteShare() {
  const remoteFolder = props.project.remoteFolder || props.project.id
  const fullRemote = `${props.globalNetworkRoot}\\${remoteFolder}`
  await apiService.openPath(fullRemote)
}

async function handleOpenUrl(url: string) {
  let target = url.trim()
  if (!/^https?:\/\//i.test(target)) {
    target = `https://${target}`
  }
  await apiService.openUrl(target)
}

async function handleAddLink() {
  if (!newLinkTitle.value || !newLinkUrl.value) return
  let url = newLinkUrl.value.trim()
  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`
  }

  const newLink: ProjectLink = {
    id: `link_${Date.now()}`,
    title: newLinkTitle.value.trim(),
    url,
    category: newLinkCategory.value.trim() || undefined
  }

  links.value.push(newLink)
  await apiService.saveLinks(props.project.id, links.value)

  newLinkTitle.value = ''
  newLinkUrl.value = ''
  newLinkCategory.value = ''
  showAddLinkModal.value = false
}

async function handleDeleteLink(id: string) {
  links.value = links.value.filter((l) => l.id !== id)
  await apiService.saveLinks(props.project.id, links.value)
}

onMounted(() => {
  loadGitStatus()
  loadProjectLinks()
})
</script>

<template>
  <div class="flex-1 flex flex-col overflow-hidden bg-[#0e1b22] text-[#bedae5]">
    <!-- Top Header -->
    <div class="p-6 border-b border-[#274758] flex items-center justify-between shrink-0">
      <div>
        <div class="flex items-center gap-2">
          <LayoutDashboard class="w-5 h-5 text-[#3F32F1]" />
          <h2 class="text-lg font-bold text-white tracking-wide">Project Overview</h2>
          <span class="px-2 py-0.5 rounded text-[11px] font-mono bg-[#182d38] border border-[#274758] text-[#bedae5]">
            {{ project.id }}
          </span>
        </div>
        <p class="text-xs text-[#bedae5]/70 mt-1">
          {{ project.name }} &bull; Local: {{ project.localPath }}
        </p>
      </div>

      <!-- Quick Status Refresh -->
      <button
        @click="loadGitStatus"
        class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#274758] bg-[#182d38] hover:bg-[#274758]/50 text-xs text-[#bedae5] hover:text-white transition cursor-pointer"
        :title="'Refresh Git status'"
      >
        <RefreshCw class="w-3.5 h-3.5 text-[#3F32F1]" :class="{ 'animate-spin': isLoadingGit }" />
        <span>Refresh Status</span>
      </button>
    </div>

    <!-- Main Content Body -->
    <div class="flex-1 overflow-y-auto p-6 space-y-6">
      <!-- Quick Launchpad Section -->
      <div class="space-y-3">
      <h2 class="text-xs font-semibold uppercase tracking-wider text-[#bedae5]/60">Launchpad</h2>
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        <!-- Open in WebStorm -->
        <button
          @click="handleLaunchWebStorm"
          class="flex items-center gap-3 p-3.5 rounded-xl bg-gradient-to-r from-[#3F32F1]/20 to-[#BE02F8]/20 border border-[#3F32F1]/50 hover:border-[#BE02F8] hover:brightness-110 transition cursor-pointer text-left group"
        >
          <div class="w-10 h-10 rounded-lg bg-gradient-to-tr from-[#3F32F1] to-[#BE02F8] flex items-center justify-center text-white shrink-0 shadow-sm">
            <Code class="w-5 h-5" />
          </div>
          <div class="truncate">
            <div class="text-sm font-semibold text-white group-hover:text-white">Open WebStorm</div>
            <div class="text-[11px] text-[#bedae5]/70 truncate">Launch in JetBrains IDE</div>
          </div>
        </button>

        <!-- Open Terminal -->
        <button
          @click="handleLaunchTerminal"
          class="flex items-center gap-3 p-3.5 rounded-xl bg-[#182d38] border border-[#274758] hover:border-[#3F32F1] transition cursor-pointer text-left group"
        >
          <div class="w-10 h-10 rounded-lg bg-[#0e1b22] border border-[#274758] flex items-center justify-center text-[#3F32F1] shrink-0">
            <Terminal class="w-5 h-5" />
          </div>
          <div class="truncate">
            <div class="text-sm font-semibold text-white group-hover:text-white">Open Terminal</div>
            <div class="text-[11px] text-[#bedae5]/70 truncate">PowerShell in project root</div>
          </div>
        </button>

        <!-- Open Local Folder -->
        <button
          @click="handleOpenLocalFolder"
          class="flex items-center gap-3 p-3.5 rounded-xl bg-[#182d38] border border-[#274758] hover:border-[#3F32F1] transition cursor-pointer text-left group"
        >
          <div class="w-10 h-10 rounded-lg bg-[#0e1b22] border border-[#274758] flex items-center justify-center text-[#bedae5] shrink-0">
            <FolderOpen class="w-5 h-5 text-[#bedae5]" />
          </div>
          <div class="truncate">
            <div class="text-sm font-semibold text-white group-hover:text-white">Local Explorer</div>
            <div class="text-[11px] text-[#bedae5]/70 truncate">{{ project.localPath }}</div>
          </div>
        </button>

        <!-- Open Remote Network Share -->
        <button
          @click="handleOpenRemoteShare"
          class="flex items-center gap-3 p-3.5 rounded-xl bg-[#182d38] border border-[#274758] hover:border-[#BE02F8] transition cursor-pointer text-left group"
        >
          <div class="w-10 h-10 rounded-lg bg-[#0e1b22] border border-[#274758] flex items-center justify-center text-[#BE02F8] shrink-0">
            <Share2 class="w-5 h-5 text-[#BE02F8]" />
          </div>
          <div class="truncate">
            <div class="text-sm font-semibold text-white group-hover:text-white">Remote Share</div>
            <div class="text-[11px] text-[#bedae5]/70 truncate">O:\ Environment storage</div>
          </div>
        </button>
      </div>
    </div>

    <!-- Git & Repository Status Card -->
    <div class="bg-[#182d38] border border-[#274758] rounded-xl p-4 space-y-3">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2">
          <GitBranch class="w-4 h-4 text-[#3F32F1]" />
          <span class="text-xs font-semibold uppercase tracking-wider text-white">Git Repository Status</span>
        </div>
        <div class="flex items-center gap-2">
          <span
            v-if="gitStatus.isClean"
            class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#05e560]/10 text-[#05e560] border border-[#05e560]/30"
          >
            <CheckCircle2 class="w-3.5 h-3.5" />
            <span>Working tree clean</span>
          </span>
          <span
            v-else
            class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#BE02F8]/10 text-[#BE02F8] border border-[#BE02F8]/30"
          >
            <AlertCircle class="w-3.5 h-3.5" />
            <span>{{ gitStatus.modifiedCount }} uncommitted file{{ gitStatus.modifiedCount === 1 ? '' : 's' }}</span>
          </span>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#274758]/60 text-xs">
        <div class="flex items-center justify-between bg-[#0e1b22] px-3 py-2 rounded-lg border border-[#274758]/50">
          <span class="text-[#bedae5]/70">Current Branch</span>
          <span class="font-mono font-medium text-white">{{ gitStatus.branch }}</span>
        </div>
        <div class="flex items-center justify-between bg-[#0e1b22] px-3 py-2 rounded-lg border border-[#274758]/50">
          <span class="text-[#bedae5]/70">Local Repository Path</span>
          <span class="font-mono text-[#bedae5] truncate max-w-[200px]" :title="project.localPath">
            {{ project.localPath }}
          </span>
        </div>
      </div>
    </div>

    <!-- Curated Links Hub -->
    <div class="bg-[#182d38] border border-[#274758] rounded-xl p-4 space-y-4">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2">
          <Globe class="w-4 h-4 text-[#3F32F1]" />
          <span class="text-xs font-semibold uppercase tracking-wider text-white">Project Bookmarks & Resources</span>
        </div>
        <button
          @click="showAddLinkModal = true"
          class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-[#3F32F1] hover:bg-[#3F32F1]/80 text-white transition cursor-pointer shadow-xs"
        >
          <Plus class="w-3.5 h-3.5" />
          <span>Add Link</span>
        </button>
      </div>

      <!-- Links Grid -->
      <div v-if="links.length > 0" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        <div
          v-for="link in links"
          :key="link.id"
          class="group flex items-center justify-between p-3 rounded-lg bg-[#0e1b22] border border-[#274758] hover:border-[#3F32F1] transition"
        >
          <button
            @click="handleOpenUrl(link.url)"
            class="flex items-center gap-2.5 text-left flex-1 min-w-0 cursor-pointer"
          >
            <div class="w-7 h-7 rounded bg-[#182d38] border border-[#274758] flex items-center justify-center shrink-0 text-[#3F32F1]">
              <ExternalLink class="w-3.5 h-3.5" />
            </div>
            <div class="min-w-0">
              <div class="text-xs font-medium text-white truncate group-hover:text-[#bedae5]">
                {{ link.title }}
              </div>
              <div class="text-[10px] text-[#bedae5]/50 truncate font-mono">
                {{ link.url }}
              </div>
            </div>
          </button>

          <button
            @click.stop="handleDeleteLink(link.id)"
            class="p-1 rounded text-[#bedae5]/40 hover:text-red-400 hover:bg-red-500/10 transition cursor-pointer opacity-0 group-hover:opacity-100"
            title="Remove link"
          >
            <Trash2 class="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <!-- Empty Links State -->
      <div v-else class="text-center py-6 border border-dashed border-[#274758] rounded-lg">
        <p class="text-xs text-[#bedae5]/60">No quick links saved for this project yet.</p>
        <p class="text-[11px] text-[#bedae5]/40 mt-1">
          Add team bookmarks such as Figma specs, Azure DevOps boards, Jira, or documentation URLs.
        </p>
      </div>
    </div>
    </div>

    <!-- Add Link Modal -->
    <div
      v-if="showAddLinkModal"
      class="fixed inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 z-50 select-none"
    >
      <div class="bg-[#182d38] border border-[#274758] rounded-xl w-full max-w-md p-5 space-y-4 shadow-xl">
        <h3 class="text-sm font-bold text-white">Add Project Link</h3>

        <div class="space-y-3 text-xs">
          <div>
            <label class="block text-[#bedae5]/70 mb-1">Title</label>
            <input
              v-model="newLinkTitle"
              type="text"
              placeholder="e.g. Figma Design Specs"
              class="w-full px-3 py-2 rounded-lg bg-[#0e1b22] border border-[#274758] text-white focus:outline-none focus:border-[#3F32F1]"
            />
          </div>

          <div>
            <label class="block text-[#bedae5]/70 mb-1">URL</label>
            <input
              v-model="newLinkUrl"
              type="text"
              placeholder="https://..."
              class="w-full px-3 py-2 rounded-lg bg-[#0e1b22] border border-[#274758] text-white focus:outline-none focus:border-[#3F32F1]"
            />
          </div>

          <div>
            <label class="block text-[#bedae5]/70 mb-1">Category (Optional)</label>
            <input
              v-model="newLinkCategory"
              type="text"
              placeholder="e.g. Design, Boards, Wiki"
              class="w-full px-3 py-2 rounded-lg bg-[#0e1b22] border border-[#274758] text-white focus:outline-none focus:border-[#3F32F1]"
            />
          </div>
        </div>

        <div class="flex items-center justify-end gap-2 pt-2 border-t border-[#274758]">
          <button
            @click="showAddLinkModal = false"
            class="px-3 py-1.5 rounded-lg border border-[#274758] text-xs text-[#bedae5] hover:text-white hover:bg-[#274758]/50 transition cursor-pointer"
          >
            Cancel
          </button>
          <button
            @click="handleAddLink"
            :disabled="!newLinkTitle || !newLinkUrl"
            class="px-4 py-1.5 rounded-lg bg-[#3F32F1] hover:bg-[#3F32F1]/80 disabled:opacity-40 text-xs font-semibold text-white transition cursor-pointer shadow-xs"
          >
            Save Link
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
