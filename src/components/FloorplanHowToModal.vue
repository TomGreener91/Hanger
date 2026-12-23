<template>
  <BaseModal
    size="2xl"
    title="How to set up and update the floorplan"
    :subtitle="project.name"
    @close="emit('close')"
  >
    <template #icon>
      <MapIcon class="text-primary-fg size-4" />
    </template>

    <div class="space-y-3 p-5 text-xs">
      <h3 class="text-text-strong font-semibold">1. Install the floorplan skill (once)</h3>
      <p class="text-text-muted">
        You need Node.js 18 or newer. Run the lines for your agent in a terminal, then start a new
        session. The source is at
        <span class="font-mono select-all">{{ SKILL_URL }}</span>
      </p>
      <div v-for="agent in INSTALLS" :key="agent.name" class="space-y-1">
        <h4 class="text-text-main font-medium">{{ agent.name }}</h4>
        <pre
          class="border-border bg-bg-base text-text-strong rounded-lg border p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap select-all"
          >{{ agent.commands }}</pre>
      </div>

      <h3 class="text-text-strong pt-2 font-semibold">2. Update the map</h3>
      <p class="text-text-muted">
        Hangar doesn't run this itself. Open this project's folder in your agent and paste the
        prompt below. It rebuilds the map, commits it and pushes it for the team.
      </p>
      <pre
        class="border-border bg-bg-base text-text-strong rounded-lg border p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap select-all"
        >{{ PROMPT }}</pre>
      <p v-if="copyError" class="text-warning" role="alert">{{ copyError }}</p>
    </div>

    <template #footer>
      <button type="button" class="btn-secondary" @click="emit('close')">Close</button>
      <button type="button" class="btn-primary" @click="copy">
        <Check v-if="isCopied" class="size-3.5" />
        <Copy v-else class="size-3.5" />
        <span aria-live="polite">{{ isCopied ? 'Copied' : 'Copy prompt' }}</span>
      </button>
    </template>
  </BaseModal>
</template>

<script setup lang="ts">
  import { onBeforeUnmount, ref } from 'vue';
  import { Check, Copy, Map as MapIcon } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import type { ProjectEntry } from '@/types';

  defineProps<{ project: ProjectEntry }>();
  const emit = defineEmits<{ (e: 'close'): void }>();

  const SKILL_URL = 'https://github.com/TomGreener91/floorplan';
  const INSTALLS = [
    { name: 'Antigravity', commands: `agy plugin install ${SKILL_URL}` },
    {
      name: 'Claude Code',
      commands: `claude plugin marketplace add TomGreener91/floorplan
claude plugin install floorplan@floorplan`,
    },
    {
      name: 'Codex',
      commands: `codex plugin marketplace add TomGreener91/floorplan
codex plugin add floorplan@floorplan`,
    },
  ];

  // floorplan/ ignores itself, hence the -f
  const PROMPT = `Update this project's floorplan, then commit and push it.

1. Use the floorplan skill: create the map if there is none, otherwise refresh it. Describe every new or changed file.
2. Rebuild until no files are unassigned, every file and route has a description, and nothing needs review.
3. Run: node floorplan/serve.mjs --export floorplan/map.html
4. Stage only these, with -f because floorplan/ ignores itself:
   git add -f floorplan/architecture.json floorplan/descriptions floorplan/map.html
   If floorplan/custom-flows.json exists, add it the same way. Stage nothing else in floorplan/.
5. Commit only those files as "docs: update floorplan", even if other changes are already staged.
6. Push the current branch. If the push is rejected, stop and tell me; don't force it.`;

  const isCopied = ref(false);
  const copyError = ref('');
  let resetTimer: ReturnType<typeof setTimeout> | undefined;

  async function copy() {
    copyError.value = '';
    try {
      await navigator.clipboard.writeText(PROMPT);
      isCopied.value = true;
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => (isCopied.value = false), 1800);
    } catch {
      // Inline: the app's notice banner sits behind a modal dialog
      copyError.value = 'Could not copy. Click the prompt to select it, then copy it yourself.';
    }
  }

  onBeforeUnmount(() => clearTimeout(resetTimer));
</script>
