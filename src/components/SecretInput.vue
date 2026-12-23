<template>
  <div class="space-y-1.5">
    <label :for="id" class="text-text-main block text-xs font-medium">{{ label }}</label>
    <input
      :id="id"
      v-model="value"
      :type="visible ? 'text' : 'password'"
      :autocomplete="autocomplete"
      autocapitalize="off"
      spellcheck="false"
      class="input font-mono"
      :aria-invalid="!!error"
      :aria-describedby="describedBy"
    />
    <p v-if="hint" :id="`${id}-hint`" class="text-text-subtle text-[11px] leading-normal">
      {{ hint }}
    </p>
    <p v-if="error" :id="`${id}-error`" class="text-danger text-[11px] leading-normal">
      {{ error }}
    </p>
  </div>
</template>

<script setup lang="ts">
  import { computed, useId } from 'vue';

  const {
    label,
    visible,
    hint = '',
    error = '',
    autocomplete = 'off',
  } = defineProps<{
    label: string;
    visible: boolean;
    hint?: string;
    error?: string;
    autocomplete?: string;
  }>();
  const value = defineModel<string>({ required: true });

  const id = useId();
  const describedBy = computed(
    () => [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined,
  );
</script>
