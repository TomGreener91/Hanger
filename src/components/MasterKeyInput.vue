<template>
  <div class="space-y-1.5">
    <label :for="id" class="text-text-main block text-xs font-medium">{{ label }}</label>
    <input
      :id="id"
      ref="input"
      type="file"
      accept=".pem"
      class="input file:border-border-strong file:bg-surface file:text-text-main hover:file:bg-surface-hover cursor-pointer file:me-3 file:cursor-pointer file:rounded-md file:border file:border-solid file:px-2.5 file:py-1"
      :aria-invalid="!!error"
      :aria-describedby="error ? `${id}-hint ${id}-error` : `${id}-hint`"
      @change="file = input?.files?.[0] ?? null"
    />
    <p :id="`${id}-hint`" class="text-text-subtle text-[11px] leading-normal">
      The file saved when encryption was turned on or the master key was last replaced, named
      <code class="font-mono">hangar-master-key.pem</code> unless it was renamed.
    </p>
    <p v-if="error" :id="`${id}-error`" class="text-danger text-[11px] leading-normal">
      {{ error }}
    </p>
  </div>
</template>

<script setup lang="ts">
  import { onMounted, useId, useTemplateRef } from 'vue';

  const { label, error = '' } = defineProps<{ label: string; error?: string }>();
  /** The chosen file, unread, so the key itself is only in memory while it is being used. */
  const file = defineModel<File | null>({ required: true });

  const id = useId();
  const input = useTemplateRef<HTMLInputElement>('input');

  // The dialog removes its form while it works, and going back must still show what was chosen
  onMounted(() => {
    if (!file.value || !input.value) return;
    const chosen = new DataTransfer();
    chosen.items.add(file.value);
    input.value.files = chosen.files;
  });
</script>
