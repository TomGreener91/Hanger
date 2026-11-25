<template>
  <div>
    <div
      class="input focus-within:border-primary flex min-h-9 flex-wrap items-center gap-1.5 py-1.5"
      @click="inputEl?.focus()"
    >
      <span
        v-for="tag in tags"
        :key="tag"
        class="badge border-primary/40 bg-primary/15 text-primary-fg flex items-center gap-1 text-[11px]"
      >
        {{ tag }}
        <button
          type="button"
          class="hover:text-text-strong cursor-pointer rounded-sm focus-visible:ring-1 focus-visible:outline-none"
          :aria-label="`Remove tag ${tag}`"
          :disabled="disabled"
          @click.stop="removeTag(tag)"
        >
          <X class="size-3" />
        </button>
      </span>
      <input
        :id="inputId"
        ref="inputEl"
        v-model="draft"
        type="text"
        :list="listId"
        :placeholder="tags.length ? '' : placeholder"
        :disabled="disabled || tags.length >= MAX_TAGS"
        :maxlength="MAX_TAG_LENGTH"
        class="text-text-main placeholder:text-text-subtle min-w-24 flex-1 bg-transparent text-xs outline-none"
        @keydown="handleKeydown"
        @blur="commitDraft"
        @change="commitDraft"
      />
      <datalist :id="listId">
        <option v-for="option in availableSuggestions" :key="option" :value="option" />
      </datalist>
    </div>
    <p class="text-text-subtle mt-1 text-[11px]">
      {{
        tags.length >= MAX_TAGS
          ? `Up to ${MAX_TAGS} tags.`
          : 'Press Enter or comma to add. Shared with the team.'
      }}
    </p>
  </div>
</template>

<script setup lang="ts">
  import { computed, ref, useId } from 'vue';
  import { X } from '@lucide/vue';
  import { MAX_TAG_LENGTH, MAX_TAGS, normalizeTag, normalizeTags, sameTag } from '@/utils/tags';

  const {
    suggestions = [],
    placeholder = 'web, unity, c#...',
    disabled = false,
    inputId = undefined,
  } = defineProps<{
    /** Tags already used on other projects, offered as you type. */
    suggestions?: string[];
    placeholder?: string;
    disabled?: boolean;
    /** Lets a <label for> point at the text box. */
    inputId?: string;
  }>();

  const tags = defineModel<string[]>({ default: () => [] });

  const inputEl = ref<HTMLInputElement | null>(null);
  const draft = ref('');
  const listId = `tag-suggestions-${useId()}`;

  const availableSuggestions = computed(() =>
    suggestions.filter((s) => !tags.value.some((t) => sameTag(t, s))),
  );

  /** Add the typed tag, reusing an existing tag's spelling when only the case differs. */
  function commitDraft() {
    const tag = normalizeTag(draft.value.replace(/,/g, ' '));
    draft.value = '';
    if (!tag) return;
    const spelling = suggestions.find((s) => sameTag(s, tag)) ?? tag;
    tags.value = normalizeTags([...tags.value, spelling]);
  }

  function removeTag(tag: string) {
    tags.value = tags.value.filter((t) => t !== tag);
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' || event.key === ',') {
      // Enter would otherwise submit the surrounding form
      event.preventDefault();
      commitDraft();
    } else if (event.key === 'Backspace' && !draft.value && tags.value.length) {
      tags.value = tags.value.slice(0, -1);
    }
  }
</script>
