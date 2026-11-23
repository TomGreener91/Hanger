import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useConfigStore } from '@/stores/config.store';

/** The project named by the `:projectId` route param, or null outside a project. */
export function useCurrentProject() {
  const route = useRoute();
  const configStore = useConfigStore();

  const projectId = computed(() =>
    typeof route.params.projectId === 'string' ? route.params.projectId : null,
  );
  const project = computed(() =>
    projectId.value ? configStore.findProject(projectId.value) : null,
  );

  return { projectId, project };
}
