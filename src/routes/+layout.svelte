<script lang="ts">
  import { localeStore } from '#lib/localeStore.svelte.ts';
  import '../app.css';
  import { onMount } from 'svelte';
  import { afterNavigate } from '$app/navigation';
  import { Runatics } from 'runatics';
  import { MetaTags, deepMerge } from 'runes-meta-tags';
  import { page } from '$app/state';
  import Nav from './components/Nav.svelte';
  import Footer from './components/Footer.svelte';
  import MobileTopBar from '#lib/components/app/MobileTopBar.svelte';
  import BottomNav from '#lib/components/app/BottomNav.svelte';
  import MoreSheet from '#lib/components/app/MoreSheet.svelte';
  import { shellMode } from '#lib/app-shell.ts';
  import { shellSession } from '#lib/stores/shellSession.svelte.ts';
  import InAppBrowserBanner from './components/InAppBrowserBanner.svelte';
  import TrialBanner from '#lib/components/TrialBanner.svelte';
  import TrialEndedNotice from '#lib/components/TrialEndedNotice.svelte';
  import RetentionNotice from '#lib/components/RetentionNotice.svelte';
  import OnboardingSlides from '#lib/components/OnboardingSlides.svelte';
  import Toast from '#lib/components/ui/Toast.svelte';
  import CelebrationOverlay from '#lib/components/CelebrationOverlay.svelte';
  import { validFlashcardPathPattern } from '#lib/utils.ts';
  import { languageStore } from '#lib/stores/language.svelte.ts';
  import { FLASHCARD_LANGUAGES } from '#lib/config.ts';
  import {
    LOGIN_EVENT,
    SIGNED_IN_KEY,
    UPGRADE_CLICK_EVENT,
    isNewSignIn,
    trackEvent,
    upgradeClickParams
  } from '#lib/analytics.ts';
  import type { FlashcardLanguage } from '#lib/types.ts';
  import { purgeExpiredParkedProgress } from '#lib/parked-progress.ts';

  let { children, data } = $props();

  // `deepMerge` only copies keys that already exist in the layout meta, and the
  // layout has no `robots`, so a page-level `noindex` would be dropped. Carry it
  // over explicitly (used by /grammar/[topic] for topics without free A1 content).
  let metaTags = $derived(
    page.data.pageMetaTags
      ? {
          ...deepMerge(page.data.layoutMetaTags, page.data.pageMetaTags),
          robots: page.data.pageMetaTags.robots
        }
      : data.layoutMetaTags
  );

  const analyticsId = $derived(data.ANALYTICS_ID_LANGUAGE_APP);

  // Small-screen app shell (ai-docs/implementation/mobile-web-shell.md). `tabs`: bottom bar,
  // compact top bar, no footer. `session`: compact top bar (back arrow), no bottom bar, no footer.
  // `site`: unchanged. Everything below `md` is hidden with CSS only, so the footer links stay in
  // the HTML and Nav stays mounted.
  const mode = $derived(shellMode(page.url.pathname));
  // The spacer mirrors the bar's own visibility rule (BottomNav), so the end of the page is never
  // hidden behind the bar.
  const showBottomNav = $derived(mode === 'tabs' && !shellSession.hidden);
  // The guest Profile tab opens a bottom sheet with the More links (Phase 5).
  let moreOpen = $state(false);

  // Onboarding display logic (derived so they react to invalidation after PATCH)
  const showOnboardingSlides = $derived(
    !!data.user && !data.onboardingDone && data.onboardingSnoozedAt === null
  );

  // Persist last-visited page on in-app navigations only.
  afterNavigate(({ from, to, shallow, type }) => {
    if (shallow && type === 'goto') return;

    if (from !== null && to?.url.pathname && validFlashcardPathPattern.test(to.url.pathname)) {
      localStorage.setItem('last-flashcard-path', to.url.pathname);
    }
  });

  // GA key event "login": fires when the signed-in user on this device changes from none (or
  // another account) to this one. An effect, so a sign-in without a full page load counts too.
  $effect(() => {
    const userId = (data.user?.id as string | undefined) ?? null;
    try {
      const previous = localStorage.getItem(SIGNED_IN_KEY) || null;
      if (isNewSignIn(previous, userId)) {
        trackEvent(LOGIN_EVENT, { plan: String(page.data.plan ?? 'free') });
      }
      localStorage.setItem(SIGNED_IN_KEY, userId ?? '');
    } catch {
      /* storage blocked: skip the event rather than fire it on every page */
    }
  });

  // Delete parked progress older than 90 days on every visit, not only at login and logout, so
  // the privacy page's retention statement holds for a browser that nobody logs in or out of.
  onMount(() => purgeExpiredParkedProgress());

  // Prevent horizontal swipe-to-pan on Android PWA.
  onMount(() => {
    // GA key event "upgrade_click": one capture-phase listener sees every link to /plus, whatever
    // its ?ref=, including those SvelteKit handles as client-side navigation.
    function onUpgradeClick(e: MouseEvent) {
      const link = (e.target as Element | null)?.closest?.('a[href]');
      if (!link) return;
      const params = upgradeClickParams(link.getAttribute('href') ?? '', location.href);
      if (params) {
        trackEvent(UPGRADE_CLICK_EVENT, {
          ...params,
          from_path: location.pathname,
          plan: String(page.data.plan ?? 'guest')
        });
      }
    }
    document.addEventListener('click', onUpgradeClick, true);

    // Sync profile's flashcard_language into the store (overrides localStorage default).
    // This ensures the flashcard page uses the correct language for authenticated users.
    if (data.flashcardLanguage && data.flashcardLanguage in FLASHCARD_LANGUAGES) {
      languageStore.set(data.flashcardLanguage as FlashcardLanguage);
    }

    let startX = 0;
    let startY = 0;

    function onTouchStart(e: TouchEvent) {
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    }

    function onTouchMove(e: TouchEvent) {
      const dx = Math.abs(e.touches[0].clientX - startX);
      const dy = Math.abs(e.touches[0].clientY - startY);
      if (dx > dy) e.preventDefault();
    }

    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchmove', onTouchMove, { passive: false });

    return () => {
      document.removeEventListener('click', onUpgradeClick, true);
      document.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchmove', onTouchMove);
    };
  });
</script>

<Runatics {analyticsId} />
<MetaTags {...metaTags} />

{#key localeStore.current}
  {#if showOnboardingSlides}
    <OnboardingSlides />
  {/if}

  <Nav hideOnSmall={mode !== 'site'} />
  {#if mode !== 'site'}
    <MobileTopBar />
  {/if}
  <TrialBanner />
  <TrialEndedNotice />
  <RetentionNotice />

  <!-- The border is the divider above the footer, so it goes where the footer is hidden (shell
       routes below md); the bottom bar has its own top border. -->
  <section
    class={[
      'border-b border-gray-300 px-4 pb-8 dark:border-gray-600',
      mode !== 'site' && 'max-md:border-b-0'
    ]}
  >
    <div class="mx-auto max-w-7xl text-center">{@render children()}</div>
  </section>

  <div class={mode === 'site' ? '' : 'max-md:hidden'}>
    <Footer />
  </div>

  {#if showBottomNav}
    <div class="h-[calc(4rem+env(safe-area-inset-bottom))] md:hidden" aria-hidden="true"></div>
  {/if}
  <BottomNav onGuestProfile={() => (moreOpen = true)} />
  <MoreSheet bind:open={moreOpen} />
{/key}

<InAppBrowserBanner />
<Toast />
<!-- Outside the locale key block, so it stays mounted; it renders only while a milestone is due. -->
<CelebrationOverlay />
