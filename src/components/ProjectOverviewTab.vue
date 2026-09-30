<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import {
  Code,
  Terminal,
  FolderOpen,
  Share2,
  GitBranch,
  CheckCircle2,
  AlertCircle,
  Plus,
  Trash2,
  Pencil,
  RefreshCw,
  Globe,
  LayoutDashboard,
  ArrowDownToLine,
  ArrowUpToLine
} from 'lucide-vue-next'
import BookmarkIcon from './BookmarkIcon.vue'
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
const editingLinkId = ref<string | null>(null)
const newLinkTitle = ref('')
const newLinkUrl = ref('')
const newLinkCategory = ref('')
const isLaunching = ref<string | null>(null)
const isServerSynced = ref(false)
const isSyncingLinks = ref(false)

const suggestedCategories = [
  'Design & Specs',
  'DevOps & Boards',
  'Documentation',
  'Environments',
  'Repositories'
]

const groupedLinks = computed(() => {
  const groups: Record<string, ProjectLink[]> = {}
  for (const link of links.value) {
    const category = link.category && link.category.trim() ? link.category.trim() : 'General'
    if (!groups[category]) {
      groups[category] = []
    }
    groups[category].push(link)
  }

  return Object.entries(groups)
    .sort(([a], [b]) => {
      if (a === 'General') return 1
      if (b === 'General') return -1
      return a.localeCompare(b)
    })
    .map(([name, items]) => ({
      name,
      items
    }))
})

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
  isSyncingLinks.value = true
  try {
    const res = await apiService.getProjectLinks(props.project.id, props.project.localPath)
    links.value = res.links
    isServerSynced.value = res.serverSynced
  } catch (err) {
    console.error('Failed to load project links:', err)
    links.value = []
    isServerSynced.value = false
  } finally {
    isSyncingLinks.value = false
  }
}

const syncNotice = ref<{ text: string; type: 'success' | 'error' } | null>(null)

function setNotice(text: string, type: 'success' | 'error' = 'success') {
  syncNotice.value = { text, type }
  setTimeout(() => {
    if (syncNotice.value?.text === text) syncNotice.value = null
  }, 4000)
}

async function handlePullProject() {
  isSyncingLinks.value = true
  try {
    const res = await apiService.pullPortal(props.project.id)
    if (res.success && res.portalData) {
      links.value = res.portalData.links || []
      isServerSynced.value = true
      setNotice(`Pulled ${links.value.length} bookmark${links.value.length === 1 ? '' : 's'} from server portal.json`)
    } else {
      setNotice(res.error || 'Failed to pull portal.json from server', 'error')
    }
  } catch (err: any) {
    setNotice(err?.message || 'Pull failed', 'error')
  } finally {
    isSyncingLinks.value = false
  }
}

async function handlePushProject() {
  isSyncingLinks.value = true
  try {
    const res = await apiService.pushPortal(props.project.id, { links: links.value })
    if (res.success) {
      if (res.portalData && Array.isArray(res.portalData.links)) {
        links.value = res.portalData.links
      }
      isServerSynced.value = true
      setNotice(`Pushed & merged ${links.value.length} bookmark${links.value.length === 1 ? '' : 's'} with server portal.json`)
    } else {
      setNotice(res.error || 'Failed to push portal.json to server', 'error')
    }
  } catch (err: any) {
    setNotice(err?.message || 'Push failed', 'error')
  } finally {
    isSyncingLinks.value = false
  }
}

