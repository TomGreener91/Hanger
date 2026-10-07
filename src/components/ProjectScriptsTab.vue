<script setup lang="ts">
import { ref, onMounted, onUnmounted, nextTick } from 'vue'
import {
  Play,
  Square,
  Terminal,
  Trash2,
  RefreshCw,
  FileCode2,
  Copy,
  Check,
  ArrowDown
} from 'lucide-vue-next'
import { apiService } from '../services/api'
import { ansiToHtml, isEffectivelyEmpty } from '../utils/ansi'
import { showError } from '../utils/notify'
import type { ProjectEntry, ProjectScript } from '../types'

const props = defineProps<{
  project: ProjectEntry
}>()

interface TerminalLine {
  id: number
  html: string
  raw: string
  isError: boolean
  isEmpty: boolean
}

const scripts = ref<ProjectScript[]>([])
const isLoadingScripts = ref(false)
const runningScript = ref<string | null>(null)
const terminalLines = ref<TerminalLine[]>([])
const logContainer = ref<HTMLDivElement | null>(null)
const autoScroll = ref(true)
const isCopied = ref(false)

let nextLineId = 1
let pendingBuffer = ''
let unsubOutput: (() => void) | null = null
let unsubExit: (() => void) | null = null

async function loadScripts() {
  isLoadingScripts.value = true
  try {
    scripts.value = await apiService.getScripts(props.project.localPath)
  } catch (err) {
    showError(err, 'Could not load package.json scripts')
  } finally {
    isLoadingScripts.value = false
  }
}

function addLine(rawLine: string, isError: boolean) {
  const empty = isEffectivelyEmpty(rawLine)
  const prevLine = terminalLines.value[terminalLines.value.length - 1]

  // Collapse consecutive empty lines so output remains compact
  if (empty && (!prevLine || prevLine.isEmpty)) {
    return
  }

  terminalLines.value.push({
    id: nextLineId++,
    html: empty ? '&nbsp;' : ansiToHtml(rawLine),
    raw: rawLine,
    isError,
    isEmpty: empty
  })

  // Prevent unbounded memory growth in long dev sessions
  if (terminalLines.value.length > 2500) {
    terminalLines.value.splice(0, terminalLines.value.length - 2000)
  }

  if (autoScroll.value) {
    scrollToBottom()
  }
}

function appendOutput(chunk: string, isError: boolean) {
  pendingBuffer += chunk
  const lines = pendingBuffer.split(/\r?\n/)
  pendingBuffer = lines.pop() ?? ''

  for (const line of lines) {
    addLine(line, isError)
  }
}

function flushBuffer() {
  if (pendingBuffer) {
    addLine(pendingBuffer, false)
    pendingBuffer = ''
  }
}

async function handleRunScript(name: string) {
  runningScript.value = name
  addLine(`\x1b[35m[PORTAL]\x1b[39m Started "npm run ${name}"...`, false)

  try {
    await apiService.runScript(props.project.id, name)
  } catch (err) {
    addLine(`\x1b[31m[ERROR]\x1b[39m Failed to run script ${name}: ${err}`, true)
    runningScript.value = null
  }
}

async function handleStopScript() {
  if (!runningScript.value) return
  const current = runningScript.value
  try {
    await apiService.stopScript(props.project.id)
    flushBuffer()
    addLine(`\x1b[35m[PORTAL]\x1b[39m Script "${current}" stopped by user.`, false)
  } catch (err) {
    showError(err, `Could not stop ${current}`)
  } finally {
    runningScript.value = null
  }
}

function clearLogs() {
  terminalLines.value = []
  pendingBuffer = ''
}

async function copyAllLogs() {
  const text = terminalLines.value.map((l) => l.raw).join('\n')
  try {
    await navigator.clipboard.writeText(text)
    isCopied.value = true
    setTimeout(() => {
      isCopied.value = false
    }, 1500)
  } catch {}
}

function handleConsoleClick(e: MouseEvent) {
  const target = (e.target as HTMLElement)?.closest('.console-url') as HTMLElement | null
  if (target) {
    e.preventDefault()
    const url = target.getAttribute('data-url')
    if (url) {
      apiService.openUrl(url).catch((err) => showError(err))
    }
  }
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
      appendOutput(payload.data, payload.isError)
    }
  })

  unsubExit = apiService.onScriptExit((payload) => {
    if (payload.projectId === props.project.id) {
      flushBuffer()
      runningScript.value = null
      const isFailed = (payload.code ?? 0) !== 0
      const tag = isFailed ? '\x1b[31m[PORTAL]\x1b[39m' : '\x1b[32m[PORTAL]\x1b[39m'
      addLine(`${tag} Process "${payload.scriptName}" exited with code ${payload.code ?? 0}`, isFailed)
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
        </div>
        <p class="text-xs text-[#bedae5]/70 mt-1">
          Runs the project's npm scripts. Your tools load the project's .env files themselves.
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

          <div class="flex items-center gap-3">
            <button
              @click="autoScroll = !autoScroll"
              class="flex items-center gap-1 text-[11px] transition cursor-pointer"
              :class="autoScroll ? 'text-[#05e560]' : 'text-[#bedae5]/40 hover:text-[#bedae5]'"
              title="Toggle auto-scroll to bottom"
            >
              <ArrowDown class="w-3 h-3" />
              <span>Auto-scroll</span>
            </button>

            <button
              @click="copyAllLogs"
              :disabled="terminalLines.length === 0"
              class="flex items-center gap-1 text-[11px] text-[#bedae5]/60 hover:text-white transition cursor-pointer disabled:opacity-40"
              title="Copy console output to clipboard"
            >
              <Check v-if="isCopied" class="w-3 h-3 text-[#05e560]" />
              <Copy v-else class="w-3 h-3" />
              <span>{{ isCopied ? 'Copied!' : 'Copy' }}</span>
            </button>

            <button
              @click="clearLogs"
              :disabled="terminalLines.length === 0"
              class="flex items-center gap-1 text-[11px] text-[#bedae5]/60 hover:text-white transition cursor-pointer disabled:opacity-40"
              title="Clear console output"
            >
              <Trash2 class="w-3 h-3" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        <!-- Terminal Log Viewer -->
        <div
          ref="logContainer"
          @click="handleConsoleClick"
          class="flex-1 overflow-y-auto p-4 font-mono text-[12px] leading-5 select-text bg-[#081014]"
        >
          <div v-if="terminalLines.length === 0" class="text-[#bedae5]/40 italic py-8 text-center">
            Click "Run" on any script to start it here.
          </div>

          <div
            v-for="line in terminalLines"
            :key="line.id"
            class="whitespace-pre-wrap break-all min-h-[1.25rem]"
            :class="line.isError ? 'text-red-400' : 'text-[#bedae5]'"
            v-html="line.html"
          ></div>
        </div>
      </div>
    </div>
  </div>
</template>
