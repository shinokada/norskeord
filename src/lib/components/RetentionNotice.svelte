<script lang="ts" module>
  // Outlives a remount (e.g. a language change) even when the storage write fails.
  let dismissedThisVisit = false;
</script>

<script lang="ts">
  /**
   * One-off notice about deleting inactive accounts (ai-docs/implementation/inactive-accounts.md).
   * The privacy policy says significant changes are announced by email or on the site.
   * Shown to signed-in free users until dismissed or SHOW_UNTIL. Renders after mount only, because
   * the dismissal lives in the browser.
   */
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import * as m from '#lib/paraglide/messages.js';
  import { authStore } from '#lib/stores/auth.svelte.ts';

  const KEY = 'retention-notice-dismissed';
  /** The announcement ends here; the rule stays in the privacy policy and FAQ. */
  const SHOW_UNTIL = Date.parse('2027-04-01T00:00:00Z');

  let ready = $state(false);
  let dismissed = $state(false);

  onMount(() => {
    try {
      dismissed = dismissedThisVisit || localStorage.getItem(KEY) === '1';
    } catch {
      dismissed = dismissedThisVisit;
    }
    ready = true;
  });

  // Prerendered and edge-cached pages have no server user; authStore fills it in on the client.
  // Plus accounts are not deleted for inactivity, so they do not see the notice.
  const isFreeUser = $derived(
    page.data.user
      ? page.data.plan !== 'plus'
      : authStore.initialized && !!authStore.user && !authStore.isPlus
  );

  // The date is checked here, not only at mount, so it applies on the next navigation.
  const visible = $derived(
    ready &&
      !dismissed &&
      isFreeUser &&
      !page.url.pathname.startsWith('/privacy') &&
      Date.now() < SHOW_UNTIL
  );

  function dismiss() {
    dismissed = true;
    dismissedThisVisit = true;
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      /* storage blocked: hidden until the next page load */
    }
  }
</script>

{#if visible}
  <div
    class="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-gray-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-gray-100"
    role="status"
    data-testid="retention-notice"
  >
    <span>{m.retention_notice_text()}</span>
    <a href="/privacy" class="font-semibold underline">{m.retention_notice_link()}</a>
    <button
      type="button"
      onclick={dismiss}
      aria-label={m.trial_banner_dismiss()}
      class="rounded p-1 text-gray-500 hover:bg-amber-100 hover:text-gray-800 dark:text-gray-300 dark:hover:bg-amber-800/50 dark:hover:text-white"
    >
      <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          d="M6 6l12 12M18 6L6 18"
        />
      </svg>
    </button>
  </div>
{/if}
