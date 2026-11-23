<template>
  <div class="flex h-screen w-screen flex-col overflow-hidden">
    <AppNavbar />
    <NoticeBanner />

    <div class="flex flex-1 overflow-hidden">
      <ProjectSidebar />
      <RouterView />
    </div>

    <DiffModal v-if="secretsStore.diff" :diff="secretsStore.diff" />
    <HubConflictModal v-if="hubStore.conflicts.length" />
    <AddProjectModal v-if="uiStore.isAddProjectOpen" />
    <SettingsModal v-if="uiStore.isSettingsOpen" />
  </div>
</template>

<script setup lang="ts">
  import { defineAsyncComponent, onMounted } from 'vue';
  import { useRoute, useRouter } from 'vue-router';
  import AppNavbar from '@/components/AppNavbar.vue';
  import NoticeBanner from '@/components/NoticeBanner.vue';
  import ProjectSidebar from '@/components/ProjectSidebar.vue';
  import HubConflictModal from '@/components/HubConflictModal.vue';
  import AddProjectModal from '@/components/AddProjectModal.vue';
  import SettingsModal from '@/components/SettingsModal.vue';
  import { useConfigStore } from '@/stores/config.store';
  import { useSecretsStore } from '@/stores/secrets.store';
  import { useHubStore } from '@/stores/hub.store';
  import { useUiStore } from '@/stores/ui.store';

  // Loaded on first use so the diff library stays out of the startup bundle
  const DiffModal = defineAsyncComponent(() => import('@/components/DiffModal.vue'));

  const configStore = useConfigStore();
  const secretsStore = useSecretsStore();
  const hubStore = useHubStore();
  const uiStore = useUiStore();
  const route = useRoute();
  const router = useRouter();

  /** Load settings, ask for a share folder on a fresh machine, and open the only project if there is one. */
  async function initialise() {
    await configStore.load();
    if (configStore.isLoaded && !configStore.networkRoot) uiStore.isSettingsOpen = true;
    await router.isReady();
    if (configStore.projects.length === 1 && route.name === 'projects') {
      await router.replace({
        name: 'project-overview',
        params: { projectId: configStore.projects[0].id },
      });
    }
  }

  onMounted(() => {
    void initialise();
  });
</script>
