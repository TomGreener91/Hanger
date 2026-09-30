<script setup lang="ts">
import { ref, onMounted, onUnmounted, nextTick } from 'vue'
import {
  Play,
  Square,
  Terminal,
  Trash2,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  FileCode2
} from 'lucide-vue-next'
import { apiService } from '../services/api'
import type { ProjectEntry, ProjectScript } from '../types'

const props = defineProps<{
  project: ProjectEntry
}>()

const scripts = ref<ProjectScript[]>([])
const isLoadingScripts = ref(false)
const runningScript = ref<string | null>(null)
const logs = ref<Array<{ text: string; isError: boolean; timestamp: string }>>([])
const logContainer = ref<HTMLDivElement | null>(null)

let unsubOutput: (() => void) | null = null
let unsubExit: (() => void) | null = null

async function loadScripts() {
  isLoadingScripts.value = true
  try {
    scripts.value = await apiService.getScripts(props.project.localPath)
  } catch (err) {
    console.error('Failed to load scripts:', err)
  } finally {
    isLoadingScripts.value = false
  }
}

async function handleRunScript(name: string) {
  runningScript.value = name
  logs.value.push({
    text: `[PORTAL] Injected local secrets and started "npm run ${name}"...`,
    isError: false,
    timestamp: new Date().toLocaleTimeString()
  })
  scrollToBottom()

  try {
    await apiService.runScript(props.project.id, name)
  } catch (err) {
    logs.value.push({
      text: `[ERROR] Failed to run script ${name}: ${err}`,
      isError: true,
      timestamp: new Date().toLocaleTimeString()
    })
    runningScript.value = null
  }
}

async function handleStopScript() {
  if (!runningScript.value) return
  const current = runningScript.value
  try {
    await apiService.stopScript(props.project.id)
    logs.value.push({
      text: `[PORTAL] Script "${current}" stopped by user.`,
      isError: false,
      timestamp: new Date().toLocaleTimeString()
    })
  } finally {
    runningScript.value = null
  }
}

function clearLogs() {
  logs.value = []
}

function scrollToBottom() {
  nextTick(() => {
    if (logContainer.value) {
      logContainer.value.scrollTop = logContainer.value.scrollHeight
    }
  })
}

onMounted(() => {
  loadScripts()

  unsubOutput = apiService.onScriptOutput((payload) => {
    if (payload.projectId === props.project.id) {
      logs.value.push({
        text: payload.data,
        isError: payload.isError,
        timestamp: new Date().toLocaleTimeString()
      })
      scrollToBottom()
    }
  })

  unsubExit = apiService.onScriptExit((payload) => {
    if (payload.projectId === props.project.id) {
      runningScript.value = null
      logs.value.push({
        text: `[PORTAL] Process "${payload.scriptName}" exited with code ${payload.code ?? 0}`,
        isError: (payload.code ?? 0) !== 0,
        timestamp: new Date().toLocaleTimeString()
      })
      scrollToBottom()
    }
  })
})

onUnmounted(() => {
  if (unsubOutput) unsubOutput()
  if (unsubExit) unsubExit()
})
</script>