async function handleRefreshAll() {
  await Promise.all([loadGitStatus(), loadProjectLinks()])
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

function openAddLinkModal() {
  editingLinkId.value = null
  newLinkTitle.value = ''
  newLinkUrl.value = ''
  newLinkCategory.value = ''
  showAddLinkModal.value = true
}

function openEditLinkModal(link: ProjectLink) {
  editingLinkId.value = link.id
  newLinkTitle.value = link.title
  newLinkUrl.value = link.url
  newLinkCategory.value = link.category || ''
  showAddLinkModal.value = true
}

async function handleSaveLink() {
  if (!newLinkTitle.value || !newLinkUrl.value) return
  let url = newLinkUrl.value.trim()
  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`
  }

  const category = newLinkCategory.value.trim() || undefined

  if (editingLinkId.value) {
    const idx = links.value.findIndex((l) => l.id === editingLinkId.value)
    if (idx !== -1) {
      links.value[idx] = {
        ...links.value[idx],
        title: newLinkTitle.value.trim(),
        url,
        category,
        updatedAt: new Date().toISOString()
      }
    }
  } else {
    const newLink: ProjectLink = {
      id: `link_${Date.now()}`,
      title: newLinkTitle.value.trim(),
      url,
      category,
      updatedAt: new Date().toISOString()
    }
    links.value.push(newLink)
  }

  isSyncingLinks.value = true
  try {
    const res = await apiService.saveLinks(props.project.id, links.value)
    isServerSynced.value = res.serverSynced
  } finally {
    isSyncingLinks.value = false
  }

  newLinkTitle.value = ''
  newLinkUrl.value = ''
  newLinkCategory.value = ''
  editingLinkId.value = null
  showAddLinkModal.value = false
}

async function handleDeleteLink(id: string) {
  links.value = links.value.filter((l) => l.id !== id)
  isSyncingLinks.value = true
  try {
    const res = await apiService.saveLinks(props.project.id, links.value)
    isServerSynced.value = res.serverSynced
  } finally {
    isSyncingLinks.value = false
  }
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
        </div>
        <p class="text-xs text-[#bedae5]/70 mt-1 font-mono">
          {{ project.localPath }} &bull; \{{ project.remoteFolder || project.id }}
        </p>
      </div>

      <!-- Explicit Project Sync Controls -->
      <div class="flex items-center gap-2">
        <button
          @click="handleRefreshAll"
          :disabled="isSyncingLinks"
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#274758] bg-[#182d38] hover:bg-[#274758]/50 text-xs text-[#bedae5] hover:text-white transition cursor-pointer disabled:opacity-50"
          title="Refresh Git status and reload portal bookmarks"
        >
          <RefreshCw class="w-3.5 h-3.5 text-[#3F32F1]" :class="{ 'animate-spin': isSyncingLinks || isLoadingGit }" />
          <span>Refresh</span>
        </button>

        <button
          @click="handlePullProject"
          :disabled="isSyncingLinks"
          class="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#182d38] hover:bg-[#1f3947] border border-[#274758] text-[#bedae5] text-xs font-medium transition cursor-pointer disabled:opacity-50"
          title="Pull shared project data from server portal.json"
        >
          <ArrowDownToLine class="w-3.5 h-3.5 text-[#BEDAE5]" />
          <span>Pull Project</span>
        </button>

        <button
          @click="handlePushProject"
          :disabled="isSyncingLinks"
          class="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#3F32F1] to-[#BE02F8] hover:opacity-95 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50 shadow-md shadow-[#3F32F1]/30"
          title="Push project bookmarks to server portal.json"
        >
          <ArrowUpToLine class="w-3.5 h-3.5" />
          <span>Push Project</span>
        </button>
      </div>
    </div>

    <!-- Sync Notice Banner -->
    <div
      v-if="syncNotice"
      class="px-6 py-2 text-xs flex items-center justify-between border-b"
      :class="syncNotice.type === 'error' ? 'bg-[#BE02F8]/10 border-[#BE02F8]/30 text-white' : 'bg-[#05e560]/10 border-[#05e560]/30 text-[#05e560]'"
    >
      <div class="flex items-center gap-2">
        <component :is="syncNotice.type === 'error' ? AlertCircle : CheckCircle2" class="w-3.5 h-3.5" />
        <span class="font-medium">{{ syncNotice.text }}</span>
      </div>
      <button @click="syncNotice = null" class="text-xs hover:text-white cursor-pointer opacity-70 hover:opacity-100">&times;</button>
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
    <div class="bg-[#182d38] border border-[#274758] rounded-xl p-5 space-y-5">
      <div class="flex items-center justify-between border-b border-[#274758]/60 pb-3">
        <div class="flex items-center gap-2.5">
          <Globe class="w-4 h-4 text-[#3F32F1]" />
          <span class="text-xs font-semibold uppercase tracking-wider text-white">Project Bookmarks & Resources</span>
          <span v-if="links.length > 0" class="text-[11px] px-2 py-0.2 rounded-full bg-[#0e1b22] border border-[#274758] text-[#bedae5]/60 font-mono">
            {{ links.length }}
          </span>
          <span
            v-if="isSyncingLinks"
            class="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-[#3F32F1]/10 text-[#3F32F1] border border-[#3F32F1]/30 font-medium"
          >
            <RefreshCw class="w-3 h-3 animate-spin" />
            <span>Syncing...</span>
          </span>
          <span
            v-else-if="isServerSynced"
            class="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-[#05e560]/10 text-[#05e560] border border-[#05e560]/30 font-medium"
            title="Bookmarks are synchronized with remote portal.json"
          >
            <CheckCircle2 class="w-3 h-3" />
            <span>portal.json synced</span>
          </span>
          <span
            v-else-if="links.length > 0"
            class="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-[#BE02F8]/10 text-[#BE02F8] border border-[#BE02F8]/30 font-medium"
            title="Local changes have not been pushed to server"
          >
            <AlertCircle class="w-3 h-3" />
            <span>Local changes</span>
          </span>
        </div>
        <div class="flex items-center gap-2">
          <button
            @click="handlePullProject"
            :disabled="isSyncingLinks"
            class="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0e1b22] border border-[#274758] hover:bg-[#182d38] text-[#BEDAE5] text-xs font-medium transition cursor-pointer disabled:opacity-30"
            title="Pull portal.json from server"
          >
            <ArrowDownToLine class="w-3 h-3" />
            <span>Pull</span>
          </button>
          <button
            @click="handlePushProject"
            :disabled="isSyncingLinks"
            class="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#3F32F1]/20 border border-[#3F32F1]/50 hover:bg-[#3F32F1]/30 text-white text-xs font-medium transition cursor-pointer disabled:opacity-30"
            title="Push portal.json to server"
          >
            <ArrowUpToLine class="w-3 h-3 text-[#BE02F8]" />
            <span>Push</span>
          </button>
          <button
            @click="openAddLinkModal"
            class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#3F32F1] hover:bg-[#3F32F1]/80 text-white transition cursor-pointer shadow-xs ml-1"
          >
            <Plus class="w-3.5 h-3.5" />
            <span>Add Bookmark</span>
          </button>
        </div>
      </div>

      <!-- Grouped Links View -->
      <div v-if="links.length > 0" class="space-y-5">
        <div v-for="group in groupedLinks" :key="group.name" class="space-y-2.5">
          <!-- Category Header -->
          <div class="flex items-center gap-2">
            <span class="text-[11px] font-bold uppercase tracking-wider text-[#bedae5]/70">{{ group.name }}</span>
            <div class="h-px flex-1 bg-[#274758]/50"></div>
            <span class="text-[10px] font-mono text-[#bedae5]/40">{{ group.items.length }} {{ group.items.length === 1 ? 'link' : 'links' }}</span>
          </div>

          <!-- Cards Grid in Category -->
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div
              v-for="link in group.items"
              :key="link.id"
              class="group flex items-center justify-between p-3 rounded-lg bg-[#0e1b22] border border-[#274758] hover:border-[#3F32F1] transition shadow-xs"
            >
              <!-- Clickable Link Body -->
              <button
                @click="handleOpenUrl(link.url)"
                class="flex items-center gap-2.5 text-left flex-1 min-w-0 cursor-pointer"
                :title="'Open ' + link.url"
              >
                <!-- Smart Auto-Detected Service Icon -->
                <div class="w-8 h-8 rounded-lg bg-[#182d38] border border-[#274758] flex items-center justify-center shrink-0 shadow-xs">
                  <BookmarkIcon :url="link.url" :title="link.title" />
                </div>
                <div class="min-w-0 flex-1">
                  <div class="text-xs font-medium text-white truncate group-hover:text-[#bedae5]">
                    {{ link.title }}
                  </div>
                  <div class="text-[10px] text-[#bedae5]/50 truncate font-mono mt-0.5">
                    {{ link.url }}
                  </div>
                </div>
              </button>

              <!-- Actions on hover: Edit and Delete -->
              <div class="flex items-center gap-1 pl-2 shrink-0 opacity-0 group-hover:opacity-100 transition">
                <button
                  @click.stop="openEditLinkModal(link)"
                  class="p-1.5 rounded text-[#bedae5]/60 hover:text-white hover:bg-[#182d38] transition cursor-pointer"
                  title="Edit bookmark"
                >
                  <Pencil class="w-3.5 h-3.5" />
                </button>
                <button
                  @click.stop="handleDeleteLink(link.id)"
                  class="p-1.5 rounded text-[#bedae5]/60 hover:text-red-400 hover:bg-red-500/10 transition cursor-pointer"
                  title="Remove bookmark"
                >
                  <Trash2 class="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Empty Links State -->
      <div v-else class="text-center py-8 border border-dashed border-[#274758] rounded-lg space-y-2">
        <p class="text-xs text-[#bedae5]/70 font-medium">No bookmarks saved for this project yet.</p>
        <p class="text-[11px] text-[#bedae5]/40 max-w-md mx-auto">
          Add team bookmarks such as Figma design files, Azure DevOps boards, Jira epics, or documentation URLs.
        </p>
        <button
          @click="openAddLinkModal"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#182d38] border border-[#274758] hover:border-[#3F32F1] text-white transition cursor-pointer mt-2"
        >
          <Plus class="w-3.5 h-3.5 text-[#3F32F1]" />
          <span>Add First Bookmark</span>
        </button>
      </div>
    </div>
    </div>

    <!-- Add / Edit Link Modal -->
    <div
      v-if="showAddLinkModal"
      class="fixed inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 z-50 select-none"
    >
      <div class="bg-[#182d38] border border-[#274758] rounded-xl w-full max-w-md p-5 space-y-4 shadow-xl">
        <div class="flex items-center justify-between border-b border-[#274758]/60 pb-3">
          <div class="flex items-center gap-2">
            <BookmarkIcon v-if="newLinkUrl" :url="newLinkUrl" :title="newLinkTitle" />
            <Globe v-else class="w-4 h-4 text-[#3F32F1]" />
            <h3 class="text-sm font-bold text-white">
              {{ editingLinkId ? 'Edit Bookmark' : 'Add Project Bookmark' }}
            </h3>
          </div>
          <button
            @click="showAddLinkModal = false"
            class="text-[#bedae5]/50 hover:text-white transition cursor-pointer text-xs"
          >
            ✕
          </button>
        </div>

        <div class="space-y-3.5 text-xs">
          <div>
            <label class="block text-[#bedae5]/70 mb-1 font-medium">Title</label>
            <input
              v-model="newLinkTitle"
              type="text"
              placeholder="e.g. Figma Design Specs or Sprint Boards"
              class="w-full px-3 py-2 rounded-lg bg-[#0e1b22] border border-[#274758] text-white focus:outline-none focus:border-[#3F32F1]"
            />
          </div>

          <div>
            <label class="block text-[#bedae5]/70 mb-1 font-medium">URL</label>
            <input
              v-model="newLinkUrl"
              type="text"
              placeholder="https://..."
              class="w-full px-3 py-2 rounded-lg bg-[#0e1b22] border border-[#274758] text-white focus:outline-none focus:border-[#3F32F1]"
            />
          </div>

          <div>
            <label class="block text-[#bedae5]/70 mb-1 font-medium">Category</label>
            <input
              v-model="newLinkCategory"
              type="text"
              placeholder="e.g. Design & Specs, Boards & DevOps, Wiki"
              class="w-full px-3 py-2 rounded-lg bg-[#0e1b22] border border-[#274758] text-white focus:outline-none focus:border-[#3F32F1]"
            />

            <!-- Quick category suggestions -->
            <div class="flex flex-wrap items-center gap-1.5 mt-2">
              <span class="text-[10px] text-[#bedae5]/40">Suggestions:</span>
              <button
                v-for="cat in suggestedCategories"
                :key="cat"
                type="button"
                @click="newLinkCategory = cat"
                class="text-[10px] px-2 py-0.5 rounded-md bg-[#0e1b22] border border-[#274758] hover:border-[#3F32F1] text-[#bedae5]/70 hover:text-white transition cursor-pointer"
              >
                {{ cat }}
              </button>
            </div>
          </div>
        </div>

        <div class="flex items-center justify-end gap-2 pt-3 border-t border-[#274758]">
          <button
            @click="showAddLinkModal = false"
            class="px-3.5 py-1.5 rounded-lg border border-[#274758] text-xs text-[#bedae5] hover:text-white hover:bg-[#274758]/50 transition cursor-pointer"
          >
            Cancel
          </button>
          <button
            @click="handleSaveLink"
            :disabled="!newLinkTitle || !newLinkUrl"
            class="px-4 py-1.5 rounded-lg bg-[#3F32F1] hover:bg-[#3F32F1]/80 disabled:opacity-40 text-xs font-semibold text-white transition cursor-pointer shadow-xs"
          >
            {{ editingLinkId ? 'Update Bookmark' : 'Save Bookmark' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
