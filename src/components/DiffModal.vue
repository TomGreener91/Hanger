<script setup lang="ts">
import { computed } from 'vue'
import { X, ArrowDownCircle, ArrowUpCircle, FileText } from 'lucide-vue-next'
import { diffLines, type Change } from 'diff'

const props = defineProps<{
  show: boolean
  filePath: string
  localContent: string
  remoteContent: string
  isSyncing: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'sync', direction: 'push' | 'pull'): void
}>()

const diffParts = computed<Change[]>(() => {
  return diffLines(props.remoteContent || '', props.localContent || '')
})

const stats = computed(() => {
  let added = 0
  let removed = 0
  diffParts.value.forEach((part) => {
    const lines = part.value.split('\n').filter(Boolean).length
    if (part.added) added += lines
    if (part.removed) removed += lines
  })
  return { added, removed }
})
</script>

<template>
  <div v-if="show" class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4">
    <div class="w-full max-w-4xl bg-[#182d38] border border-[#274758] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in fade-in zoom-in-95 duration-150">
      <!-- Modal Header -->
      <div class="px-5 py-3.5 border-b border-[#274758] flex items-center justify-between bg-[#12222b]">
        <div class="flex items-center gap-3">
          <div class="p-2 rounded-lg bg-[#3F32F1]/20 text-[#3F32F1] border border-[#3F32F1]/30">
            <FileText class="w-4 h-4" />
          </div>
          <div>
            <div class="flex items-center gap-2">
              <h3 class="text-sm font-semibold text-white font-mono">{{ filePath }}</h3>
              <span class="text-[11px] px-2 py-0.5 rounded bg-[#3F32F1]/20 border border-[#3F32F1]/40 text-[#BEDAE5] font-mono">
                +{{ stats.added }} / -{{ stats.removed }} lines
              </span>
            </div>
            <p class="text-xs text-[#bedae5]/70">Comparing Local Workstation vs Remote Network Share</p>
          </div>
        </div>

        <button
          @click="emit('close')"
          class="p-1.5 rounded-lg text-[#bedae5]/70 hover:text-white hover:bg-[#284859] transition cursor-pointer"
        >
          <X class="w-4 h-4" />
        </button>
      </div>

      <!-- Diff Legend -->
      <div class="px-5 py-2 bg-[#0e1b22] border-b border-[#274758] flex items-center justify-between text-xs text-[#bedae5]/70">
        <div class="flex items-center gap-4">
          <span class="flex items-center gap-1.5">
            <span class="w-2.5 h-2.5 rounded bg-[#05E560]/30 border border-[#05E560]"></span>
            <span>Local Addition (Push will write this to server)</span>
          </span>
          <span class="flex items-center gap-1.5">
            <span class="w-2.5 h-2.5 rounded bg-[#BE02F8]/30 border border-[#BE02F8]"></span>
            <span>Remote Addition (Pull will update local with this)</span>
          </span>
        </div>
        <div class="text-[11px] text-[#bedae5]/50 font-mono">
          Base: Network Share
        </div>
      </div>

      <!-- Diff Content Window -->
      <div class="flex-1 overflow-y-auto p-4 bg-[#0e1b22] font-mono text-xs leading-relaxed space-y-0.5">
        <template v-for="(part, index) in diffParts" :key="index">
          <div
            v-for="(line, lineIdx) in part.value.split('\n').slice(0, -1)"
            :key="lineIdx"
            class="px-3 py-0.5 rounded-sm flex items-start gap-3 select-text"
            :class="{
              'bg-[#05E560]/15 text-[#05E560] border-l-2 border-[#05E560]': part.added,
              'bg-[#BE02F8]/15 text-[#BE02F8] border-l-2 border-[#BE02F8]': part.removed,
              'text-[#bedae5]/80 hover:bg-[#182d38]/60': !part.added && !part.removed
            }"
          >
            <span class="w-4 select-none shrink-0 font-bold opacity-60">
              {{ part.added ? '+' : part.removed ? '-' : ' ' }}
            </span>
            <span class="break-all whitespace-pre-wrap">{{ line || ' ' }}</span>
          </div>
        </template>
      </div>

      <!-- Modal Footer -->
      <div class="px-5 py-3 border-t border-[#274758] bg-[#12222b] flex items-center justify-between">
        <span class="text-xs text-[#bedae5]/60">
          Pushing automatically snapshots existing share file into <code class="text-[#3F32F1]">.history/</code>
        </span>

        <div class="flex items-center gap-2.5">
          <button
            @click="emit('close')"
            class="px-3 py-1.5 rounded-lg border border-[#274758] hover:bg-[#182d38] text-[#bedae5] text-xs font-medium transition cursor-pointer"
          >
            Cancel
          </button>

          <button
            @click="emit('sync', 'pull')"
            :disabled="isSyncing"
            class="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#182d38] hover:bg-[#1f3947] border border-[#274758] text-[#BEDAE5] text-xs font-medium transition cursor-pointer disabled:opacity-50"
          >
            <ArrowDownCircle class="w-3.5 h-3.5" />
            <span>Pull to Local</span>
          </button>

          <button
            @click="emit('sync', 'push')"
            :disabled="isSyncing"
            class="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-[#3F32F1] to-[#BE02F8] hover:opacity-95 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50 shadow-md shadow-[#3F32F1]/30"
          >
            <ArrowUpCircle class="w-3.5 h-3.5" />
            <span>Push to Server</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
