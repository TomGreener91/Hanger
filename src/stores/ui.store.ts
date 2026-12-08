import { ref, watch } from 'vue';
import { defineStore } from 'pinia';

export type ProjectsLayout = 'grid' | 'list';
export type ProjectsGrouping = 'none' | 'location' | 'tag';

export const PREFS_KEY = 'hangar.ui.projects';

/** How many opened projects to remember; the sidebar shows fewer, the rest backfill as projects go. */
const RECENT_MEMORY = 50;

interface ProjectsPrefs {
  layout: ProjectsLayout;
  grouping: ProjectsGrouping;
  /** Sidebar and Projects-page groups the user collapsed, by group key. */
  collapsedGroups: string[];
  /** Projects opened on this machine, most recent first. */
  recentProjectIds: string[];
}

const DEFAULT_PREFS: ProjectsPrefs = {
  layout: 'grid',
  grouping: 'none',
  collapsedGroups: [],
  recentProjectIds: [],
};

function loadPrefs(): ProjectsPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<ProjectsPrefs>;
    return {
      layout: saved.layout === 'list' ? 'list' : 'grid',
      grouping: saved.grouping === 'location' || saved.grouping === 'tag' ? saved.grouping : 'none',
      collapsedGroups: Array.isArray(saved.collapsedGroups) ? saved.collapsedGroups : [],
      recentProjectIds: Array.isArray(saved.recentProjectIds)
        ? saved.recentProjectIds.filter((id): id is string => typeof id === 'string')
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
  const recentProjectIds = ref<string[]>(prefs.recentProjectIds);

  const isGroupCollapsed = (key: string) => collapsedGroups.value.includes(key);

  function toggleGroup(key: string) {
    collapsedGroups.value = isGroupCollapsed(key)
      ? collapsedGroups.value.filter((k) => k !== key)
      : [...collapsedGroups.value, key];
  }

  watch([projectsLayout, projectsGrouping, collapsedGroups, recentProjectIds], () => {
    const next: ProjectsPrefs = {
      layout: projectsLayout.value,
      grouping: projectsGrouping.value,
      collapsedGroups: collapsedGroups.value,
      recentProjectIds: recentProjectIds.value,
    };
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  });

  /** Move a project to the front of the recently opened list. */
  function recordOpened(projectId: string) {
    if (recentProjectIds.value[0] === projectId) return;
    recentProjectIds.value = [
      projectId,
      ...recentProjectIds.value.filter((id) => id !== projectId),
    ].slice(0, RECENT_MEMORY);
  }

  return {
    isAddProjectOpen,
    projectsLayout,
    projectsGrouping,
    isGroupCollapsed,
    toggleGroup,
    recentProjectIds,
    recordOpened,
  };
});
