<script setup lang="ts">
import { ref } from 'vue'
import { X, HardDrive, CheckCircle2 } from 'lucide-vue-next'

const props = defineProps<{
  networkRoot: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'save-settings', newRoot: string): void
}>()

const rootInput = ref(props.networkRoot)

// App closes the modal once the new root is saved
function handleSave() {
  if (rootInput.value.trim()) emit('save-settings', rootInput.value.trim())
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4">
    <div class="w-full max-w-md bg-[#182d38] border border-[#274758] rounded-xl shadow-2xl overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150">
      <div class="px-5 py-4 border-b border-[#274758] flex items-center justify-between bg-[#12222b]">
        <div class="flex items-center gap-2.5">
          <HardDrive class="w-4 h-4 text-[#3F32F1]" />
          <h3 class="text-sm font-semibold text-white">Network Share Storage</h3>
        </div>
        <button @click="emit('close')" class="p-1 rounded-lg text-[#bedae5]/70 hover:text-white hover:bg-[#284859] transition cursor-pointer">
          <X class="w-4 h-4" />
        </button>
      </div>

      <div class="p-5 space-y-4">
        <div>
          <label class="block text-xs font-medium text-[#bedae5] mb-1">Network Share Base Path</label>
          <input
            v-model="rootInput"
            type="text"
            placeholder="O:\Environment\...\Development_Envs"
            class="w-full bg-[#0e1b22] border border-[#274758] rounded-lg px-3 py-2 text-xs text-white font-mono placeholder-[#bedae5]/40 focus:outline-none focus:border-[#3F32F1]"
          />
          <p class="text-[11px] text-[#bedae5]/60 mt-1.5 leading-normal">
            Root network storage folder where team secret files and automatic snapshots are mirrored.
          </p>
        </div>

        <div class="p-3 rounded-lg bg-[#0e1b22] border border-[#274758] text-xs text-[#bedae5]/80 space-y-1">
          <div class="font-medium text-white flex items-center gap-1.5">
            <CheckCircle2 class="w-3.5 h-3.5 text-[#05E560]" />
            <span>Automatic Snapshot Protection</span>
          </div>
          <p class="text-[11px] text-[#bedae5]/60">
            Before overwriting any secret file on the share, a timestamped snapshot is archived in <code class="text-[#3F32F1]">.history/</code>.
          </p>
        </div>
      </div>

      <div class="px-5 py-3 border-t border-[#274758] bg-[#12222b] flex items-center justify-end gap-2">
        <button
          @click="emit('close')"
          class="px-3.5 py-1.5 rounded-lg border border-[#274758] hover:bg-[#182d38] text-[#bedae5] text-xs font-medium transition cursor-pointer"
        >
          Cancel
        </button>
        <button
          @click="handleSave"
          class="px-4 py-1.5 rounded-lg bg-gradient-to-r from-[#3F32F1] to-[#BE02F8] hover:opacity-95 text-white text-xs font-semibold transition cursor-pointer shadow-md shadow-[#3F32F1]/30"
        >
          Save Changes
        </button>
      </div>
    </div>
  </div>
</template>
