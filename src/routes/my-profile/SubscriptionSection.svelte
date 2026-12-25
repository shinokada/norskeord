<script lang="ts">
  import type { Profile } from '#lib/server/profile.ts';
  import * as m from '#lib/paraglide/messages.js';
  import { subscribeToPush, unsubscribeFromPush } from '#lib/push.ts';
  import Toggle from '#lib/components/ui/Toggle.svelte';
  import { trialDaysLeft } from '#lib/trial.ts';

  let {
    profile,
    plan,
    billingPortalUrl,
    billingInterval,
    subscriptionStatus,
    validUntil
  }: {
    profile: Profile | null;
    plan: 'free' | 'plus';
    billingPortalUrl: string | null;
    billingInterval: string | null;
    subscriptionStatus: string | null;
    validUntil: string | null;
  } = $props();

  const isPlus = $derived(plan === 'plus');
  // Push reminders are a Plus feature. Email reminders are on for every user by
  // default (onboarding), so every user gets the email switch below.
  const pushAllowed = $derived(isPlus && (subscriptionStatus ?? 'active') !== 'cancelled');

  // subscriptionStatus comes from the subscriptions table (written by the LS
  // webhook). It's only null for a brand-new Plus row created by an edge case
  // (e.g. manual backfill without a status) — treat null as 'active' for Plus
  // members so the UI doesn't show a broken state.
  const status = $derived(isPlus ? (subscriptionStatus ?? 'active') : subscriptionStatus);

  // Format ISO date string to a readable date e.g. "14 June 2025"
  function formatDate(iso: string | null): string {
    if (!iso) return '';
    return new Date(iso).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric'
    });
  }

  // subscriptions.valid_until is the single end-of-current-period date: for an
  // active subscription it's the next renewal date, for a cancelled one it's
  // when access ends. Same value, different label depending on status.
  const renewsAt = $derived(formatDate(validUntil));
  const endsAt = $derived(formatDate(validUntil));

  // A trial row has status 'trial' (ai-docs/implementation/free-trial.md). It has no Lemon
  // Squeezy subscription, so there is no renewal date and no billing link.
  const trialDays = $derived(trialDaysLeft(validUntil));

  // Checkout
  let checkoutLoading = $state(false);
  let checkoutError = $state('');

  async function handleCheckout() {
    checkoutError = '';
    checkoutLoading = true;
    try {
      const res = await fetch('/api/lemon/checkout', { method: 'POST' });
      const result = await res.json();
      if (!res.ok) {
        checkoutError = m.checkout_error_generic();
        return;
      }
      window.location.href = result.checkoutUrl;
    } catch {
      checkoutError = m.checkout_error_generic();
    } finally {
      checkoutLoading = false;
    }
  }

  // ── Push reminder toggle ─────────────────────────────────────────────────────
  let dailyReminder = $derived.by(() => profile?.daily_reminder ?? false);
  let reminderError = $state('');

  async function handleReminderToggle() {
    reminderError = '';
    const turningOn = !dailyReminder;
    try {
      if (turningOn) {
        const sub = await subscribeToPush();
        if (!sub) {
          reminderError = m.profile_sub_push_error();
          return;
        }
        dailyReminder = true;
      } else {
        await unsubscribeFromPush();
        dailyReminder = false;
      }
    } catch (err) {
      console.error('[push] toggle failed:', err);
      reminderError = m.profile_sub_generic_error();
    }
  }

  // ── Email reminder toggle ────────────────────────────────────────────────────
  let emailReminder = $derived.by(() => profile?.email_reminder ?? false);
  let emailReminderError = $state('');

  async function handleEmailReminderToggle() {
    emailReminderError = '';
    const turningOn = !emailReminder;
    try {
      const res = await fetch('/api/profile/email-reminder', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: turningOn })
      });
      if (!res.ok) {
        emailReminderError = m.profile_sub_generic_error();
        return;
      }
      emailReminder = turningOn;
    } catch (err) {
      console.error('[email-reminder] toggle failed:', err);
      emailReminderError = m.profile_sub_generic_error();
    }
  }
</script>

<section
  class="rounded-xl border border-gray-200 bg-gray-50 px-6 pt-4 pb-6 dark:border-white/10 dark:bg-indigo-950/60"
