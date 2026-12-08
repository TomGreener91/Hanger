import { ref, watch } from 'vue';
import { defineStore } from 'pinia';

export type ProjectsLayout = 'grid' | 'list';
export type ProjectsGrouping = 'none' | 'location' | 'tag';

const PREFS_KEY = 'hangar.ui.projects';

interface ProjectsPrefs {
  layout: ProjectsLayout;
  grouping: ProjectsGrouping;
  /** Sidebar and Projects-page groups the user collapsed, by group key. */
  collapsedGroups: string[];
  /** Projects kept at the top of the sidebar on this machine, in pin order. */
  pinnedProjectIds: string[];
}

const DEFAULT_PREFS: ProjectsPrefs = {
  layout: 'grid',
  grouping: 'none',
  collapsedGroups: [],
  pinnedProjectIds: [],
};

function loadPrefs(): ProjectsPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<ProjectsPrefs>;
    return {
      layout: saved.layout === 'list' ? 'list' : 'grid',
      grouping: saved.grouping === 'location' || saved.grouping === 'tag' ? saved.grouping : 'none',
      collapsedGroups: Array.isArray(saved.collapsedGroups) ? saved.collapsedGroups : [],
      pinnedProjectIds: Array.isArray(saved.pinnedProjectIds)
        ? saved.pinnedProjectIds.filter((id): id is string => typeof id === 'string')
        : [],
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/** App-level dialogs and per-machine view preferences shared by the sidebar and the Projects page. */
export const useUiStore = defineStore('ui', () => {
  const isAddProjectOpen = ref(false);

  const prefs = loadPrefs();
  const projectsLayout = ref<ProjectsLayout>(prefs.layout);
  const projectsGrouping = ref<ProjectsGrouping>(prefs.grouping);
  const collapsedGroups = ref<string[]>(prefs.collapsedGroups);
  const pinnedProjectIds = ref<string[]>(prefs.pinnedProjectIds);

  const isGroupCollapsed = (key: string) => collapsedGroups.value.includes(key);

  function toggleGroup(key: string) {
    collapsedGroups.value = isGroupCollapsed(key)
      ? collapsedGroups.value.filter((k) => k !== key)
      : [...collapsedGroups.value, key];
  }

  watch([projectsLayout, projectsGrouping, collapsedGroups, pinnedProjectIds], () => {
    const next: ProjectsPrefs = {
      layout: projectsLayout.value,
      grouping: projectsGrouping.value,
      collapsedGroups: collapsedGroups.value,
      pinnedProjectIds: pinnedProjectIds.value,
    };
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  });

  const isPinned = (projectId: string) => pinnedProjectIds.value.includes(projectId);

  function togglePinned(projectId: string) {
    pinnedProjectIds.value = isPinned(projectId)
      ? pinnedProjectIds.value.filter((id) => id !== projectId)
      : [...pinnedProjectIds.value, projectId];
  }

  return {
    isAddProjectOpen,
    projectsLayout,
    projectsGrouping,
    isGroupCollapsed,
    toggleGroup,
    pinnedProjectIds,
    isPinned,
    togglePinned,
  };
});
