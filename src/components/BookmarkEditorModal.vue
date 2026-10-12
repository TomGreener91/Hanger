<template>
  <BaseModal :title="link ? 'Edit Bookmark' : 'Add Project Bookmark'" @close="emit('close')">
    <template #icon>
      <BookmarkIcon v-if="url" :url="url" :title="title" />
      <Globe v-else class="text-primary-fg size-4" />
    </template>

    <form id="bookmark-form" class="space-y-3.5 p-5 text-xs" @submit.prevent="handleSave">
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
        <label for="bookmark-url" class="text-text-muted mb-1 block font-medium">URL</label>
        <input
          id="bookmark-url"
          v-model="url"
          type="text"
          placeholder="https://..."
          class="input"
        />
      </div>

      <div>
        <label for="bookmark-category" class="text-text-muted mb-1 block font-medium">
          Category
        </label>
        <input
          id="bookmark-category"
          v-model="category"
          type="text"
          placeholder="e.g. Design & Specs, Boards & DevOps, Wiki"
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

    <template #footer>
      <button class="btn-secondary" @click="emit('close')">Cancel</button>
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
  import { Globe } from '@lucide/vue';
  import BaseModal from '@/components/base/BaseModal.vue';
  import BookmarkIcon from '@/components/BookmarkIcon.vue';
  import type { BookmarkFields, ProjectLink } from '@/types';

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
