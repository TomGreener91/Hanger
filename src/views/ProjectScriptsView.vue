<template>
  <main class="flex flex-1 flex-col overflow-hidden">
    <header class="page-header">
      <div>
        <div class="flex items-center gap-2">
          <Terminal class="text-primary-fg size-5" />
          <h2>Project Run Scripts</h2>
        </div>
        <p class="text-text-muted mt-1 text-xs">
          Runs the project's npm scripts. Your tools load the project's .env files themselves.
        </p>
      </div>
      <button
        v-if="project.localPath"
        class="btn-secondary"
        title="Reload package.json scripts"
        @click="loadScripts"
      >
        <RefreshCw class="text-primary-fg size-3.5" :class="{ 'animate-spin': isLoadingScripts }" />
        <span>Refresh</span>
      </button>
    </header>

    <LocalRepoRequired
      v-if="!project.localPath"
      :project-id="project.id"
      :project-name="project.name"
    />

    <div v-else class="flex flex-1 flex-col overflow-hidden md:flex-row">
      <section
        class="border-border w-full space-y-2.5 overflow-y-auto border-b p-4 md:w-72 md:border-e md:border-b-0 lg:w-96"
        aria-labelledby="scripts-heading"
      >
        <h3 id="scripts-heading" class="section-label mb-2 px-1 text-[11px]">
          Discovered Scripts (package.json)
        </h3>

        <p
          v-if="scripts.length === 0 && !isLoadingScripts"
          class="border-border text-text-subtle rounded-xl border border-dashed p-4 text-center text-xs"
        >
          No scripts found in package.json.
        </p>

        <div
          v-for="script in scripts"
          :key="script.name"
          class="card hover:border-primary/50 flex flex-col gap-2 p-3 transition"
        >
          <div class="flex items-center justify-between">
            <span class="flex items-center gap-2">
              <FileCode2 class="text-primary-fg size-4" />
              <span class="text-text-strong font-mono text-sm font-semibold">{{
                script.name
              }}</span>
            </span>
            <button
              v-if="session.runningScript === script.name"
              class="btn-danger"
              @click="scriptsStore.stop(project.id)"
            >
              <Square class="size-3 fill-current" />
              <span>Stop</span>
            </button>
            <button
              v-else
              class="btn-solid py-1"
              :disabled="session.runningScript !== null"
              @click="scriptsStore.run(project.id, script.name)"
            >
              <Play class="size-3 fill-current" />
              <span>Run</span>
            </button>
          </div>
          <code
            class="border-border/50 bg-bg-base text-text-subtle truncate rounded border px-2 py-1 font-mono text-[11px]"
            :title="script.command"
          >
            {{ script.command }}
          </code>
        </div>
      </section>

      <section
        class="bg-bg-console flex flex-1 flex-col overflow-hidden"
        aria-label="Console output"
      >
        <div
          class="border-border bg-bg-base flex items-center justify-between border-b px-4 py-2 text-xs"
        >
          <span class="flex items-center gap-2">
            <span
              class="size-2 rounded-full"
              :class="session.runningScript ? 'bg-success animate-pulse' : 'bg-text-subtle'"
            />
            <span class="text-text-strong font-mono text-[11px]">
              {{
                session.runningScript
                  ? `Running: npm run ${session.runningScript}`
                  : 'Console Output (Idle)'
              }}
            </span>
          </span>

          <span class="flex items-center gap-3 text-[11px]">
            <button
              class="flex cursor-pointer items-center gap-1 transition"
              :class="isAutoScrolling ? 'text-success' : 'text-text-subtle hover:text-text-main'"
              :aria-pressed="isAutoScrolling"
              @click="isAutoScrolling = !isAutoScrolling"
            >
              <ArrowDown class="size-3" />
              <span>Auto-scroll</span>
            </button>
            <button
              class="text-text-subtle hover:text-text-strong flex cursor-pointer items-center gap-1 transition disabled:opacity-40"
              :disabled="session.lines.length === 0"
              @click="copyAllLogs"
            >
              <component
                :is="isCopied ? Check : Copy"
                class="size-3"
                :class="{ 'text-success': isCopied }"
              />
              <span>{{ isCopied ? 'Copied!' : 'Copy' }}</span>
            </button>
            <button
              class="text-text-subtle hover:text-text-strong flex cursor-pointer items-center gap-1 transition disabled:opacity-40"
              :disabled="session.lines.length === 0"
              @click="scriptsStore.clear(project.id)"
            >
              <Trash2 class="size-3" />
              <span>Clear</span>
            </button>
          </span>
        </div>

        <div
          ref="logContainer"
          class="flex-1 overflow-y-auto p-4 font-mono text-[12px] leading-5 select-text"
          @click="handleConsoleClick"
        >
          <p v-if="session.lines.length === 0" class="text-text-subtle py-8 text-center italic">
            Click "Run" on any script to start it here.
          </p>
          <!-- ansiToHtml escapes all script output before adding its own markup -->
          <div
            v-for="line in session.lines"
            :key="line.id"
            class="min-h-5 break-all whitespace-pre-wrap"
            :class="line.isError ? 'text-danger' : 'text-text-main'"
            v-html="line.html"
          />
        </div>
      </section>
    </div>
  </main>
