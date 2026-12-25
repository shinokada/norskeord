<script lang="ts">
  import { enhance } from '$app/forms';
  import { page } from '$app/state';
  import * as m from '#lib/paraglide/messages.js';
  import { discardAccountProgress } from '#lib/parked-progress.ts';
  import { authStore } from '#lib/stores/auth.svelte.ts';

  let deleting = $state(false);
  let confirmed = $state(false);
  let errorMsg = $state('');
</script>

<section
  class="rounded-xl border border-red-200 bg-red-50 px-6 pt-4 pb-6 dark:border-red-800/40 dark:bg-red-950/20"
>
  <h2 class="mb-1 font-semibold text-red-600 dark:text-red-400">
    {m.profile_danger_heading()}
  </h2>
  <p class="mb-6 text-sm text-gray-600 dark:text-gray-300">
    {m.profile_danger_subtitle()}
  </p>

  <div class="flex flex-col gap-4">
    <div>
      <p class="text-sm font-medium text-gray-700 dark:text-gray-300">
        {m.profile_danger_delete_heading()}
      </p>
      <p class="text-xs text-gray-600 dark:text-gray-300">
        {m.profile_danger_delete_body()}
      </p>
    </div>

    {#if !confirmed}
      <button
        type="button"
        onclick={() => (confirmed = true)}
        class="self-start rounded-lg border border-red-300 px-4 py-2 text-sm font-medium whitespace-nowrap text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-900/20"
      >
        {m.profile_danger_delete_button()}
      </button>
    {:else}
      <form
        method="POST"
        action="?/deleteAccount"
        {@attach enhance(() => {
          deleting = true;
          errorMsg = '';
          return async ({ result, update }) => {
            deleting = false;
            if (result.type === 'redirect' && result.location.includes('deleted=1')) {
              // The account is gone (the action redirects to /?deleted=1). Remove its progress
              // from this device so the next visitor or login does not adopt it.
              discardAccountProgress(page.data.user?.id as string | undefined);
              // Clear the client-side auth store too, otherwise Nav falls back to the deleted
              // user (`page.data.user ?? authStore.user`) and keeps showing the avatar dropdown.
              authStore.reset();
            }
            if (result.type === 'failure') {
              errorMsg = (result.data?.message as string) ?? m.profile_error_generic();
              confirmed = false;
            }
            await update();
          };
        })}
        class="flex flex-col items-start gap-3"
      >
        <p class="text-sm font-medium text-red-600 dark:text-red-400">
          {m.profile_danger_confirm_question()}
        </p>
        <div class="flex gap-2">
          <button
            type="button"
            onclick={() => (confirmed = false)}
            class="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium whitespace-nowrap text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-white/10"
          >
            {m.profile_cancel()}
          </button>
          <button
            type="submit"
            disabled={deleting}
            class="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold whitespace-nowrap text-white hover:bg-red-700 disabled:opacity-50"
          >
            {deleting ? m.profile_danger_deleting() : m.profile_danger_confirm_yes()}
          </button>
        </div>
        {#if errorMsg}
          <p class="text-xs text-red-500">{errorMsg}</p>
        {/if}
      </form>
    {/if}
  </div>
</section>
