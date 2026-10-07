<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { marked } from 'marked'
import {
  BookOpen,
  Code,
  RefreshCw,
  FileQuestion
} from 'lucide-vue-next'
import { apiService } from '../services/api'
import { showError } from '../utils/notify'
import type { ProjectEntry } from '../types'

const props = defineProps<{
  project: ProjectEntry
}>()

const rawMarkdown = ref('')
const isLoading = ref(false)

async function loadReadme() {
  isLoading.value = true
  try {
    rawMarkdown.value = await apiService.getReadme(props.project.localPath)
  } catch (err) {
    showError(err, 'Could not load README')
    rawMarkdown.value = ''
  } finally {
    isLoading.value = false
  }
}

const renderedHtml = computed(() => {
  if (!rawMarkdown.value) return ''
  try {
    return marked.parse(rawMarkdown.value)
  } catch (err) {
    return `<p class="text-red-400">Error parsing Markdown: ${err}</p>`
  }
})

async function handleOpenInWebStorm() {
  await apiService.openWebStorm(props.project.localPath).catch((err) => showError(err))
}

// README links open in the browser; in-page `#anchors` scroll as normal. Relative repo links are ignored.
function handleReadmeClick(e: MouseEvent) {
  const href = (e.target as HTMLElement)?.closest('a')?.getAttribute('href')
  if (!href || href.startsWith('#')) return
  e.preventDefault()
  if (/^https?:\/\//i.test(href)) apiService.openUrl(href).catch((err) => showError(err))
}

onMounted(() => {
  loadReadme()
})
</script>

<template>
  <div class="flex-1 flex flex-col overflow-hidden bg-[#0e1b22] text-[#bedae5]">
    <!-- Top Header -->
    <div class="p-6 border-b border-[#274758] flex items-center justify-between shrink-0">
      <div>
        <div class="flex items-center gap-2">
          <BookOpen class="w-5 h-5 text-[#3F32F1]" />
          <h2 class="text-lg font-bold text-white tracking-wide">Documentation & Readme</h2>
        </div>
        <p class="text-xs text-[#bedae5]/70 mt-1">
          In-repo README and documentation preview for onboarding and reference.
        </p>
      </div>

      <div class="flex items-center gap-2">
        <button
          @click="handleOpenInWebStorm"
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#274758] bg-[#182d38] hover:bg-[#274758]/50 text-xs text-[#bedae5] hover:text-white transition cursor-pointer"
        >
          <Code class="w-3.5 h-3.5 text-[#3F32F1]" />
          <span>Edit in WebStorm</span>
        </button>

        <button
          @click="loadReadme"
          class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#274758] bg-[#182d38] hover:bg-[#274758]/50 text-xs text-[#bedae5] hover:text-white transition cursor-pointer"
          :title="'Refresh README'"
        >
          <RefreshCw class="w-3.5 h-3.5 text-[#3F32F1]" :class="{ 'animate-spin': isLoading }" />
          <span>Refresh</span>
        </button>
      </div>
    </div>

    <!-- Markdown Content Viewer -->
    <div class="flex-1 overflow-y-auto p-8 max-w-4xl w-full mx-auto">
      <div v-if="isLoading" class="flex items-center justify-center py-20 text-xs text-[#bedae5]/60">
        <RefreshCw class="w-4 h-4 animate-spin text-[#3F32F1] mr-2" />
        Loading project README...
      </div>

      <div
        v-else-if="!rawMarkdown"
        class="border border-dashed border-[#274758] rounded-xl p-12 text-center space-y-3"
      >
        <FileQuestion class="w-10 h-10 text-[#bedae5]/40 mx-auto" />
        <h3 class="text-sm font-semibold text-white">No README.md Found</h3>
        <p class="text-xs text-[#bedae5]/60 max-w-md mx-auto">
          No README.md file was detected in the root of this project repository. Create one to document setup, architecture, and team workflows.
        </p>
      </div>

      <article
        v-else
        class="markdown-body space-y-4 text-sm leading-relaxed select-text"
        @click="handleReadmeClick"
        v-html="renderedHtml"
      ></article>
    </div>
  </div>
</template>

<style scoped>
:deep(.markdown-body) {
  color: #bedae5;
}

:deep(.markdown-body h1) {
  font-size: 1.75rem;
  font-weight: 700;
  color: #ffffff;
  border-bottom: 1px solid #274758;
  padding-bottom: 0.5rem;
  margin-top: 1.5rem;
  margin-bottom: 1rem;
}

:deep(.markdown-body h2) {
  font-size: 1.35rem;
  font-weight: 600;
  color: #ffffff;
  border-bottom: 1px solid #274758/60;
  padding-bottom: 0.4rem;
  margin-top: 1.25rem;
  margin-bottom: 0.75rem;
}

:deep(.markdown-body h3) {
  font-size: 1.15rem;
  font-weight: 600;
  color: #ffffff;
  margin-top: 1rem;
  margin-bottom: 0.5rem;
}

:deep(.markdown-body p) {
  margin-bottom: 1rem;
  line-height: 1.6;
}

:deep(.markdown-body a) {
  color: #3F32F1;
  text-decoration: underline;
  text-underline-offset: 3px;
}

:deep(.markdown-body a:hover) {
  color: #BE02F8;
}

:deep(.markdown-body pre) {
  background-color: #081014;
  border: 1px solid #274758;
  border-radius: 0.5rem;
  padding: 1rem;
  overflow-x: auto;
  margin: 1rem 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.85rem;
}

:deep(.markdown-body code) {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  background-color: #182d38;
  padding: 0.15rem 0.4rem;
  border-radius: 0.25rem;
  font-size: 0.85em;
  color: #bedae5;
  border: 1px solid #274758/50;
}

:deep(.markdown-body pre code) {
  background-color: transparent;
  padding: 0;
  border: none;
}

:deep(.markdown-body ul) {
  list-style-type: disc;
  padding-left: 1.5rem;
  margin-bottom: 1rem;
}

:deep(.markdown-body ol) {
  list-style-type: decimal;
  padding-left: 1.5rem;
  margin-bottom: 1rem;
}

:deep(.markdown-body li) {
  margin-bottom: 0.25rem;
}

:deep(.markdown-body blockquote) {
  border-left: 3px solid #3F32F1;
  background-color: rgba(24, 45, 56, 0.4);
  padding: 0.5rem 1rem;
  margin: 1rem 0;
  border-radius: 0 0.375rem 0.375rem 0;
  color: #bedae5;
}

:deep(.markdown-body table) {
  width: 100%;
  border-collapse: collapse;
  margin: 1rem 0;
}

:deep(.markdown-body th),
:deep(.markdown-body td) {
  border: 1px solid #274758;
  padding: 0.5rem 0.75rem;
  text-align: left;
}

:deep(.markdown-body th) {
  background-color: #182d38;
  color: #ffffff;
}

:deep(.markdown-body hr) {
  border: none;
  border-top: 1px solid #274758;
  margin: 2rem 0;
}
</style>
