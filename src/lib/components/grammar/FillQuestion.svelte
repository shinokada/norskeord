<script lang="ts">
  import { fromAction } from 'svelte/attachments';
  import type { GrammarQuestion } from '#lib/types.ts';
  import { autosize } from '#lib/actions/autosize.ts';

  let { question, onsubmit }: { question: GrammarQuestion; onsubmit: (answer: string) => void } =
    $props();

  let value = $state('');
  let inputRef = $state<HTMLTextAreaElement | null>(null);

  // Some `fill` questions ask the learner to pick a word out of a complete
  // sentence (e.g. «Skriv objektet i setningen.») and have no blank in it. Only
  // call it a blank when the sentence actually has one (a run of underscores).
  const hasBlank = $derived(/_{2,}/.test(question.sentence ?? ''));

  // The data lists the answer first in most questions, so show the word bank in a
  // random order. Recomputed only when the question changes, so it stays stable
  // while the learner types.
  const shuffledWords = $derived.by(() => {
    const list = [...(question.words ?? [])];
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  });

  // Reset + focus whenever the question changes.
  $effect(() => {
    void question.id;
    value = '';
    setTimeout(() => inputRef?.focus(), 0);
  });
</script>

<p
  id="fill-{question.id}-instr"
  class="mb-3 text-xs font-semibold tracking-wide text-gray-600 uppercase dark:text-gray-300"
>
  {hasBlank ? 'Fyll inn i den tomme plassen' : 'Skriv svaret'}
</p>

{#if question.prompt}
  <p
    id="fill-{question.id}-prompt"
    class="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300"
  >
    {question.prompt}
  </p>
{/if}

<p id="fill-{question.id}-sentence" class="mb-4 text-lg font-medium text-gray-900 dark:text-white">
  {question.sentence}
</p>

{#if question.words && question.words.length}
  <div class="mb-4 flex flex-wrap gap-2">
    {#each shuffledWords as word (word)}
      <span
        class="rounded-lg border border-gray-200 bg-gray-50 px-3 py-1 text-sm text-gray-600 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300"
      >
        {word}
      </span>
    {/each}
  </div>
{/if}

<div class="flex items-start gap-2">
  <textarea
    bind:this={inputRef}
    rows="1"
    enterkeyhint="go"
    aria-labelledby="fill-{question.id}-instr fill-{question.id}-prompt fill-{question.id}-sentence"
    bind:value
    {@attach fromAction(autosize, () => value)}
    placeholder="Skriv svaret ditt…"
    onkeydown={(e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        onsubmit(value);
      }
    }}
    class="min-w-0 flex-1 resize-none overflow-hidden rounded-lg border border-gray-300 px-4 py-2.5 text-sm text-gray-800 placeholder-gray-500 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500 focus:outline-none dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 dark:placeholder-gray-400 dark:focus:ring-indigo-400"
  ></textarea>
  <button
    type="button"
    onclick={() => onsubmit(value)}
    class="shrink-0 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 focus:ring-4 focus:ring-indigo-300 focus:outline-none"
  >
    Sjekk
  </button>
</div>
<div class="mt-3">
  <button
    type="button"
    onclick={() => onsubmit('')}
    class="rounded text-xs text-gray-600 hover:text-gray-900 hover:underline focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:outline-none dark:text-gray-300 dark:hover:text-white dark:focus-visible:ring-indigo-400"
  >
    Hopp over
  </button>
</div>
