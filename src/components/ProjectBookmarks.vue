<template>
  <section class="card space-y-5 p-5" aria-labelledby="bookmarks-heading">
    <div class="border-border/60 flex items-center justify-between border-b pb-3">
      <div class="flex items-center gap-2.5">
        <Globe class="text-primary-fg size-4" />
        <h3 id="bookmarks-heading" class="text-xs tracking-wider uppercase">
          Project Bookmarks &amp; Resources
        </h3>
        <span
          v-if="links.length"
          class="border-border bg-bg-base text-text-subtle rounded-full border px-2 font-mono text-[11px]"
        >
          {{ links.length }}
        </span>
        <span
          v-if="isBusy"
          class="badge border-primary/30 bg-primary/10 text-primary-fg inline-flex items-center gap-1 rounded-full"
        >
          <RefreshCw class="size-3 animate-spin" />
          <span>Syncing...</span>
        </span>
      </div>
      <button class="btn-solid" @click="openEditor(null)">
        <Plus class="size-3.5" />
        <span>Add Bookmark</span>
      </button>
    </div>

    <div v-if="links.length" class="space-y-5">
      <div v-for="group in groupedLinks" :key="group.name" class="space-y-2.5">
        <div class="flex items-center gap-2">
          <span class="text-text-muted text-[11px] font-bold tracking-wider uppercase">
            {{ group.name }}
          </span>
          <span class="bg-border/50 h-px flex-1" />
          <span class="text-text-subtle font-mono text-[10px]">
            {{ group.items.length }} {{ group.items.length === 1 ? 'link' : 'links' }}
          </span>
        </div>

        <ul class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <li
            v-for="link in group.items"
            :key="link.id"
            class="group border-border bg-bg-base hover:border-primary flex items-center justify-between rounded-lg border p-3 shadow-xs transition"
          >
            <button
              class="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-start"
              :title="`Open ${link.url}`"
              @click="openLink(link.url)"
            >
              <span
                class="border-border bg-surface flex size-8 shrink-0 items-center justify-center rounded-lg border shadow-xs"
              >
                <BookmarkIcon :url="link.url" :title="link.title" />
              </span>
              <span class="min-w-0 flex-1">
                <span class="text-text-strong block truncate text-xs font-medium">
                  {{ link.title }}
                </span>
                <span class="text-text-subtle mt-0.5 block truncate font-mono text-[10px]">
                  {{ link.url }}
                </span>
              </span>
            </button>

            <div
              class="flex shrink-0 items-center gap-1 ps-2 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100"
            >
              <button class="icon-btn" :aria-label="`Edit ${link.title}`" @click="openEditor(link)">
                <Pencil class="size-3.5" />
              </button>
              <button
                class="icon-btn hover:bg-danger/10 hover:text-danger"
                :aria-label="`Remove ${link.title}`"
                @click="deleteLink(link.id)"
              >
                <Trash2 class="size-3.5" />
              </button>
            </div>
          </li>
        </ul>
      </div>
    </div>

    <div v-else class="border-border space-y-2 rounded-lg border border-dashed py-8 text-center">
      <p class="text-text-muted text-xs font-medium">No bookmarks saved for this project yet.</p>
      <p class="text-text-subtle mx-auto max-w-md text-[11px]">
        Add team bookmarks such as Figma design files, Azure DevOps boards, Jira epics, or
        documentation URLs.
      </p>
      <button class="btn-secondary mt-2" @click="openEditor(null)">
        <Plus class="text-primary-fg size-3.5" />
        <span>Add First Bookmark</span>
      </button>
    </div>

    <BookmarkEditorModal
      v-if="editor.isOpen"
      :link="editor.link"
      @close="editor.isOpen = false"
      @save="saveBookmark"
    />
  </section>
</template>

<script setup lang="ts">
  import { computed, onMounted, ref } from 'vue';
  import { Globe, Pencil, Plus, RefreshCw, Trash2 } from '@lucide/vue';
  import BookmarkIcon from '@/components/BookmarkIcon.vue';
  import BookmarkEditorModal from '@/components/BookmarkEditorModal.vue';
  import { portalService } from '@/services/portal.service';
  import { useHubStore } from '@/stores/hub.store';
  import { useNoticeStore } from '@/stores/notice.store';
  import type { BookmarkFields, ProjectEntry, ProjectLink } from '@/types';

  const { project } = defineProps<{ project: ProjectEntry }>();

  const hubStore = useHubStore();
  const noticeStore = useNoticeStore();

  const links = ref<ProjectLink[]>([]);
  const isLoading = ref(false);
  const editor = ref<{ isOpen: boolean; link: ProjectLink | null }>({ isOpen: false, link: null });

  const isBusy = computed(() => isLoading.value || hubStore.isSyncing);

  /** Bookmarks grouped by category, alphabetically, with uncategorised ones last. */
  const groupedLinks = computed(() => {
    const groups = new Map<string, ProjectLink[]>();
    for (const link of links.value) {
      const name = link.category?.trim() || 'General';
      groups.set(name, [...(groups.get(name) ?? []), link]);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => (a === 'General' ? 1 : b === 'General' ? -1 : a.localeCompare(b)))
      .map(([name, items]) => ({ name, items }));
  });

  /** Load bookmarks, folding in any server changes. */
  async function loadLinks() {
    isLoading.value = true;
    try {
      links.value = (await portalService.getProjectLinks(project.id)).links;
    } catch (err) {
      noticeStore.showError(err, 'Could not load bookmarks');
    } finally {
      isLoading.value = false;
    }
  }

  /** Save the list and sync it; keeps the local edit visible if the server needs a decision. */
  async function persist(next: ProjectLink[]) {
    links.value = next;
    const synced = await hubStore.saveLinks(project.id, next);
    if (synced) links.value = synced;
  }

  /** Open the add (null) or edit dialog. */
  function openEditor(link: ProjectLink | null) {
    editor.value = { isOpen: true, link };
  }

  /** Apply the editor's fields as a new bookmark or an update. */
  async function saveBookmark(fields: BookmarkFields) {
    const editing = editor.value.link;
    editor.value = { isOpen: false, link: null };
    const updatedAt = new Date().toISOString();
    const next = editing
      ? links.value.map((l) => (l.id === editing.id ? { ...l, ...fields, updatedAt } : l))
      : [...links.value, { id: `link_${Date.now()}`, ...fields, updatedAt }];
    await persist(next);
  }

  /** Remove a bookmark and sync. */
  async function deleteLink(id: string) {
    await persist(links.value.filter((l) => l.id !== id));
  }

  /** Open a bookmark in the default browser. */
  async function openLink(url: string) {
    try {
      await portalService.openUrl(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    } catch (err) {
      noticeStore.showError(err);
    }
  }

  onMounted(() => {
    void loadLinks();
  });
</script>
