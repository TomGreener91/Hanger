<template>
  <BaseModal
    size="2xl"
    title="Hub Merge Conflict Detected"
    subtitle="Both your workstation and the server changed these bookmarks. Choose which version to keep."
    @close="hubStore.dismissConflicts()"
  >
    <template #icon>
      <span class="border-accent/30 bg-accent/20 text-accent-fg rounded-lg border p-2">
        <AlertCircle class="size-4" />
      </span>
    </template>

    <div class="bg-bg-base space-y-4 p-5">
      <section
        v-for="conflict in hubStore.conflicts"
        :key="conflict.id"
        class="card space-y-3 p-4"
        :aria-label="`Conflict for ${conflict.local?.title || conflict.remote?.title}`"
      >
        <div class="flex items-center justify-between">
          <span class="text-text-strong font-mono text-xs font-semibold">
            Bookmark: {{ conflict.local?.title || conflict.remote?.title }}
          </span>
          <span class="badge border-accent/30 bg-accent/20 text-accent-fg"
            >Conflicting Changes</span
          >
        </div>

        <div class="grid grid-cols-2 gap-3">
          <button
            v-for="side in SIDES"
            :key="side.choice"
            class="focus-visible:ring-primary-fg flex cursor-pointer flex-col justify-between rounded-lg border p-3 text-start transition focus-visible:ring-2 focus-visible:outline-none"
            :class="decisionFor(conflict.id) === side.choice ? side.activeClass : IDLE_CLASS"
            :aria-pressed="decisionFor(conflict.id) === side.choice"
            @click="decisions[conflict.id] = side.choice"
          >
            <span class="w-full">
              <span class="mb-1.5 flex items-center justify-between">
                <span class="text-text-strong text-[11px] font-bold">{{ side.label }}</span>
                <span
                  v-if="decisionFor(conflict.id) === side.choice"
                  class="flex size-4 items-center justify-center rounded-full"
                  :class="side.checkClass"
                >
                  <Check class="size-2.5" />
                </span>
              </span>
              <template v-if="conflict[side.choice]">
                <span class="text-text-strong block truncate text-xs font-semibold">
                  {{ conflict[side.choice]?.title }}
                </span>
                <span class="text-text-subtle mt-0.5 block truncate font-mono text-[11px]">
                  {{ conflict[side.choice]?.url }}
                </span>
                <span
                  v-if="conflict[side.choice]?.category"
                  class="text-text-subtle mt-1 block text-[10px]"
                >
                  Category: {{ conflict[side.choice]?.category }}
                </span>
              </template>
              <span v-else class="text-text-subtle block text-xs italic">{{
                side.deletedText
              }}</span>
            </span>
            <span class="mt-3 text-[10px] font-medium" :class="side.actionClass">
              {{ side.actionText }}
            </span>
          </button>
        </div>

        <div v-if="conflict.local && conflict.remote" class="flex justify-end pt-1">
          <button
            class="hover:text-text-strong flex cursor-pointer items-center gap-1 text-[11px] transition"
            :class="
              decisionFor(conflict.id) === 'both' ? 'text-accent-fg font-bold' : 'text-text-muted'
            "
            :aria-pressed="decisionFor(conflict.id) === 'both'"
            @click="decisions[conflict.id] = 'both'"
          >
            <Copy class="size-3" />
            <span>
              {{ decisionFor(conflict.id) === 'both' ? 'Keeping both' : 'Keep both' }} as separate
              bookmarks
            </span>
          </button>
        </div>
      </section>
    </div>

    <template #footer>
      <span class="text-text-subtle me-auto text-xs">
        {{ hubStore.conflicts.length }}
        {{ hubStore.conflicts.length === 1 ? 'conflict' : 'conflicts' }} to resolve
      </span>
      <button class="btn-secondary" @click="hubStore.dismissConflicts()">Cancel</button>
      <button class="btn-primary" @click="handleApply">
        <span>Apply Resolution &amp; Sync</span>
        <ArrowRight class="size-3.5" />
      </button>
    </template>
  </BaseModal>
</template>

<script setup lang="ts">
  import { ref } from 'vue';
  import { AlertCircle, ArrowRight, Check, Copy } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import { useCurrentProject } from '@/composables/useCurrentProject';
  import { useHubStore } from '@/stores/hub.store';
  import type { ConflictResolution } from '@/types';

  const IDLE_CLASS = 'border-border bg-bg-subtle hover:border-text-subtle';
  const SIDES = [
    {
      choice: 'local',
      label: 'Local Workstation',
      deletedText: 'Deleted locally',
      actionText: 'Keep Local Changes',
      activeClass: 'border-primary bg-primary/15 shadow-xs',
      checkClass: 'bg-primary text-white',
      actionClass: 'text-primary-fg',
    },
    {
      choice: 'remote',
      label: 'Server (portal.json)',
      deletedText: 'Deleted on server',
      actionText: 'Accept Server Changes',
      activeClass: 'border-success bg-success/15 shadow-xs',
      checkClass: 'bg-success text-black',
      actionClass: 'text-success',
    },
  ] as const;

  const hubStore = useHubStore();
  const { projectId } = useCurrentProject();

  // conflictId -> chosen resolution; anything not clicked defaults to the server copy
  const decisions = ref<Record<string, ConflictResolution>>({});

  /** The decision shown (and sent) for a conflict. */
  const decisionFor = (id: string): ConflictResolution => decisions.value[id] ?? 'remote';

  /** Send a decision for every conflict, including the shown defaults the user didn't click. */
  function handleApply() {
    if (!projectId.value) return;
    const resolutions = Object.fromEntries(
      hubStore.conflicts.map((c) => [c.id, decisionFor(c.id)]),
    );
    void hubStore.resolveConflicts(projectId.value, resolutions);
  }
</script>
