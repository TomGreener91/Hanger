<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import Navbar from './components/Navbar.vue'
import ProjectSidebar from './components/ProjectSidebar.vue'
import ProjectsOverview from './components/ProjectsOverview.vue'
import ProjectOverviewTab from './components/ProjectOverviewTab.vue'
import ProjectSecretsView from './components/ProjectSecretsView.vue'
import ProjectScriptsTab from './components/ProjectScriptsTab.vue'
import ProjectDocsTab from './components/ProjectDocsTab.vue'
import DiffModal from './components/DiffModal.vue'
import AddProjectModal from './components/AddProjectModal.vue'
import SettingsModal from './components/SettingsModal.vue'
import HubConflictModal from './components/HubConflictModal.vue'
import { apiService } from './services/api'
import { notice, showError, showInfo, clearNotice } from './utils/notify'
import type {
  AppConfig,
  ConflictResolution,
  FileSyncItem,
  LinkConflict,
  ProjectEntry,
  SyncDirection
} from './types'

const appConfig = ref<AppConfig>({ globalNetworkRoot: '', projects: [] })
// Never save until the real config has loaded, or a load failure would overwrite it with an empty list
let configLoaded = false

const selectedProjectId = ref<string | null>(null)
const activeTab = ref<'overview' | 'secrets' | 'scripts' | 'docs'>('overview')
const files = ref<FileSyncItem[]>([])
const hubSyncKey = ref(0)
const isLoading = ref(false)
const isSyncing = ref(false)

// Modals render with v-if so every opening starts from fresh state
const showAddModal = ref(false)
const showSettingsModal = ref(false)
const showDiffModal = ref(false)
const hubConflicts = ref<LinkConflict[]>([])

// Active Diff Data
const diffFilePath = ref('')
const diffLocalContent = ref('')
const diffRemoteContent = ref('')

const selectedProject = computed(
  () => appConfig.value.projects.find((p) => p.id === selectedProjectId.value) ?? null
)

async function persistConfig(): Promise<boolean> {
  if (!configLoaded) {
    showError('Settings failed to load, so changes were not saved. Fix the config file and restart.')
    return false
  }
  try {
    await apiService.saveAppConfig(appConfig.value)
    return true
  } catch (err) {
    showError(err, 'Could not save settings')
    return false
  }
}

async function loadConfig() {
  try {
    appConfig.value = await apiService.getAppConfig()
    configLoaded = true
  } catch (err) {
    showError(err, 'Could not load settings')
    return
  }
  if (appConfig.value.projects.length === 1 && !selectedProjectId.value) {
    await selectProject(appConfig.value.projects[0].id)
  }
}

async function refreshProject() {
  const projectId = selectedProjectId.value
  if (!projectId) return
  isLoading.value = true
  try {
    const res = await apiService.scanProject(projectId)
    // Ignore a slow scan that finishes after the user switched projects
    if (projectId === selectedProjectId.value) files.value = res.files
  } catch (err) {
    showError(err, 'Could not scan project files')
  } finally {
    isLoading.value = false
  }
}

async function selectProject(id: string | null) {
  selectedProjectId.value = id
  activeTab.value = 'overview'
  files.value = []
  if (id) await refreshProject()
}

async function handleOpenDiff(filePath: string) {
  if (!selectedProjectId.value) return
  diffFilePath.value = filePath
  isLoading.value = true
  try {
    const diff = await apiService.getFileDiff(selectedProjectId.value, filePath)
    diffLocalContent.value = diff.localContent
    diffRemoteContent.value = diff.remoteContent
    showDiffModal.value = true
  } catch (err) {
    showError(err, `Could not load diff for ${filePath}`)
  } finally {
    isLoading.value = false
  }
}

async function handleSyncFile(filePath: string, direction: SyncDirection) {
  if (!selectedProjectId.value) return
  isSyncing.value = true
  try {
    const res = await apiService.syncFile(selectedProjectId.value, filePath, direction)
    if (res.conflict) {
      showInfo(
        `${filePath}: both sides changed ${res.conflictingKeys?.join(', ') || 'this file'}. Pick Pull or Push.`
      )
      await handleOpenDiff(filePath)
      return
    }
    if (res.success) {
      showDiffModal.value = false
    } else {
      showError(res.error ?? 'Unknown error', `Could not sync ${filePath}`)
    }
    await refreshProject()
  } catch (err) {
    showError(err, `Could not sync ${filePath}`)
  } finally {
    isSyncing.value = false
  }
}

async function handleSyncAll(direction: SyncDirection) {
  if (!selectedProjectId.value) return
  isSyncing.value = true
  try {
    const res = await apiService.syncAll(selectedProjectId.value, direction)
    await refreshProject()
    const problems = [
      ...res.errors.map((e) => `${e.path}: ${e.error}`),
      ...(res.conflicts.length ? [`both sides changed ${res.conflicts.join(', ')}`] : [])
    ].join('; ')
    if (res.errors.length) showError(problems, 'Sync All')
    else if (res.conflicts.length) showInfo(`Sync All: ${problems}. Resolve each from its diff.`)
    if (res.conflicts.length) await handleOpenDiff(res.conflicts[0])
  } catch (err) {
    showError(err, 'Sync All failed')
  } finally {
    isSyncing.value = false
  }
}

async function handleProjectAdded(newProject: ProjectEntry) {
  appConfig.value.projects.push(newProject)
  if (!(await persistConfig())) {
    appConfig.value.projects.pop()
    return
  }
  showAddModal.value = false
  await selectProject(newProject.id)
}

