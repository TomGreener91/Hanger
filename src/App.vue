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
import HubConflictModal, { type HubConflictItem } from './components/HubConflictModal.vue'
import { apiService } from './services/api'
import type { AppConfig, ProjectEntry, FileSyncItem } from './types'

const appConfig = ref<AppConfig>({
  globalNetworkRoot: 'O:\\Environment\\GBEMB\\EP\\Creative Design\\03_Useful Bits\\09_Resources\\Development_Envs',
  projects: []
})

const selectedProjectId = ref<string | null>(null)
const activeTab = ref<'overview' | 'secrets' | 'scripts' | 'docs'>('overview')
const files = ref<FileSyncItem[]>([])
const hubSyncKey = ref(0)
const isLoading = ref(false)
const isSyncing = ref(false)

// Modals
const showAddModal = ref(false)
const showSettingsModal = ref(false)
const showDiffModal = ref(false)
const showHubConflictModal = ref(false)
const hubConflicts = ref<HubConflictItem[]>([])

function handleHubConflict(conflicts: HubConflictItem[]) {
  hubConflicts.value = conflicts
  showHubConflictModal.value = true
}

async function handleResolveHubConflict(resolutions: Record<string, 'local' | 'remote' | 'both'>) {
  if (!selectedProjectId.value) return
  try {
    const res = await apiService.resolvePortalConflict(selectedProjectId.value, resolutions)
    if (res && res.success) {
      showHubConflictModal.value = false
      hubSyncKey.value++
      await refreshProject()
    }
  } catch (err) {
    console.error('Failed to resolve hub conflict:', err)
  }
}

// Active Diff Data
const diffFilePath = ref('')
const diffLocalContent = ref('')
const diffRemoteContent = ref('')

const selectedProject = computed(() => {
  if (!selectedProjectId.value) return null
  return (
    appConfig.value.projects.find(
      (p) =>
        p.id === selectedProjectId.value ||
        p.id.toLowerCase() === selectedProjectId.value!.toLowerCase() ||
        p.name === selectedProjectId.value
    ) || null
  )
})

async function loadConfig() {
  appConfig.value = await apiService.getAppConfig()
  // If there is only one project, or previous active project, select it
  if (appConfig.value.projects.length === 1 && !selectedProjectId.value) {
    selectedProjectId.value = appConfig.value.projects[0].id
    await refreshProject()
  }
}

async function refreshProject() {
  if (!selectedProjectId.value) return
  isLoading.value = true
  try {
    const res = await apiService.scanProject(selectedProjectId.value)
    files.value = res.files
  } catch (err) {
    console.error('Failed to scan project files:', err)
  } finally {
    isLoading.value = false
  }
}

async function selectProject(id: string | null) {
  selectedProjectId.value = id
  activeTab.value = 'overview'
  if (id) {
    await refreshProject()
  } else {
    files.value = []
  }
}

async function handleSyncFile(filePath: string, direction: 'push' | 'pull' | 'sync') {
  if (!selectedProjectId.value) return
  isSyncing.value = true
  try {
    const res = await apiService.syncFile(selectedProjectId.value, filePath, direction)
    if (res && typeof res === 'object' && res.conflict) {
      await handleOpenDiff(filePath)
    } else {
      await refreshProject()
      if (showDiffModal.value) {
        showDiffModal.value = false
      }
    }
  } finally {
    isSyncing.value = false
  }
}

async function handleSyncAll(direction: 'push' | 'pull' | 'sync') {
  if (!selectedProjectId.value) return
  isSyncing.value = true
  try {
    const res = await apiService.syncAll(selectedProjectId.value, direction)
    if (res && typeof res === 'object' && res.conflicts && res.conflicts.length > 0) {
      await handleOpenDiff(res.conflicts[0])
    }
    await refreshProject()
  } finally {
    isSyncing.value = false
  }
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
  } finally {
    isLoading.value = false
  }
}

async function handleProjectAdded(newProject: ProjectEntry) {
  appConfig.value.projects.push(newProject)
  await apiService.saveAppConfig(appConfig.value)
  selectedProjectId.value = newProject.id
  activeTab.value = 'overview'
  await refreshProject()
}

async function handleSaveSettings(newRoot: string) {
  appConfig.value.globalNetworkRoot = newRoot
  await apiService.saveAppConfig(appConfig.value)
  if (selectedProjectId.value) {
    await refreshProject()
  }
}

onMounted(() => {
  loadConfig()
})
</script>

<template>
  <div class="h-screen w-screen flex flex-col bg-[#0e1b22] text-[#bedae5] overflow-hidden font-sans">
    <!-- Top Infisical Navigation Bar -->
    <Navbar
      :network-root="appConfig.globalNetworkRoot"
      :selected-project="selectedProject"
      @open-settings="showSettingsModal = true"
      @open-add-project="showAddModal = true"
      @go-home="selectProject(null)"
    />

    <!-- Main Workspace -->
    <div class="flex-1 flex overflow-hidden">
      <!-- Left Navigation Sidebar -->
      <ProjectSidebar
        :projects="appConfig.projects"
        :selected-project="selectedProject"
        :active-tab="activeTab"
        @select="selectProject"
        @change-tab="(tab) => activeTab = tab"
        @open-settings="showSettingsModal = true"
        @sync-hub="hubSyncKey++"
        @hub-conflict="handleHubConflict"
      />

      <!-- Inside Project Views -->
      <template v-if="selectedProject">
        <ProjectOverviewTab
          v-if="activeTab === 'overview'"
          :key="`${selectedProject.id}_${hubSyncKey}`"
          :project="selectedProject"
          :global-network-root="appConfig.globalNetworkRoot"
          @hub-conflict="handleHubConflict"
        />

        <ProjectSecretsView
          v-else-if="activeTab === 'secrets'"
          :project="selectedProject"
          :files="files"
          :is-loading="isLoading"
          :is-syncing="isSyncing"
          @back-to-projects="selectProject(null)"
          @refresh="refreshProject"
          @sync-all="handleSyncAll"
          @sync-file="handleSyncFile"
          @open-diff="handleOpenDiff"
        />

        <ProjectScriptsTab
          v-else-if="activeTab === 'scripts'"
          :project="selectedProject"
        />

        <ProjectDocsTab
          v-else-if="activeTab === 'docs'"
          :project="selectedProject"
        />
      </template>

      <!-- All Projects Overview -->
      <ProjectsOverview
        v-else
        :projects="appConfig.projects"
        @select-project="selectProject"
        @open-add-project="showAddModal = true"
      />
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
      :show="showHubConflictModal"
      :conflicts="hubConflicts"
      @close="showHubConflictModal = false"
      @resolve="handleResolveHubConflict"
    />

    <AddProjectModal
      :show="showAddModal"
      :network-root="appConfig.globalNetworkRoot"
      @close="showAddModal = false"
      @project-added="handleProjectAdded"
    />

    <SettingsModal
      :show="showSettingsModal"
      :network-root="appConfig.globalNetworkRoot"
      @close="showSettingsModal = false"
      @save-settings="handleSaveSettings"
    />
  </div>
</template>
