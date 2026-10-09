import { ref } from 'vue';
import { defineStore } from 'pinia';

/** App-level dialogs that can be opened from several places (navbar, sidebar, projects page). */
export const useUiStore = defineStore('ui', () => {
  const isAddProjectOpen = ref(false);
  const isSettingsOpen = ref(false);

  return { isAddProjectOpen, isSettingsOpen };
});