async function handleRemoveProject(id: string) {
  const project = appConfig.value.projects.find((p) => p.id === id)
  if (!project) return
  if (!confirm(`Remove "${project.name}" from the app? Files on disk and on the network share are not touched.`)) return
  const previous = appConfig.value.projects
  appConfig.value.projects = previous.filter((p) => p.id !== id)
  if (!(await persistConfig())) {
    appConfig.value.projects = previous
    return
  }
  if (selectedProjectId.value === id) await selectProject(null)
}

async function handleSaveSettings(newRoot: string) {
  const previous = appConfig.value.globalNetworkRoot
  appConfig.value.globalNetworkRoot = newRoot
  if (!(await persistConfig())) {
    appConfig.value.globalNetworkRoot = previous
    return
  }
  showSettingsModal.value = false
  await refreshProject()
}

async function handleResolveHubConflict(resolutions: Record<string, ConflictResolution>) {
  if (!selectedProjectId.value) return
  try {
    const res = await apiService.resolvePortalConflict(selectedProjectId.value, resolutions)
    if (res.conflict && res.conflicts?.length) {
      // The server changed again while the dialog was open
      hubConflicts.value = res.conflicts
      return
    }
    hubConflicts.value = []
    if (!res.serverSynced) showError(res.error ?? 'Server not reachable', 'Bookmarks saved locally only')
    hubSyncKey.value++
  } catch (err) {
    showError(err, 'Could not resolve bookmark conflicts')
  }
}

onMounted(() => {
  loadConfig()
})
</script>

<template>
  <div class="h-screen w-screen flex flex-col bg-[#0e1b22] text-[#bedae5] overflow-hidden font-sans">
    <!-- Top Navigation Bar -->
    <Navbar
      :network-root="appConfig.globalNetworkRoot"
      :selected-project="selectedProject"
      @open-add-project="showAddModal = true"
      @go-home="selectProject(null)"
    />

    <!-- App-wide notice banner -->
    <div
      v-if="notice"
      class="px-4 py-2 text-xs flex items-start justify-between gap-4 border-b shrink-0"
      :class="
        notice.kind === 'error'
          ? 'bg-rose-950/60 border-rose-800/60 text-rose-200'
          : 'bg-[#3F32F1]/15 border-[#3F32F1]/40 text-[#bedae5]'
      "
      role="alert"
    >
      <span class="select-text break-all">{{ notice.text }}</span>
      <button @click="clearNotice" class="shrink-0 opacity-70 hover:opacity-100 cursor-pointer" title="Dismiss">✕</button>
    </div>

    <!-- Main Workspace -->
    <div class="flex-1 flex overflow-hidden">
      <!-- Left Navigation Sidebar -->
      <ProjectSidebar
        :projects="appConfig.projects"
        :selected-project="selectedProject"
        :active-tab="activeTab"
        @select="selectProject"
        @change-tab="(tab) => (activeTab = tab)"
        @open-settings="showSettingsModal = true"
        @sync-hub="hubSyncKey++"
        @hub-conflict="(conflicts) => (hubConflicts = conflicts)"
      />

      <!-- KeepAlive keeps a running script's console (and its output listener) alive across tab switches -->
      <KeepAlive include="ProjectScriptsTab">
        <ProjectOverviewTab
          v-if="selectedProject && activeTab === 'overview'"
          :key="`${selectedProject.id}_${hubSyncKey}`"
          :project="selectedProject"
          :global-network-root="appConfig.globalNetworkRoot"
          @hub-conflict="(conflicts) => (hubConflicts = conflicts)"
        />

        <ProjectSecretsView
          v-else-if="selectedProject && activeTab === 'secrets'"
          :project="selectedProject"
          :files="files"
          :is-loading="isLoading"
          :is-syncing="isSyncing"
          @refresh="refreshProject"
          @sync-all="handleSyncAll"
          @sync-file="handleSyncFile"
          @open-diff="handleOpenDiff"
        />

        <ProjectScriptsTab
          v-else-if="selectedProject && activeTab === 'scripts'"
          :key="selectedProject.id"
          :project="selectedProject"
        />

        <ProjectDocsTab
          v-else-if="selectedProject && activeTab === 'docs'"
          :project="selectedProject"
        />

        <!-- All Projects Overview -->
        <ProjectsOverview
          v-else
          :projects="appConfig.projects"
          @select-project="selectProject"
          @open-add-project="showAddModal = true"
          @remove-project="handleRemoveProject"
        />
      </KeepAlive>
    </div>

    <!-- Modals -->
    <DiffModal
      :show="showDiffModal"
      :file-path="diffFilePath"
      :local-content="diffLocalContent"
      :remote-content="diffRemoteContent"
      :is-syncing="isSyncing"
      @close="showDiffModal = false"
      @sync="(dir) => handleSyncFile(diffFilePath, dir)"
    />

    <HubConflictModal
      v-if="hubConflicts.length"
      :conflicts="hubConflicts"
      @close="hubConflicts = []"
      @resolve="handleResolveHubConflict"
    />

    <AddProjectModal
      v-if="showAddModal"
      :network-root="appConfig.globalNetworkRoot"
      :existing-ids="appConfig.projects.map((p) => p.id)"
      @close="showAddModal = false"
      @project-added="handleProjectAdded"
    />

    <SettingsModal
      v-if="showSettingsModal"
      :network-root="appConfig.globalNetworkRoot"
      @close="showSettingsModal = false"
      @save-settings="handleSaveSettings"
    />
  </div>
</template>
