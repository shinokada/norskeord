You are able to use the Svelte MCP server, where you have access to comprehensive Svelte 5 and SvelteKit documentation. Here's how to use the available tools effectively:

## Blog post tags — canonical taxonomy

All posts in `src/lib/posts/` must use **only** tags from `CANONICAL_TAGS` in
`src/lib/admin/blogUtils.ts`, which is the source of truth. Usually pick 2 tags; 3 is fine when
each one is accurate. If a needed tag does not exist, add it to `CANONICAL_TAGS` (and its test)
and to this table.

| Tag                  | Use for                                                         |
| -------------------- | --------------------------------------------------------------- |
| `adjectives`         | posts about adjective meaning, choice, or nuance                |
| `adverbs`            | posts about adverb meaning, choice, or nuance                   |
| `verbs`              | verb meaning, modal verbs, verb conjugation                     |
| `nouns`              | nouns, professions, compound words, gender                      |
| `grammar`            | word order, sentence structure, negation, prepositions, clauses |
| `vocabulary`         | word choice, near-synonyms, nuance between words                |
| `expressions`        | phrases, idioms, fixed expressions, colloquialisms              |
| `pronunciation`      | spoken vs written register, sounds, rhythm                      |
| `study-tips`         | learning strategy, app usage guides                             |
| `prepositions`       | preposition choice and use                                      |
| `word-order`         | placement of words, for example the V2 rule                     |
| `sentence-structure` | how clauses and sentences are built                             |
| `conjunctions`       | conjunctions and subjunctions                                   |
| `spelling`           | spelling and written forms                                      |
| `comparison`         | posts that compare similar words or forms                       |
| `word-formation`     | prefixes, suffixes, compound words                              |
| `modal-verbs`        | modal verbs                                                     |
| `phrases`            | useful phrases                                                  |
| `questions`          | questions and question words                                    |
| `pronouns`           | pronoun meaning and use                                         |
| `muntlig`            | spoken Norwegian                                                |
| `culture`            | Norwegian culture and society                                   |

**Notes:**

- `professions` is NOT a tag — use `nouns`
- Guide posts (`type: guide`) typically use `study-tips`
- Most word-pair posts need just 2 tags: the part-of-speech tag + `vocabulary`

---

## Available Svelte MCP Tools:

### 1. list-sections

Use this FIRST to discover all available documentation sections. Returns a structured list with titles, use_cases, and paths.
When asked about Svelte or SvelteKit topics, ALWAYS use this tool at the start of the chat to find relevant sections.

### 2. get-documentation

Retrieves full documentation content for specific sections. Accepts single or multiple sections.
After calling the list-sections tool, you MUST analyze the returned documentation sections (especially the use_cases field) and then use the get-documentation tool to fetch ALL documentation sections that are relevant for the user's task.

### 3. svelte-autofixer

Analyzes Svelte code and returns issues and suggestions.
You MUST use this tool whenever writing Svelte code before sending it to the user. Keep calling it until no issues or suggestions are returned.

### 4. playground-link

Generates a Svelte Playground link with the provided code.
After completing the code, ask the user if they want a playground link. Only call this tool after user confirmation and NEVER if code was written to files in their project.

### 5. Use ASD-STE100 English to explain

## Other notes

You can find db schema in supabase/current-schema.sql, current-functions.sql and current-cron-push-notification.sql. You can find all the db migration files in supabase/migrations directory.
