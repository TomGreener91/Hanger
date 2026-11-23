<template>
  <BaseModal
    size="3xl"
    :title="link ? 'Edit Bookmark' : 'Add Project Bookmark'"
    @close="emit('close')"
  >
    <template #icon>
      <BookmarkIcon v-if="url" :url="url" :title="title" />
      <Globe v-else class="text-primary-fg size-4" />
    </template>

    <div class="flex flex-col md:flex-row">
      <!-- Main Form -->
      <form
        id="bookmark-form"
        class="flex-1 space-y-4 p-5 text-xs"
        @submit.prevent="handleSave"
      >
        <div>
          <label for="bookmark-title" class="text-text-muted mb-1 block font-medium">Title</label>
          <input
            id="bookmark-title"
            v-model="title"
            type="text"
            placeholder="e.g. Figma Design Specs or Sprint Boards"
            class="input"
          />
        </div>

        <div>
          <div class="mb-1 flex items-center justify-between">
            <label for="bookmark-url" class="text-text-muted font-medium">URL</label>
            <span
              v-if="url"
              class="inline-flex items-center gap-1.5 font-mono text-[11px] text-text-subtle"
            >
              <BookmarkIcon :url="url" :title="title" />
              <span>Auto-detected</span>
            </span>
          </div>
          <div class="relative flex items-center">
            <input
              id="bookmark-url"
              v-model="url"
              type="text"
              placeholder="https://..."
              class="input pe-9"
            />
            <span class="pointer-events-none absolute end-3 flex items-center">
              <BookmarkIcon :url="url" :title="title" />
            </span>
          </div>
        </div>

        <div>
          <label for="bookmark-category" class="text-text-muted mb-1 block font-medium">
            Category
          </label>
          <input
            id="bookmark-category"
            v-model="category"
            type="text"
            placeholder="e.g. Design & Specs, DevOps & Boards, Documentation"
            class="input"
          />
          <div class="mt-2 flex flex-wrap items-center gap-1.5">
            <span class="text-text-subtle text-[10px]">Suggestions:</span>
            <button
              v-for="suggestion in SUGGESTED_CATEGORIES"
              :key="suggestion"
              type="button"
              class="border-border bg-bg-base text-text-muted hover:border-primary hover:text-text-strong cursor-pointer rounded-md border px-2 py-0.5 text-[10px] transition"
              @click="category = suggestion"
            >
              {{ suggestion }}
            </button>
          </div>
        </div>
      </form>

      <!-- Side Guide: Supported Icons with Scrollable View -->
      <aside
        class="border-border bg-bg-base/40 flex w-full flex-col border-t p-4 text-xs md:w-72 md:shrink-0 md:border-s md:border-t-0"
      >
        <div class="mb-2 flex items-center gap-1.5 text-text-strong">
          <Sparkles class="text-primary-fg size-3.5" />
          <h3 class="text-xs font-semibold tracking-tight">Default Icon Guide</h3>
        </div>
        <p class="text-text-subtle mb-3 text-[11px] leading-relaxed">
          Custom brand icons are automatically displayed when your URL or Title matches any of these services:
        </p>

        <div class="max-h-[300px] flex-1 space-y-2 overflow-y-auto pe-1">
          <div
            v-for="service in BOOKMARK_SERVICE_GUIDE"
            :key="service.id"
            class="border-border/60 bg-surface/40 hover:border-primary/40 flex items-start gap-2.5 rounded-lg border p-2.5 transition"
          >
            <span
              class="border-border bg-surface flex size-7 shrink-0 items-center justify-center rounded-md border shadow-xs"
            >
              <BookmarkIcon :service="service.id" />
            </span>
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-1">
                <span class="text-text-strong font-semibold text-xs">{{ service.name }}</span>
                <button
                  v-if="service.id !== 'default'"
                  type="button"
                  class="text-primary-fg hover:underline cursor-pointer text-[10px]"
                  title="Fill inputs with template defaults"
                  @click="applyTemplate(service)"
                >
                  Use template
                </button>
              </div>
              <p class="text-text-subtle mt-0.5 text-[10px] leading-tight">
                {{ service.description }}
              </p>
              <div class="mt-1.5 flex flex-wrap gap-1">
                <span
                  v-for="trigger in service.triggers"
                  :key="trigger"
                  class="border-border/50 bg-bg-base text-text-muted rounded px-1.5 py-0.5 font-mono text-[9px]"
                >
                  {{ trigger }}
                </span>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </div>

    <template #footer>
      <button type="button" class="btn-secondary" @click="emit('close')">Cancel</button>
      <button
        type="submit"
        form="bookmark-form"
        class="btn-solid"
        :disabled="!title.trim() || !url.trim()"
      >
        {{ link ? 'Update Bookmark' : 'Save Bookmark' }}
      </button>
    </template>
  </BaseModal>
</template>

<script setup lang="ts">
  import { ref } from 'vue';
  import { Globe, Sparkles } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import BookmarkIcon from '@/components/BookmarkIcon.vue';
  import type { BookmarkFields, ProjectLink } from '@/types';
  import {
    BOOKMARK_SERVICE_GUIDE,
    type ServiceGuideItem,
  } from '@/utils/bookmarkIcons';

  const { link = null } = defineProps<{ link?: ProjectLink | null }>();
  const emit = defineEmits<{
    (e: 'close'): void;
    (e: 'save', fields: BookmarkFields): void;
  }>();

  const SUGGESTED_CATEGORIES = [
    'Design & Specs',
    'DevOps & Boards',
    'Documentation',
    'Environments',
    'Repositories',
  ];

  const title = ref(link?.title ?? '');
  const url = ref(link?.url ?? '');
  const category = ref(link?.category ?? '');

  /** Populate bookmark form fields with a service's suggested template. */
  function applyTemplate(service: ServiceGuideItem) {
    if (!title.value.trim()) title.value = service.name;
    if (!url.value.trim() || url.value === 'https://') url.value = service.sampleUrl;
    if (!category.value.trim()) category.value = service.suggestedCategory;
  }

  /** Emit the cleaned-up fields, adding https:// when no scheme was typed. */
  function handleSave() {
    if (!title.value.trim() || !url.value.trim()) return;
    const trimmedUrl = url.value.trim();
    emit('save', {
      title: title.value.trim(),
      url: /^https?:\/\//i.test(trimmedUrl) ? trimmedUrl : `https://${trimmedUrl}`,
      category: category.value.trim() || undefined,
    });
  }
</script>
