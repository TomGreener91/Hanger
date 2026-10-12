<template>
  <!-- Brand logos keep their brand colours; they're identity marks rather than UI icons -->
  <svg
    v-if="serviceType === 'figma'"
    class="size-4"
    viewBox="0 0 38 57"
    fill="none"
    aria-hidden="true"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path
      d="M19 28.5C19 23.2533 23.2533 19 28.5 19C33.7467 19 38 23.2533 38 28.5C38 33.7467 33.7467 38 28.5 38C23.2533 38 19 33.7467 19 28.5Z"
      fill="#1ABCFE"
    />
    <path
      d="M0 47.5C0 42.2533 4.25329 38 9.5 38H19V47.5C19 52.7467 14.7467 57 9.5 57C4.25329 57 0 52.7467 0 47.5Z"
      fill="#0ACF83"
    />
    <path
      d="M19 0V19H28.5C33.7467 19 38 14.7467 38 9.5C38 4.25329 33.7467 0 28.5 0H19Z"
      fill="#FF7262"
    />
    <path
      d="M0 9.5C0 14.7467 4.25329 19 9.5 19H19V0H9.5C4.25329 0 0 4.25329 0 9.5Z"
      fill="#F24E1E"
    />
    <path
      d="M0 28.5C0 33.7467 4.25329 38 9.5 38H19V19H9.5C4.25329 19 0 23.2533 0 28.5Z"
      fill="#A259FF"
    />
  </svg>

  <svg
    v-else-if="serviceType === 'azure-devops'"
    class="size-4"
    viewBox="0 0 32 32"
    fill="none"
    aria-hidden="true"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path d="M0 8.5L13.5 3.5V11L4 14.5L0 8.5Z" fill="#0078D7" />
    <path d="M13.5 3.5L25 9V20.5L13.5 24.5V3.5Z" fill="#0078D7" />
    <path d="M25 9L32 14.5L25 20.5V9Z" fill="#0078D7" />
    <path d="M0 8.5L8.5 17.5L0 23V8.5Z" fill="#0078D7" />
    <path d="M0 23L13.5 28.5V24.5L4 19.5L0 23Z" fill="#0078D7" />
  </svg>

  <svg
    v-else-if="serviceType === 'github'"
    class="fill-text-strong size-4"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path
      fill-rule="evenodd"
      clip-rule="evenodd"
      d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
    />
  </svg>

  <svg
    v-else-if="serviceType === 'jira'"
    class="size-4"
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M11.53 2c0 2.4 1.97 4.35 4.38 4.35h3.69V2h-8.07zm-4.7 4.74c0 2.4 1.97 4.35 4.38 4.35h3.69V6.74H6.83zm-4.7 4.74c0 2.4 1.97 4.35 4.38 4.35h3.69v-4.35H2.13z"
      fill="#0052CC"
    />
    <path
      d="M11.53 11.48c0-2.4-1.97-4.35-4.38-4.35H3.46v4.35h8.07zm4.7 4.74c0-2.4-1.97-4.35-4.38-4.35H8.16v4.35h8.07zm4.7 4.74c0-2.4-1.97-4.35-4.38-4.35h-3.69v4.35h8.07z"
      fill="#2684FF"
    />
  </svg>

  <svg
    v-else-if="serviceType === 'confluence'"
    class="size-4"
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
  >
    <path d="M2.5 17.5c2.5-3.5 6-4 10-2.5 4 1.5 7.5.5 9-2.5v7.5H2.5v-2.5z" fill="#0052CC" />
    <path d="M21.5 6.5c-2.5 3.5-6 4-10 2.5-4-1.5-7.5-.5-9 2.5V4h19v2.5z" fill="#2684FF" />
  </svg>

  <svg
    v-else-if="serviceType === 'storybook'"
    class="size-4"
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
  >
    <path
      d="M16.71 2.87c.2-.08.43-.03.58.12l4.42 4.42c.15.15.2.38.12.58l-2.07 5.17c-.08.2-.26.34-.48.36l-5.56.56a.6.6 0 01-.66-.66l.56-5.56c.02-.22.16-.4.36-.48l5.17-2.07"
      fill="#FF4785"
    />
    <path
      d="M5 3.5h11a1.5 1.5 0 011.5 1.5v14a1.5 1.5 0 01-1.5 1.5H5A2.5 2.5 0 012.5 18V6A2.5 2.5 0 015 3.5z"
      stroke="#FF4785"
      stroke-width="2"
    />
  </svg>

  <svg
    v-else-if="serviceType === 'notion'"
    class="fill-text-strong size-4"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path
      d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.981-.7-2.055-.607L3.01 2.342c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.213.98l14.523-.84c.84-.046.933-.56.933-1.167V6.354c0-.606-.233-.933-.746-.887l-15.176.887c-.56.046-.747.373-.747.933zm14.337.746c.093.42 0 .84-.42.887l-.794.14v10.592c-.606.327-1.166.514-1.633.514-.746 0-1.026-.233-1.633-.98l-5.365-8.4v8.167l1.493.326c.046.374-.187.653-.7.7l-3.92.234c-.093-.187 0-.607.373-.653l1.167-.28V9.294l-1.4-.14c-.094-.373.14-.747.607-.793l4.06-.233 5.599 8.587V8.874l-1.307-.14c-.093-.42.14-.746.607-.793l3.36-.187z"
    />
  </svg>

  <svg v-else-if="serviceType === 'slack'" class="size-4" viewBox="0 0 24 24" aria-hidden="true">
    <path
      d="M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52zM6.313 15.165a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313z"
      fill="#E01E5A"
    />
    <path
      d="M8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834zM8.834 6.313a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312z"
      fill="#36C5F0"
    />
    <path
      d="M18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834zM17.688 8.834a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312z"
      fill="#2EB67D"
    />
    <path
      d="M15.165 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52zM15.165 17.688a2.527 2.527 0 0 1-2.52-2.523 2.527 2.527 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313z"
      fill="#ECB22E"
    />
  </svg>

  <Globe v-else class="text-primary-fg size-4" aria-hidden="true" />
</template>

<script setup lang="ts">
  import { computed } from 'vue';
  import { Globe } from '@lucide/vue';

  type ServiceType =
    | 'figma'
    | 'azure-devops'
    | 'github'
    | 'jira'
    | 'confluence'
    | 'storybook'
    | 'notion'
    | 'slack'
    | 'default';

  const { url, title = '' } = defineProps<{
    url: string;
    title?: string;
  }>();

  /** Guess the linked service from the URL or title so bookmarks get a recognisable logo. */
  const serviceType = computed<ServiceType>(() => {
    const u = url.toLowerCase();
    const t = title.toLowerCase();
    const has = (...needles: string[]) => needles.some((n) => u.includes(n) || t.includes(n));

    if (has('figma.com', 'figma')) return 'figma';
    if (
      u.includes('dev.azure.com') ||
      u.includes('visualstudio.com') ||
      t.includes('devops') ||
      t.includes('boards')
    ) {
      return 'azure-devops';
    }
    if (has('github.com', 'github')) return 'github';
    if (has('jira') || (u.includes('atlassian.net') && !u.includes('wiki'))) return 'jira';
    if (has('confluence', 'wiki') || u.includes('atlassian.net/wiki')) return 'confluence';
    if (has('storybook') || u.includes('chromatic.com')) return 'storybook';
    if (has('notion.so', 'notion.site', 'notion')) return 'notion';
    if (has('slack.com', 'slack')) return 'slack';
    return 'default';
  });
</script>
