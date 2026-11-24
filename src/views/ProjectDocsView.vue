<template>
  <main class="flex flex-1 flex-col overflow-hidden">
    <header class="page-header">
      <div>
        <div class="flex items-center gap-2">
          <BookOpen class="text-primary-fg size-5" />
          <h2>Documentation &amp; Readme</h2>
        </div>
        <p class="text-text-muted mt-1 text-xs">
          In-repo README preview for onboarding and reference.
        </p>
      </div>
      <div v-if="project.localPath" class="flex items-center gap-2">
        <button class="btn-secondary" @click="openInWebStorm">
          <Code class="text-primary-fg size-3.5" />
          <span>Edit in WebStorm</span>
        </button>
        <button class="btn-secondary" title="Reload README" @click="loadReadme">
          <RefreshCw class="text-primary-fg size-3.5" :class="{ 'animate-spin': isLoading }" />
          <span>Refresh</span>
        </button>
      </div>
    </header>

    <LocalRepoRequired
      v-if="!project.localPath"
      :project-id="project.id"
      :project-name="project.name"
    />

    <div v-else class="mx-auto w-full max-w-4xl flex-1 overflow-y-auto p-8">
      <p v-if="isLoading" class="text-text-subtle flex items-center justify-center py-20 text-xs">
        <RefreshCw class="text-primary-fg me-2 size-4 animate-spin" />
        Loading project README...
      </p>

      <div
        v-else-if="!rawMarkdown"
        class="border-border space-y-3 rounded-xl border border-dashed p-12 text-center"
      >
        <FileQuestion class="text-text-subtle mx-auto size-10" />
        <h3>No README.md Found</h3>
        <p class="text-text-subtle mx-auto max-w-md text-xs">
          No README.md was found in the root of this repository. Create one to document setup,
          architecture, and team workflows.
        </p>
      </div>

      <!-- The CSP blocks any script in README HTML; links are routed through handleReadmeClick -->
      <article
        v-else
        class="markdown-body prose prose-sm prose-invert max-w-none select-text"
        @click="handleReadmeClick"
        v-html="renderedHtml"
      />
    </div>
  </main>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref } from 'vue';
  import { marked } from 'marked';
  import DOMPurify from 'dompurify';
  import { BookOpen, Code, FileQuestion, RefreshCw } from '@lucide/vue';
  import LocalRepoRequired from '@/components/LocalRepoRequired.vue';
  import { portalService } from '@/services/portal.service';
  import { useNoticeStore } from '@/stores/notice.store';
  import type { ProjectEntry } from '@/types';

  const { project } = defineProps<{ project: ProjectEntry }>();

  const noticeStore = useNoticeStore();
  const rawMarkdown = ref('');
  const isLoading = ref(false);

  // READMEs come from repositories: the CSP already blocks scripts, sanitising is the second layer
  const renderedHtml = computed(() =>
    rawMarkdown.value
      ? DOMPurify.sanitize(marked.parse(rawMarkdown.value, { async: false }), {
          FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select'],
        })
      : '',
  );

  /** Read the project's README.md. */
  async function loadReadme() {
    if (!project.localPath) {
      rawMarkdown.value = '';
      return;
    }
    isLoading.value = true;
    try {
      rawMarkdown.value = await portalService.getReadme(project.localPath);
    } catch (err) {
      noticeStore.showError(err, 'Could not load README');
      rawMarkdown.value = '';
    } finally {
      isLoading.value = false;
    }
  }

  /** Open the project in WebStorm. */
  function openInWebStorm() {
    portalService
      .openWebStorm(project.localPath)
      .catch((err: unknown) => noticeStore.showError(err));
  }

  /** README links open in the browser; `#anchors` scroll as normal; relative repo links are ignored. */
  function handleReadmeClick(event: MouseEvent) {
    const href = (event.target as HTMLElement | null)?.closest('a')?.getAttribute('href');
    if (!href || href.startsWith('#')) return;
    event.preventDefault();
    if (/^https?:\/\//i.test(href)) {
      portalService.openUrl(href).catch((err: unknown) => noticeStore.showError(err));
    }
  }

  onMounted(() => {
    void loadReadme();
  });
</script>
