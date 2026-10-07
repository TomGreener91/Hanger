<script setup lang="ts">
import { ref } from 'vue'
import { AlertCircle, X, Check, ArrowRight, Copy } from 'lucide-vue-next'
import type { ConflictResolution, LinkConflict } from '../types'

const props = defineProps<{
  conflicts: LinkConflict[]
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'resolve', resolutions: Record<string, ConflictResolution>): void
}>()

// Map of conflictId -> chosen resolution; anything not clicked defaults to the server copy
const decisions = ref<Record<string, ConflictResolution>>({})
const decisionFor = (id: string): ConflictResolution => decisions.value[id] ?? 'remote'

function setDecision(id: string, choice: ConflictResolution) {
  decisions.value[id] = choice
}

function handleApply() {
  // Send the shown default for every conflict the user didn't click
  emit('resolve', Object.fromEntries(props.conflicts.map((c) => [c.id, decisionFor(c.id)])))
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4">
    <div class="w-full max-w-2xl bg-[#182d38] border border-[#274758] rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in fade-in zoom-in-95 duration-150">
      <!-- Modal Header -->
      <div class="px-5 py-3.5 border-b border-[#274758] flex items-center justify-between bg-[#12222b]">
        <div class="flex items-center gap-3">
          <div class="p-2 rounded-lg bg-[#BE02F8]/20 text-[#BE02F8] border border-[#BE02F8]/30">
            <AlertCircle class="w-4 h-4" />
          </div>
          <div>
            <h3 class="text-sm font-semibold text-white">Hub Merge Conflict Detected</h3>
            <p class="text-xs text-[#bedae5]/70">
              Both your local workstation and the server were modified. Select which version to keep.
            </p>
          </div>
        </div>

        <button
          @click="emit('close')"
          class="p-1.5 rounded-lg text-[#bedae5]/70 hover:text-white hover:bg-[#284859] transition cursor-pointer"
        >
          <X class="w-4 h-4" />
        </button>
      </div>

      <!-- Conflicts List -->
      <div class="flex-1 overflow-y-auto p-5 space-y-4 bg-[#0e1b22]">
        <div
          v-for="conflict in conflicts"
          :key="conflict.id"
          class="p-4 bg-[#182d38] border border-[#274758] rounded-xl space-y-3"
        >
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold text-white font-mono">
              Bookmark: {{ conflict.local?.title || conflict.remote?.title }}
            </span>
            <span class="text-[10px] px-2 py-0.5 rounded bg-[#BE02F8]/20 text-[#BE02F8] border border-[#BE02F8]/30 font-medium">
              Conflicting Changes
            </span>
          </div>

          <!-- Side-by-side Options -->
          <div class="grid grid-cols-2 gap-3">
            <!-- Local Option -->
            <div
              @click="setDecision(conflict.id, 'local')"
              class="p-3 rounded-lg border transition cursor-pointer flex flex-col justify-between"
              :class="[
                decisionFor(conflict.id) === 'local'
                  ? 'bg-[#3F32F1]/15 border-[#3F32F1] shadow-xs'
                  : 'bg-[#12222b] border-[#274758] hover:border-[#bedae5]/30'
              ]"
            >
              <div>
                <div class="flex items-center justify-between mb-1.5">
                  <span class="text-[11px] font-bold text-white">Local Workstation</span>
                  <span
                    v-if="decisionFor(conflict.id) === 'local'"
                    class="w-4 h-4 rounded-full bg-[#3F32F1] text-white flex items-center justify-center"
                  >
                    <Check class="w-2.5 h-2.5" />
                  </span>
                </div>
                <template v-if="conflict.local">
                  <div class="text-xs font-semibold text-white truncate">{{ conflict.local.title }}</div>
                  <div class="text-[11px] text-[#bedae5]/60 truncate font-mono mt-0.5">{{ conflict.local.url }}</div>
                  <div v-if="conflict.local.category" class="text-[10px] text-[#bedae5]/40 mt-1">
                    Category: {{ conflict.local.category }}
                  </div>
                </template>
                <div v-else class="text-xs italic text-[#bedae5]/60">Deleted locally</div>
              </div>
              <div class="mt-3 text-[10px] text-[#3F32F1] font-medium">
                Keep Local Changes
              </div>
            </div>

            <!-- Remote Option -->
            <div
              @click="setDecision(conflict.id, 'remote')"
              class="p-3 rounded-lg border transition cursor-pointer flex flex-col justify-between"
              :class="[
                decisionFor(conflict.id) === 'remote'
                  ? 'bg-[#05E560]/15 border-[#05E560] shadow-xs'
                  : 'bg-[#12222b] border-[#274758] hover:border-[#bedae5]/30'
              ]"
            >
              <div>
                <div class="flex items-center justify-between mb-1.5">
                  <span class="text-[11px] font-bold text-white">Server (portal.json)</span>
                  <span
                    v-if="decisionFor(conflict.id) === 'remote'"
                    class="w-4 h-4 rounded-full bg-[#05E560] text-black flex items-center justify-center font-bold"
                  >
                    <Check class="w-2.5 h-2.5" />
                  </span>
                </div>
                <template v-if="conflict.remote">
                  <div class="text-xs font-semibold text-white truncate">{{ conflict.remote.title }}</div>
                  <div class="text-[11px] text-[#bedae5]/60 truncate font-mono mt-0.5">{{ conflict.remote.url }}</div>
                  <div v-if="conflict.remote.category" class="text-[10px] text-[#bedae5]/40 mt-1">
                    Category: {{ conflict.remote.category }}
                  </div>
                </template>
                <div v-else class="text-xs italic text-[#bedae5]/60">Deleted on server</div>
              </div>
              <div class="mt-3 text-[10px] text-[#05E560] font-medium">
                Accept Server Changes
              </div>
            </div>
          </div>

          <!-- Keep Both Action -->
          <div v-if="conflict.local && conflict.remote" class="pt-1 flex items-center justify-end">
            <button
              @click="setDecision(conflict.id, 'both')"
              class="text-[11px] text-[#bedae5]/70 hover:text-white flex items-center gap-1 cursor-pointer transition"
              :class="{ 'text-[#BE02F8] font-bold': decisionFor(conflict.id) === 'both' }"
            >
              <Copy class="w-3 h-3" />
              <span>{{ decisionFor(conflict.id) === 'both' ? 'Keeping Both as Separate Bookmarks' : 'Keep Both as Separate Bookmarks' }}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Modal Footer -->
      <div class="px-5 py-3 border-t border-[#274758] bg-[#12222b] flex items-center justify-between">
        <span class="text-xs text-[#bedae5]/60">
          {{ conflicts.length }} {{ conflicts.length === 1 ? 'conflict' : 'conflicts' }} to resolve
        </span>

        <div class="flex items-center gap-2.5">
          <button
            @click="emit('close')"
            class="px-3 py-1.5 rounded-lg border border-[#274758] hover:bg-[#182d38] text-[#bedae5] text-xs font-medium transition cursor-pointer"
          >
            Cancel
          </button>

          <button
            @click="handleApply"
            class="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-gradient-to-r from-[#3F32F1] to-[#BE02F8] hover:opacity-95 text-white text-xs font-semibold transition cursor-pointer shadow-md shadow-[#3F32F1]/30"
          >
            <span>Apply Resolution &amp; Sync</span>
            <ArrowRight class="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