</template>

<script setup lang="ts">
  import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue';
  import {
    ArrowDown,
    Check,
    Copy,
    FileCode2,
    Play,
    RefreshCw,
    Square,
    Terminal,
    Trash2,
  } from '@lucide/vue';
  import LocalRepoRequired from '@/components/LocalRepoRequired.vue';
  import { portalService } from '@/services/portal.service';
  import { useNoticeStore } from '@/stores/notice.store';
  import { useScriptsStore } from '@/stores/scripts.store';
  import type { ProjectEntry, ProjectScript } from '@/types';

  const { project } = defineProps<{ project: ProjectEntry }>();

  const scriptsStore = useScriptsStore();
  const noticeStore = useNoticeStore();

  const scripts = ref<ProjectScript[]>([]);
  const isLoadingScripts = ref(false);
  const isAutoScrolling = ref(true);
  const isCopied = ref(false);
  const logContainer = useTemplateRef<HTMLDivElement>('logContainer');

  const session = computed(() => scriptsStore.session(project.id));

  /** Read npm scripts from the project's package.json. */
  async function loadScripts() {
    if (!project.localPath) {
      scripts.value = [];
      return;
    }
    isLoadingScripts.value = true;
    try {
      scripts.value = await portalService.getScripts(project.localPath);
    } catch (err) {
      noticeStore.showError(err, 'Could not load package.json scripts');
    } finally {
      isLoadingScripts.value = false;
    }
  }

  /** Copy the whole console as plain text. */
  async function copyAllLogs() {
    try {
      await navigator.clipboard.writeText(session.value.lines.map((l) => l.raw).join('\n'));
      isCopied.value = true;
      setTimeout(() => (isCopied.value = false), 1500);
    } catch (err) {
      noticeStore.showError(err, 'Could not copy to clipboard');
    }
  }

  /** Open console URLs (e.g. the dev server address) in the default browser. */
  function handleConsoleClick(event: MouseEvent) {
    const link = (event.target as HTMLElement | null)?.closest<HTMLElement>('.console-url');
    const url = link?.dataset.url;
    if (!url) return;
    event.preventDefault();
    portalService.openUrl(url).catch((err: unknown) => noticeStore.showError(err));
  }

  /** Keep the newest output in view while auto-scroll is on. */
  async function scrollToBottom() {
    if (!isAutoScrolling.value) return;
    await nextTick();
    if (logContainer.value) logContainer.value.scrollTop = logContainer.value.scrollHeight;
  }

  watch(
    () => session.value.lines.length,
    () => void scrollToBottom(),
  );

  onMounted(() => {
    scriptsStore.ensureListening();
    void loadScripts();
    void scrollToBottom();
  });
</script>
