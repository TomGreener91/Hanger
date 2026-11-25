import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import type { AppConfig, ProjectEntry } from '@/types';
import { portalService } from '@/services/portal.service';
import { normalizeTags } from '@/utils/tags';
import { useNoticeStore } from './notice.store';

/** App settings: the network share root and the registered projects. */
export const useConfigStore = defineStore('config', () => {
  const config = ref<AppConfig>({ globalNetworkRoot: '', projects: [] });
  // Never save before the real config has loaded, or a load failure would overwrite it with an empty list
  const isLoaded = ref(false);
  let isPersisting = false;

  const projects = computed(() => config.value.projects);
  const networkRoot = computed(() => config.value.globalNetworkRoot);

  /** Every tag used on any project, once each (first spelling wins), sorted for display. */
  const allTags = computed(() =>
    normalizeTags(
      config.value.projects.flatMap((p) => p.tags ?? []),
      Number.POSITIVE_INFINITY,
    ).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })),
  );

  /** A registered project by id, or null. */
  function findProject(projectId: string): ProjectEntry | null {
    return config.value.projects.find((p) => p.id === projectId) ?? null;
  }

  /** Load settings from disk (or the browser-preview mock). */
  async function load() {
    try {
      config.value = await portalService.getAppConfig();
      isLoaded.value = true;
      if (config.value.registryError) useNoticeStore().showError(config.value.registryError);
    } catch (err) {
      useNoticeStore().showError(err, 'Could not load settings');
    }
  }

  /**
   * Quietly re-read settings and the team's project list (renames, new and deleted projects from other
   * machines). Skipped while a save is in flight so it can't undo it; failures wait for the next try.
   */
  async function refresh() {
    if (!isLoaded.value || isPersisting) return;
    try {
      const latest = await portalService.getAppConfig();
      if (!isPersisting) config.value = latest;
    } catch {
      // Keep what's shown; load() already reported any persistent problem
    }
  }

  /** Save a new config, only adopting it once the write succeeded. */
  async function persist(next: AppConfig): Promise<boolean> {
    const notice = useNoticeStore();
    if (!isLoaded.value) {
      notice.showError(
        'Settings failed to load, so changes were not saved. Fix the config file and restart.',
      );
      return false;
    }
    isPersisting = true;
    try {
      const result = await portalService.saveAppConfig(next);
      // Main may normalise ids and share folders, so adopt what was actually saved
      config.value = result.config;
      if (result.shareError) {
        notice.showError(result.shareError, 'Saved on this machine, but the share was not updated');
      }
      return true;
    } catch (err) {
      notice.showError(err, 'Could not save settings');
      return false;
    } finally {
      isPersisting = false;
    }
  }

  /** Register a new project. */
  function addProject(project: ProjectEntry): Promise<boolean> {
    return persist({ ...config.value, projects: [...config.value.projects, project] });
  }

  /** Unregister a project (files on disk and on the share are untouched). */
  function removeProject(projectId: string): Promise<boolean> {
    return persist({
      ...config.value,
      projects: config.value.projects.filter((p) => p.id !== projectId),
    });
  }

  /** Update an existing registered project. */
  function updateProject(project: ProjectEntry): Promise<boolean> {
    return persist({
      ...config.value,
      projects: config.value.projects.map((p) => (p.id === project.id ? { ...p, ...project } : p)),
    });
  }

  /** Change the network share root folder. */
  function setNetworkRoot(globalNetworkRoot: string): Promise<boolean> {
    return persist({ ...config.value, globalNetworkRoot });
  }

  return {
    config,
    isLoaded,
    projects,
    networkRoot,
    allTags,
    findProject,
    load,
    refresh,
    addProject,
    updateProject,
    removeProject,
    setNetworkRoot,
  };
});
