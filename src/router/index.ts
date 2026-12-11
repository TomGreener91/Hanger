import type { RouteRecordRaw } from 'vue-router';
import { createRouter, createWebHashHistory } from 'vue-router';

const routes: RouteRecordRaw[] = [
  { path: '/', name: 'projects', component: () => import('@/views/ProjectsView.vue') },
  {
    path: '/projects/:projectId',
    component: () => import('@/views/ProjectLayout.vue'),
    children: [
      { path: '', redirect: { name: 'project-overview' } },
      {
        path: 'overview',
        name: 'project-overview',
        component: () => import('@/views/ProjectOverviewView.vue'),
      },
      {
        path: 'git',
        name: 'project-git',
        component: () => import('@/views/ProjectGitView.vue'),
      },
      {
        path: 'secrets',
        name: 'project-secrets',
        component: () => import('@/views/ProjectSecretsView.vue'),
      },
      {
        path: 'scripts',
        name: 'project-scripts',
        component: () => import('@/views/ProjectScriptsView.vue'),
      },
      {
        path: 'floorplan',
        name: 'project-floorplan',
        component: () => import('@/views/ProjectFloorplanView.vue'),
      },
      {
        path: 'docs',
        name: 'project-docs',
        component: () => import('@/views/ProjectDocsView.vue'),
      },
    ],
  },
  { path: '/settings', name: 'settings', component: () => import('@/views/SettingsView.vue') },
  { path: '/:pathMatch(.*)*', redirect: { name: 'projects' } },
];

// Hash history: the packaged app loads index.html from file://, where path-based URLs can't resolve
export const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

export default router;