<template>
  <div class="flex-1 flex flex-col overflow-hidden bg-[#0e1b22] text-[#bedae5]">
    <!-- Header -->
    <div class="p-6 border-b border-[#274758] flex items-center justify-between shrink-0">
      <div>
        <div class="flex items-center gap-2">
          <Terminal class="w-5 h-5 text-[#3F32F1]" />
          <h2 class="text-lg font-bold text-white tracking-wide">Project Run Scripts</h2>
          <span class="px-2 py-0.5 rounded text-[11px] font-mono bg-[#182d38] border border-[#274758] text-[#bedae5]">
            {{ project.id }}
          </span>
        </div>
        <p class="text-xs text-[#bedae5]/70 mt-1">
          Executes project npm scripts with all decrypted local secrets securely pre-injected into process memory.
        </p>
      </div>

      <button
        @click="loadScripts"
        class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#274758] bg-[#182d38] hover:bg-[#274758]/50 text-xs text-[#bedae5] hover:text-white transition cursor-pointer"
        :title="'Reload package.json scripts'"
      >
        <RefreshCw class="w-3.5 h-3.5 text-[#3F32F1]" :class="{ 'animate-spin': isLoadingScripts }" />
        <span>Refresh</span>
      </button>
    </div>

    <!-- Main Content Layout: Scripts List & Real-time Console -->
    <div class="flex-1 flex flex-col lg:flex-row overflow-hidden">
      <!-- Scripts List Sidebar -->
      <div class="w-full lg:w-96 border-b lg:border-b-0 lg:border-r border-[#274758] overflow-y-auto p-4 space-y-2.5">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-[#bedae5]/60 mb-2 px-1">
          Discovered Scripts (package.json)
        </div>

        <div
          v-if="scripts.length === 0 && !isLoadingScripts"
          class="p-4 rounded-xl border border-dashed border-[#274758] text-center text-xs text-[#bedae5]/60"
        >
          No scripts found in package.json.
        </div>

        <div
          v-for="s in scripts"
          :key="s.name"
          class="p-3 rounded-xl bg-[#182d38] border border-[#274758] hover:border-[#3F32F1]/50 transition flex flex-col gap-2"
        >
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <FileCode2 class="w-4 h-4 text-[#3F32F1]" />
              <span class="text-sm font-semibold font-mono text-white">{{ s.name }}</span>
            </div>

            <!-- Action Button: Run / Stop -->
            <button
              v-if="runningScript === s.name"
              @click="handleStopScript"
              class="flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold bg-red-600/80 hover:bg-red-600 text-white transition cursor-pointer shadow-xs"
            >
              <Square class="w-3 h-3 fill-current" />
              <span>Stop</span>
            </button>
            <button
              v-else
              @click="handleRunScript(s.name)"
              :disabled="runningScript !== null"
              class="flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold bg-[#3F32F1] hover:bg-[#3F32F1]/80 disabled:opacity-40 text-white transition cursor-pointer shadow-xs"
            >
              <Play class="w-3 h-3 fill-current" />
              <span>Run</span>
            </button>
          </div>

          <div class="text-[11px] font-mono text-[#bedae5]/60 bg-[#0e1b22] px-2 py-1 rounded border border-[#274758]/50 truncate" :title="s.command">
            {{ s.command }}
          </div>
        </div>
      </div>

      <!-- Real-time Console Window -->
      <div class="flex-1 flex flex-col overflow-hidden bg-[#0a1419]">
        <!-- Console Toolbar -->
        <div class="px-4 py-2 bg-[#0e1b22] border-b border-[#274758] flex items-center justify-between text-xs">
          <div class="flex items-center gap-2">
            <span class="w-2 h-2 rounded-full" :class="runningScript ? 'bg-[#05e560] animate-pulse' : 'bg-[#bedae5]/40'"></span>
            <span class="font-mono text-white text-[11px]">
              {{ runningScript ? `Running: npm run ${runningScript}` : 'Console Output (Idle)' }}
            </span>
          </div>

          <div class="flex items-center gap-2">
            <button
              @click="clearLogs"
              class="flex items-center gap-1 text-[11px] text-[#bedae5]/60 hover:text-white transition cursor-pointer"
            >
              <Trash2 class="w-3 h-3" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        <!-- Terminal Log Viewer -->
        <div
          ref="logContainer"
          class="flex-1 overflow-y-auto p-4 font-mono text-xs leading-relaxed space-y-1 select-text bg-[#081014]"
        >
          <div v-if="logs.length === 0" class="text-[#bedae5]/40 italic py-8 text-center">
            Click "Run" on any script above to execute it with injected environment variables.
          </div>

          <div
            v-for="(log, idx) in logs"
            :key="idx"
            class="break-all whitespace-pre-wrap"
            :class="log.isError ? 'text-red-400' : 'text-[#bedae5]'"
          >{{ log.text }}</div>
        </div>
      </div>
    </div>
  </div>
</template>
