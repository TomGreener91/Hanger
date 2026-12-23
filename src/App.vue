<template>
  <div class="flex h-screen w-screen overflow-hidden">
    <ProjectSidebar />
    <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NoticeBanner />
      <RouterView />
    </div>

    <DiffModal v-if="secretsStore.diff" :diff="secretsStore.diff" />
    <HubConflictModal v-if="hubStore.conflicts.length" />
    <AddProjectModal v-if="uiStore.isAddProjectOpen" />
  </div>
</template>

<script setup lang="ts">
  import { defineAsyncComponent, onBeforeUnmount, onMounted, watch } from 'vue';
  import { useRoute, useRouter } from 'vue-router';
  import NoticeBanner from '@/components/NoticeBanner.vue';
  import ProjectSidebar from '@/components/ProjectSidebar.vue';
  import HubConflictModal from '@/components/HubConflictModal.vue';
  import AddProjectModal from '@/components/AddProjectModal.vue';
  import { useConfigStore } from '@/stores/config.store';
  import { useSecretsStore } from '@/stores/secrets.store';
  import { useEncryptionStore } from '@/stores/encryption.store';
  import { useHubStore } from '@/stores/hub.store';
  import { useProjectStatusStore } from '@/stores/projectStatus.store';
  import { useUiStore } from '@/stores/ui.store';
  import { dismissSplash } from '@/utils/splash';

  // Loaded on first use so the diff library stays out of the startup bundle
  const DiffModal = defineAsyncComponent(() => import('@/components/DiffModal.vue'));

  const configStore = useConfigStore();
  const secretsStore = useSecretsStore();
  const hubStore = useHubStore();
  const uiStore = useUiStore();
  const route = useRoute();
  const router = useRouter();

  // The sidebar's recent list follows whichever project was opened last, by any route
  watch(
    () => route.params.projectId,
    (projectId) => {
      if (typeof projectId === 'string') uiStore.recordOpened(projectId);
    },
    { immediate: true },
  );

  /** Load settings, ask for a share folder on a fresh machine, and open the only project if there is one. */
  async function initialise() {
    await configStore.load();
    await router.isReady();
    if (configStore.isLoaded && !configStore.networkRoot) {
      await router.replace({ name: 'settings' });
      return;
    }
    // One scan per linked project at startup fills the sidebar dots; later checks are on demand
    void useProjectStatusStore().checkAll();
    if (configStore.projects.length === 1 && route.name === 'projects') {
      await router.replace({
        name: 'project-overview',
        params: { projectId: configStore.projects[0].id },
      });
    }
  }

  const FOCUS_REFRESH_MS = 3_000;
  // An unreachable network share must not leave the loading screen up indefinitely
  const SPLASH_LIMIT_MS = 8_000;
  let lastFocusRefresh = 0;

  /**
   * Coming back to the window picks up teammates' changes: renamed, added or deleted projects, and new
   * server copies of the open project's files. Throttled so alt-tabbing doesn't hammer the share.
   */
  function refreshOnFocus() {
    if (Date.now() - lastFocusRefresh < FOCUS_REFRESH_MS) return;
    lastFocusRefresh = Date.now();
    void configStore.refresh();
    // Commits and edits made in the IDE show up when you switch back; other clones wait for Check All
    if (typeof route.params.projectId === 'string') {
      void useProjectStatusStore().checkGit(route.params.projectId);
    }
    // Reads through the share, so only where the result is shown
    if (route.name === 'project-secrets' || route.name === 'settings') {
      void useEncryptionStore().refresh();
    }
    if (route.name === 'project-secrets' && !secretsStore.isSyncing && !secretsStore.isLoading) {
      void secretsStore.refresh();
    }
  }

  onMounted(() => {
    const hideSplash = () => dismissSplash(document.getElementById('splash'));
    setTimeout(hideSplash, SPLASH_LIMIT_MS);
    void initialise().finally(hideSplash);
    window.addEventListener('focus', refreshOnFocus);
  });

  onBeforeUnmount(() => window.removeEventListener('focus', refreshOnFocus));
</script>
