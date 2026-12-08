<template>
  <div ref="root" class="relative" @focusout="onFocusOut">
    <button
      ref="trigger"
      type="button"
      class="toolbar-btn"
      :class="{ 'toolbar-btn-active': isOpen }"
      aria-haspopup="listbox"
      :aria-expanded="isOpen"
      :aria-label="`${label}: ${selected?.label ?? ''}`"
      @click="toggle"
      @keydown.down.prevent="open(selectedIndex)"
      @keydown.up.prevent="open(selectedIndex)"
    >
      <component :is="icon" v-if="icon" class="size-3.5" aria-hidden="true" />
      <span class="text-text-main">{{ selected?.label }}</span>
      <ChevronDown
        class="text-text-subtle size-3 transition"
        :class="{ 'rotate-180': isOpen }"
        aria-hidden="true"
      />
    </button>

    <ul
      v-if="isOpen"
      ref="list"
      role="listbox"
      tabindex="-1"
      :aria-label="label"
      :aria-activedescendant="`${uid}-${activeIndex}`"
      class="border-border bg-bg-subtle absolute end-0 top-full z-30 mt-1.5 min-w-40 rounded-lg border p-1 shadow-xl shadow-black/40 focus:outline-none"
      @keydown.down.prevent="move(1)"
      @keydown.up.prevent="move(-1)"
      @keydown.home.prevent="activeIndex = 0"
      @keydown.end.prevent="activeIndex = options.length - 1"
      @keydown.enter.prevent="choose(activeIndex)"
      @keydown.space.prevent="choose(activeIndex)"
      @keydown.esc.prevent="close(true)"
      @keydown.tab="close(false)"
    >
      <li
        v-for="(option, index) in options"
        :id="`${uid}-${index}`"
        :key="option.value"
        role="option"
        :aria-selected="option.value === modelValue"
        class="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-xs transition"
        :class="[
          index === activeIndex ? 'bg-surface-hover text-text-strong' : 'text-text-main',
          option.value === modelValue ? 'font-semibold' : '',
        ]"
        @mouseenter="activeIndex = index"
        @click="choose(index)"
      >
        <Check
          class="text-primary-fg size-3.5 shrink-0"
          :class="{ invisible: option.value !== modelValue }"
          aria-hidden="true"
        />
        {{ option.label }}
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts" generic="T extends string">
  import type { Component } from 'vue';
  import { computed, nextTick, ref, useId, useTemplateRef } from 'vue';
  import { Check, ChevronDown } from '@lucide/vue';

  /** A compact single-choice dropdown that matches the toolbar, replacing the unthemable native select. */
  const props = defineProps<{
    modelValue: T;
    options: Array<{ value: T; label: string }>;
    /** Accessible name of the choice, e.g. "Group by". */
    label: string;
    icon?: Component;
  }>();

  const emit = defineEmits<{ 'update:modelValue': [value: T] }>();

  const uid = useId();
  const root = useTemplateRef<HTMLDivElement>('root');
  const trigger = useTemplateRef<HTMLButtonElement>('trigger');
  const list = useTemplateRef<HTMLUListElement>('list');

  const isOpen = ref(false);
  const activeIndex = ref(0);

  const selectedIndex = computed(() =>
    Math.max(
      0,
      props.options.findIndex((o) => o.value === props.modelValue),
    ),
  );
  const selected = computed(() => props.options[selectedIndex.value]);

  async function open(index: number) {
    activeIndex.value = index;
    isOpen.value = true;
    await nextTick();
    list.value?.focus();
  }

  function close(returnFocus: boolean) {
    isOpen.value = false;
    if (returnFocus) trigger.value?.focus();
  }

  function toggle() {
    if (isOpen.value) close(false);
    else void open(selectedIndex.value);
  }

  function move(step: number) {
    const count = props.options.length;
    activeIndex.value = (activeIndex.value + step + count) % count;
  }

  function choose(index: number) {
    const option = props.options[index];
    if (option) emit('update:modelValue', option.value);
    close(true);
  }

  /** Close when focus leaves the control (click elsewhere, Tab away). */
  function onFocusOut(event: FocusEvent) {
    if (!root.value?.contains(event.relatedTarget as Node | null)) close(false);
  }
</script>