>
  <h2 class="mb-5 font-semibold text-gray-800 dark:text-gray-100">
    {m.profile_sub_heading()}
  </h2>

  {#if !isPlus}
    <!-- Free user -->
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p class="text-sm font-medium text-gray-700 dark:text-gray-300">
          {m.profile_sub_plan_free()}
        </p>
      </div>
      <button
        type="button"
        onclick={handleCheckout}
        disabled={checkoutLoading}
        class="inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
      >
        {checkoutLoading ? m.plus_activating() : m.profile_sub_upgrade_cta()}
      </button>
    </div>
    {#if checkoutError}
      <p class="mt-2 text-xs text-red-500">{checkoutError}</p>
    {/if}
  {:else if status === 'trial'}
    <!-- Free trial: Plus until valid_until, no payment yet. Subscribing starts a paid period today. -->
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div class="space-y-1">
        <p class="text-sm font-medium text-gray-700 dark:text-gray-300">
          {m.profile_sub_trial_plan()}
        </p>
        {#if endsAt}
          <p class="text-sm text-gray-600 dark:text-gray-300">
            {m.profile_sub_trial_ends({ date: endsAt })}
          </p>
        {/if}
        <p class="text-sm font-semibold text-indigo-600 dark:text-indigo-400">
          {trialDays <= 1
            ? m.profile_sub_trial_last_day()
            : m.profile_sub_trial_days({ count: trialDays })}
        </p>
        <p class="text-xs text-gray-600 dark:text-gray-300">{m.profile_sub_trial_note()}</p>
      </div>
      <button
        type="button"
        onclick={handleCheckout}
        disabled={checkoutLoading}
        class="inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
      >
        {checkoutLoading ? m.plus_activating() : m.profile_sub_upgrade_cta()}
      </button>
    </div>
    {#if checkoutError}
      <p class="mt-2 text-xs text-red-500">{checkoutError}</p>
    {/if}
  {:else if status === 'cancelled'}
    <!-- Cancelled — still in grace period -->
    <div
      class="rounded-lg border border-orange-200 bg-orange-50 p-4 dark:border-orange-800 dark:bg-orange-900/20"
    >
      <p class="text-sm font-semibold text-orange-700 dark:text-orange-300">
        {endsAt
          ? m.profile_sub_cancelled_heading({ endsAt })
          : m.profile_sub_cancelled_heading_no_date()}
      </p>
      <p class="mt-1 text-sm text-orange-600 dark:text-orange-400">
        {m.profile_sub_cancelled_body()}
      </p>
    </div>
    {#if billingPortalUrl}
      <div class="mt-4 flex flex-wrap gap-3">
        <a
          href={billingPortalUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          {m.profile_sub_reactivate()}
        </a>
        <a
          href={billingPortalUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="rounded-lg border border-white/20 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-white/10 dark:text-gray-300"
        >
          {m.profile_sub_manage_billing()}
        </a>
      </div>
    {/if}
  {:else}
    <!-- Active Plus (status === 'active' or null pre-Phase-2B) -->
    <div class="space-y-1">
      <p class="text-sm text-gray-700 dark:text-gray-300">
        {m.profile_sub_plan_label()}
        <span class="font-semibold text-indigo-600 dark:text-indigo-400">
          {m.profile_sub_plan_plus()}
        </span>
      </p>
      {#if billingInterval === 'year'}
        <p class="text-xs text-gray-600 dark:text-gray-300">{m.profile_sub_billed_annually()}</p>
      {:else if billingInterval === 'month'}
        <p class="text-xs text-gray-600 dark:text-gray-300">{m.profile_sub_billed_monthly()}</p>
      {/if}
      {#if renewsAt}
        <p class="text-sm text-gray-600 dark:text-gray-300">{m.profile_sub_renews()} {renewsAt}</p>
      {/if}
    </div>
    {#if billingPortalUrl}
      <a
        href={billingPortalUrl}
        target="_blank"
        rel="noopener noreferrer"
        class="mt-4 inline-block rounded-lg border border-white/20 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-white/10 dark:text-gray-300"
      >
        {m.profile_sub_manage_billing()}
      </a>
    {/if}
  {/if}

  <!-- Notifications: email reminders for every user, push reminders for Plus -->
  <div class="mt-6 border-t border-gray-200 pt-5 dark:border-white/10">
    <p class="mb-3 text-sm font-medium text-gray-700 dark:text-gray-300">
      {m.profile_sub_notifications_heading()}
    </p>
    <div class="space-y-4">
      {#if pushAllowed}
        <!-- Push reminder -->
        <div>
          <Toggle
            name="daily_reminder"
            label={m.profile_sub_daily_reminder()}
            checked={dailyReminder}
            hint={m.profile_sub_daily_reminder_hint()}
            onchange={handleReminderToggle}
          />
          <p class="mt-1 text-xs text-gray-600 dark:text-gray-300">
            <a
              href="https://www.timeanddate.com/worldclock/fixedtime.html?hour=19&min=0&sec=0"
              target="_blank"
              rel="noopener noreferrer"
              class="underline hover:text-gray-600 dark:hover:text-gray-300"
            >
              {m.profile_sub_timezone_link()}
            </a>
          </p>
          {#if reminderError}
            <p class="mt-1 text-xs text-red-500">{reminderError}</p>
          {/if}
        </div>
      {:else}
        <p class="text-xs text-gray-600 dark:text-gray-300">
          {m.profile_sub_push_plus_only()}
        </p>
      {/if}

      <!-- Email reminder -->
      <div>
        <Toggle
          name="email_reminder"
          label={m.profile_sub_email_reminder()}
          checked={emailReminder}
          hint={m.profile_sub_email_reminder_hint()}
          onchange={handleEmailReminderToggle}
        />
        <p class="mt-1 text-xs text-gray-600 dark:text-gray-300">
          <a
            href="https://www.timeanddate.com/worldclock/fixedtime.html?hour=19&min=0&sec=0"
            target="_blank"
            rel="noopener noreferrer"
            class="underline hover:text-gray-600 dark:hover:text-gray-300"
          >
            {m.profile_sub_timezone_link()}
          </a>
        </p>
        {#if emailReminderError}
          <p class="mt-1 text-xs text-red-500">{emailReminderError}</p>
        {/if}
      </div>
    </div>
  </div>
</section>
