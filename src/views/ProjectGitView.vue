<template>
  <main class="flex flex-1 flex-col overflow-hidden">
    <header class="page-header">
      <div>
        <h2>Git</h2>
        <p class="page-subtitle">Branch, upstream and uncommitted changes in this clone</p>
      </div>
      <div v-if="isLinked" class="flex items-center gap-2">
        <button
          class="btn-secondary"
          title="Open the project in WebStorm to commit, stash or switch branch"
          @click="openInIde"
        >
          <Code class="size-3.5" />
          <span>Open in WebStorm</span>
        </button>
        <button
          class="btn-secondary"
          title="git fetch --prune: update what the server has, without changing your files"
          :disabled="isBusy"
          @click="fetchFromOrigin"
        >
          <CloudDownload class="size-3.5" :class="{ 'motion-safe:animate-pulse': isFetching }" />
          <span>{{ isFetching ? 'Fetching...' : 'Fetch' }}</span>
        </button>
        <button
          class="btn-secondary"
          title="Re-read the working tree"
          :disabled="isBusy"
          @click="load"
        >
          <RefreshCw class="size-3.5" :class="{ 'animate-spin': isLoading }" />
          <span>Refresh</span>
        </button>
      </div>
    </header>

    <LocalRepoRequired v-if="!isLinked" :project-id="project.id" :project-name="project.name" />

    <div v-else-if="status" class="flex-1 space-y-6 overflow-y-auto p-6">
      <section class="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="Repository summary">
        <div class="card space-y-1 p-3">
          <h3 class="section-label text-[11px]">Branch</h3>
          <p
            class="text-text-strong truncate font-mono text-sm font-semibold"
            :title="status.branch"
          >
            {{ status.branch }}
          </p>
          <p class="text-text-subtle truncate font-mono text-[11px]">
            {{ status.upstream ? `tracks ${status.upstream}` : 'No upstream branch' }}
          </p>
        </div>

        <div class="card space-y-1 p-3">
          <h3 class="section-label text-[11px]">Upstream</h3>
          <p class="text-text-strong flex items-center gap-3 text-sm font-semibold">
            <template v-if="!status.upstream">—</template>
            <template v-else-if="!status.ahead && !status.behind">Up to date</template>
            <template v-else>
              <span
                v-if="status.behind"
                class="text-git flex items-center gap-1"
                :title="`${status.behind} commits on the server you don't have`"
              >
                <ArrowDown class="size-3.5" />{{ status.behind }} to pull
              </span>
              <span
                v-if="status.ahead"
                class="text-primary-fg flex items-center gap-1"
                :title="`${status.ahead} local commits not on the server`"
              >
                <ArrowUp class="size-3.5" />{{ status.ahead }} to push
              </span>
            </template>
          </p>
          <p class="text-text-subtle text-[11px]">
            {{
              status.lastFetchedAt
                ? `As of last fetch, ${formatTimeAgo(status.lastFetchedAt)}`
                : 'Never fetched'
            }}
          </p>
        </div>

        <div class="card space-y-1 p-3">
          <h3 class="section-label text-[11px]">Changes</h3>
          <p class="text-sm font-semibold" :class="status.isClean ? 'text-success' : 'text-git'">
            {{
              status.isClean
                ? 'Clean'
                : `${status.modifiedCount} ${status.modifiedCount === 1 ? 'file' : 'files'}`
            }}
          </p>
          <p class="text-text-subtle truncate text-[11px]">
            {{ areaBreakdown || 'Nothing to commit' }}
          </p>
        </div>

        <div class="card min-w-0 space-y-1 p-3">
          <div class="flex items-center justify-between gap-2">
            <h3 class="section-label text-[11px]">Origin</h3>
            <button
              v-if="remoteUrl"
              type="button"
              class="icon-btn p-0.5"
              :aria-label="isCopied ? 'Copied origin URL' : 'Copy origin URL'"
              :title="isCopied ? 'Copied' : 'Copy origin URL'"
              @click="copyRemote"
            >
              <Check v-if="isCopied" class="text-success size-3.5" />
              <Copy v-else class="size-3.5" />
            </button>
          </div>
          <p
            class="text-text-main truncate font-mono text-[11px] select-all"
            :title="remoteUrl || undefined"
          >
            {{ remoteUrl || 'No origin remote' }}
          </p>
        </div>
      </section>

      <div
        v-if="status.isClean"
        class="border-border text-text-subtle flex items-center justify-center gap-2 rounded-xl border border-dashed p-8 text-xs"
      >
        <CheckCircle2 class="text-success size-4" />
        <span>Working tree clean: nothing staged, modified or untracked.</span>
      </div>

      <section
        v-for="group in changeGroups"
        :key="group.area"
        class="space-y-2"
        :aria-labelledby="`git-${group.area}-heading`"
      >
        <h3 :id="`git-${group.area}-heading`" class="section-label flex items-center gap-2">
          <span>{{ group.label }}</span>
          <span class="text-text-subtle font-mono normal-case">{{ group.changes.length }}</span>
          <span class="text-text-subtle font-normal tracking-normal normal-case">
            {{ group.hint }}
          </span>
        </h3>
        <ul class="card divide-border divide-y">
          <li
            v-for="change in group.changes"
            :key="`${group.area}:${change.path}`"
            class="flex items-center gap-3 px-3 py-1.5"
          >
            <span
              class="w-4 shrink-0 text-center font-mono text-[11px] font-bold"
              :class="CODE_CLASS[change.code] ?? 'text-text-muted'"
              :title="CODE_LABEL[change.code] ?? change.code"
            >
              {{ change.code }}
            </span>
            <span class="sr-only">{{ CODE_LABEL[change.code] ?? change.code }}</span>
            <span class="text-text-main min-w-0 truncate font-mono text-xs" :title="change.path">
              {{ change.path }}
            </span>
            <span
              v-if="change.fromPath"
              class="text-text-subtle min-w-0 truncate font-mono text-[11px]"
              :title="change.fromPath"
            >
              from {{ change.fromPath }}
            </span>
          </li>
        </ul>
      </section>
    </div>

    <div v-else class="text-text-subtle flex flex-1 items-center justify-center text-xs">
      {{ isLoading ? 'Reading git status...' : 'Could not read git status.' }}
    </div>
  </main>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref, watch } from 'vue';
  import {
    ArrowDown,
    ArrowUp,
    Check,
    CheckCircle2,
    CloudDownload,
    Code,
    Copy,
    RefreshCw,
  } from '@lucide/vue';
  import LocalRepoRequired from '@/components/LocalRepoRequired.vue';
  import { portalService } from '@/services/portal.service';
  import { useNoticeStore } from '@/stores/notice.store';
  import { useProjectStatusStore } from '@/stores/projectStatus.store';
  import type { GitChange, GitChangeArea, ProjectEntry } from '@/types';
  import { isLinkedProject } from '@/utils/projectHealth';
  import { formatTimeAgo } from '@/utils/time';

  const { project } = defineProps<{ project: ProjectEntry }>();

  const AREAS: { area: GitChangeArea; label: string; hint: string }[] = [
    { area: 'conflicted', label: 'Conflicted', hint: 'resolve these before committing' },
    { area: 'staged', label: 'Staged', hint: 'in the next commit' },
    { area: 'unstaged', label: 'Not staged', hint: 'edited since the last stage' },
    { area: 'untracked', label: 'Untracked', hint: 'new files git is not tracking yet' },
  ];
  const CODE_LABEL: Record<string, string> = {
    M: 'Modified',
    A: 'Added',
    D: 'Deleted',
    R: 'Renamed',
    C: 'Copied',
    T: 'Type changed',
    U: 'Conflict',
    '?': 'Untracked',
  };
  const CODE_CLASS: Record<string, string> = {
    M: 'text-primary-fg',
    A: 'text-success',
    D: 'text-danger',
    R: 'text-accent-fg',
    C: 'text-accent-fg',
    U: 'text-warning',
    '?': 'text-text-subtle',
  };

  const statusStore = useProjectStatusStore();
  const noticeStore = useNoticeStore();

  const isLoading = ref(false);
  const isFetching = ref(false);
  const isCopied = ref(false);
  const isBusy = computed(() => isLoading.value || isFetching.value);
  const isLinked = computed(() => isLinkedProject(project));

  // The store holds the latest status, so the sidebar and this tab never disagree
  const status = computed(() => statusStore.gitStatusFor(project.id));
  const remoteUrl = computed(() => status.value?.remoteUrl || project.gitRemote || '');

  const changeGroups = computed(() => {
    const changes = status.value?.changes ?? [];
    return AREAS.map((area) => ({
      ...area,
      changes: changes.filter((c: GitChange) => c.area === area.area),
    })).filter((group) => group.changes.length);
  });

  const areaBreakdown = computed(() =>
    changeGroups.value
      .map((group) => `${group.changes.length} ${group.label.toLowerCase()}`)
      .join(' · '),
  );

  async function load() {
    if (!isLinked.value) return;
    isLoading.value = true;
    try {
      statusStore.recordGit(project.id, await portalService.getGitStatus(project.localPath));
    } catch (err) {
      noticeStore.showError(err, 'Could not read git status');
    } finally {
      isLoading.value = false;
    }
  }

  async function fetchFromOrigin() {
    isFetching.value = true;
    try {
      statusStore.recordGit(project.id, await portalService.gitFetch(project.localPath));
    } catch (err) {
      noticeStore.showError(err, 'Fetch failed');
    } finally {
      isFetching.value = false;
    }
  }

  async function openInIde() {
    try {
      await portalService.openWebStorm(project.localPath);
    } catch (err) {
      noticeStore.showError(err);
    }
  }

  async function copyRemote() {
    try {
      await navigator.clipboard.writeText(remoteUrl.value);
      isCopied.value = true;
      setTimeout(() => (isCopied.value = false), 1800);
    } catch {
      // Clipboard can be unavailable (e.g. an unfocused window); the URL is still selectable
    }
  }

  onMounted(load);
  watch(() => project.id, load);
</script>
