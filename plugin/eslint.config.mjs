import obsidianmd from 'eslint-plugin-obsidianmd'
import tseslint from 'typescript-eslint'
import pluginVue from 'eslint-plugin-vue'
import vueParser from 'vue-eslint-parser'
import prettierRecommended from 'eslint-plugin-prettier/recommended'

/**
 * Obsidian ships its own ESLint plugin encoding the rules a plugin must follow to be accepted
 * into the community directory (https://github.com/obsidianmd/eslint-plugin). Its `recommended`
 * preset is the authority here, so it is taken whole rather than cherry-picked.
 *
 * The preset also bundles `typescript-eslint`'s `recommended-type-checked`. Those rules are
 * general TypeScript hygiene, not Obsidian requirements, and this codebase predates them by
 * tens of thousands of lines. The ones that would fire in the hundreds are relaxed at the
 * bottom of this file, each with the reason it was relaxed. Everything under `obsidianmd/`
 * keeps the severity Obsidian gave it.
 *
 * **Run this from the repository root, not from `plugin/`.** Several rules
 * (`validate-manifest`, `no-unsupported-api`) read `manifest.json` from the working directory,
 * and the manifest lives in the root because that is where Obsidian's directory reads it. The
 * `lint` script in `plugin/package.json` changes directory for you; paths below are therefore
 * relative to the repository root.
 */

/**
 * The sentence-case rule *replaces* its brand list when given one, so the shipped list is
 * loaded and this project's own names appended — otherwise passing `Abele` would silently
 * lose `Markdown`, `Obsidian`, `GitHub` and the rest. `Cursor` is dropped: it ships as the
 * name of the editor, which would capitalise the caret in "Paste from clipboard at cursor".
 * The fallback keeps the rule usable if a future version moves the file.
 */
const shippedBrands = await import('eslint-plugin-obsidianmd/dist/lib/rules/ui/brands.js')
  .then((m) => m.DEFAULT_BRANDS)
  .catch(() => ['Obsidian', 'Markdown', 'GitHub', 'OpenAI'])

const brands = [
  ...shippedBrands.filter((brand) => brand !== 'Cursor'),
  'Abele',
  'Dataview',
  'Firefly III',
  'Toggl',
  'HEIC',
  'HEIF',
]

/** Obsidian's own rules, lifted out of the preset so `.vue` files can be held to them too. */
const obsidianRules = Object.fromEntries(
  obsidianmd.configs.recommended
    .flatMap((entry) => Object.entries(entry.rules ?? {}))
    .filter(([rule]) => rule.startsWith('obsidianmd/'))
)

/**
 * Obsidian's rules ship as warnings, and `npm run lint` exits 0 on warnings — so a new
 * violation would pass CI unnoticed. The codebase is clean of them, so they are raised to
 * errors here (options preserved) and CI fails on the next one. Everything outside
 * `obsidianmd/` keeps the severity the preset gave it.
 */
const asError = (entry) => {
  const severity = Array.isArray(entry) ? entry[0] : entry
  // A rule the preset switches off stays off: Obsidian chose not to require it.
  if (severity === 'off' || severity === 0) return entry
  return Array.isArray(entry) ? ['error', ...entry.slice(1)] : 'error'
}

/**
 * Rules from the bundled `recommended-type-checked` preset that this codebase does not follow.
 * They are switched off rather than left failing so that a real Obsidian violation is never
 * buried under hundreds of pre-existing findings.
 */
const relaxedTypeCheckedRules = {
  // The project deliberately allows `any` at the API and script boundaries.
  '@typescript-eslint/no-explicit-any': 'off',
  '@typescript-eslint/no-unsafe-assignment': 'off',
  '@typescript-eslint/no-unsafe-member-access': 'off',
  '@typescript-eslint/no-unsafe-argument': 'off',
  '@typescript-eslint/no-unsafe-call': 'off',
  '@typescript-eslint/no-unsafe-return': 'off',
  // Fire-and-forget is intentional in event handlers and command callbacks; kept visible.
  '@typescript-eslint/no-floating-promises': 'warn',
  '@typescript-eslint/no-misused-promises': 'warn',
  '@typescript-eslint/unbound-method': 'warn',
  '@typescript-eslint/no-base-to-string': 'warn',
  '@typescript-eslint/no-unnecessary-type-assertion': 'warn',
  '@typescript-eslint/restrict-template-expressions': 'warn',
  '@typescript-eslint/no-empty-object-type': 'warn',
  '@typescript-eslint/no-empty-function': 'off',
  '@typescript-eslint/no-non-null-assertion': 'off',
  '@typescript-eslint/no-unused-vars': [
    'warn',
    { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
  ],
  // Vite resolves everything into one bundle; devDependencies at build time are expected.
  'import/no-extraneous-dependencies': 'off',
}

// These blocks explicitly disable every type-aware and external Obsidian rule. Shared with
// the cached runner so content caching never covers a type-dependent source file.
export const nonTypedPatterns = [
  'plugin/tests/**',
  'plugin/*.config.*',
  'plugin/.prettierrc.mjs',
  'plugin/eslint.review.mjs',
  'plugin/version-bump.mjs',
]

export default [
  {
    ignores: [
      '**/node_modules/**',
      // Disposable clean-archive build/test fixtures, never project source or committed.
      '.scratch/**',
      'plugin/build/**',
      'plugin/dist/**',
      'plugin/coverage/**',
      'plugin/scripts/**',
      'plugin/main.js',
      // Third-party source carried at a pinned commit; see its README. Not ours to restyle.
      'plugin/src/vendor/**',
      // Read from disk by `validate-manifest`, not linted as source files.
      'manifest.json',
      'versions.json',
    ],
  },

  // The preset points its JSON blocks at a root `package.json`; this project's lives in
  // `plugin/`, so those blocks are re-aimed rather than re-declared — that keeps the plugins
  // they register (`json`, `depend`) attached to the rules they enable.
  ...obsidianmd.configs.recommended.map((entry) =>
    Array.isArray(entry.files) && entry.files.includes('package.json')
      ? {
          ...entry,
          files: entry.files.map((f) => (f === 'package.json' ? 'plugin/package.json' : f)),
        }
      : entry
  ),

  {
    languageOptions: {
      parserOptions: {
        project: './tsconfig.eslint.json',
        extraFileExtensions: ['.vue'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },

  // eslint-plugin-vue's flat presets leave their rule blocks unscoped, which would apply Vue
  // rules to `package.json` and crash the JSON parser, so every block is pinned to `.vue`.
  // They sit above `prettierRecommended` so that eslint-config-prettier can switch off the
  // formatting rules among them.
  ...pluginVue.configs['flat/recommended'].map((entry) => ({ ...entry, files: ['**/*.vue'] })),

  prettierRecommended,

  {
    files: ['**/*.{ts,tsx,mts,cts,js,mjs,cjs,vue}'],
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      ...relaxedTypeCheckedRules,
      ...Object.fromEntries(
        Object.entries(obsidianRules).map(([rule, entry]) => [rule, asError(entry)])
      ),
      // The global `app` is Obsidian's debugging handle; everything here reaches the real one
      // through `GlobalStore`. `fetch` and `localStorage` have Obsidian equivalents.
      'no-restricted-globals': asError(
        obsidianmd.configs.recommended
          .flatMap((entry) => Object.entries(entry.rules ?? {}))
          .find(([rule]) => rule === 'no-restricted-globals')?.[1] ?? 'error'
      ),
      // Proper nouns this codebase uses; see `brands` above.
      'obsidianmd/ui/sentence-case': ['error', { brands }],
      'prettier/prettier': 'warn',
      'vue/multi-word-component-names': 'off',
      // `console.debug` is the plugin's diagnostic channel and is kept deliberately.
      'no-console': ['warn', { allow: ['debug', 'warn', 'error'] }],
      // TypeScript already reports an undefined identifier, and it knows about `process` and
      // `__dirname` from the types this project pulls in; ESLint does not and reports both.
      'no-undef': 'off',
    },
  },

  /**
   * Obsidian's preset only looks at `.ts`. Most of this plugin's UI is Vue, and the rules that
   * matter most there — no hardcoded styles, popout-safe timers and documents, sentence case —
   * apply just as much inside a component. Vue files are parsed with `vue-eslint-parser` and
   * held to the same Obsidian rules.
   *
   * eslint-plugin-vue's flat presets leave their rule blocks unscoped, which would apply Vue
   * rules to `package.json` and crash the JSON parser, so every block is pinned to `.vue`.
   */
  {
    files: ['**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        parser: tseslint.parser,
        ecmaVersion: 'latest',
        sourceType: 'module',
        extraFileExtensions: ['.vue'],
      },
    },
    plugins: { obsidianmd: obsidianmd.plugin ?? obsidianmd },
    rules: {
      // Same rules and the same raised severity as the block above, so a component is held to
      // the guidelines exactly as a `.ts` file is.
      ...Object.fromEntries(
        Object.entries(obsidianRules).map(([rule, entry]) => [rule, asError(entry)])
      ),
      'obsidianmd/ui/sentence-case': ['error', { brands }],
      // Need type information, which is not available for `.vue` single-file components here.
      'obsidianmd/no-unsupported-api': 'off',
      'obsidianmd/no-tfile-tfolder-cast': 'off',
      'obsidianmd/settings-tab/prefer-setting-definitions': 'off',
      'obsidianmd/settings-tab/require-display': 'off',
      'obsidianmd/settings-tab/prefer-update-over-display': 'off',
      'obsidianmd/settings-tab/no-deprecated-display': 'off',
      'obsidianmd/validate-manifest': 'off',
      'obsidianmd/validate-license': 'off',
      'obsidianmd/sample-names': 'off',
      'obsidianmd/no-sample-code': 'off',
      'vue/multi-word-component-names': 'off',
      'vue/no-v-html': 'error',
      /**
       * Severities carried over from the project's previous `.eslintrc`. Two components take
       * an object prop and edit it in place; the flat presets rate that an error, the project
       * had already settled on a warning, and changing how those components communicate is not
       * an Obsidian requirement.
       */
      'vue/no-mutating-props': ['warn', { shallowOnly: true }],
      'vue/no-unused-vars': ['warn', { ignorePattern: '^_' }],
      'vue/no-dupe-keys': 'warn',
      'vue/no-use-v-if-with-v-for': 'warn',
      'vue/require-toggle-inside-transition': 'warn',
      'vue/require-v-for-key': 'warn',
      'vue/valid-v-for': 'warn',
      // typescript-eslint switches these off for `.ts` because TypeScript already reports
      // them; the same applies inside a component's `<script setup lang="ts">`.
      'no-unused-vars': 'off',
      'no-undef': 'off',
    },
  },

  /**
   * Three findings this plugin cannot clear, recorded here rather than silenced at the call site.
   *
   * Obsidian's preset forbids `eslint-disable` comments for its own rules, and its review
   * reports any it finds as a **Risk** — which is what a first submission was rejected for. So
   * the exception lives in this file, which is the project's to set, instead of in the source.
   * Their review still reports both; it reports them as ordinary findings rather than as a
   * suppression, and each is a deliberate, disclosed property of the plugin:
   *
   *   - Running a script the user wrote in their own vault requires compiling it. There is no
   *     variant of that feature without dynamic evaluation.
   *   - The settings tab is a Vue application. `getSettingDefinitions()` would make it
   *     searchable, but Obsidian renders declaratively from it and never calls `display()`, so
   *     adopting it means replacing the whole settings UI.
   *   - A script's view carries CSS the script wrote at run time, for that one tab. It cannot
   *     be in `styles.css`, which is written before any script is, and it must not reach the
   *     rest of the app — so it goes into a `<style>` made in the tab's own document with every
   *     selector prefixed by the tab's root.
   *
   * All three are explained at their site and in docs/Obsidian compliance.md. Left as warnings
   * so a *new* violation of any of these rules elsewhere still fails the build.
   */
  // Presentation core is shared with hosts without Obsidian's Document.win/createEl extensions.
  // Native DOM creation is intentional here; the adapter still uses Obsidian's element helpers.
  {
    files: ['plugin/src/slides/core/**/*.ts'],
    rules: { 'obsidianmd/prefer-create-el': 'off' },
  },
  {
    files: ['plugin/src/scripting/scriptCompiler.ts'],
    rules: {
      'obsidianmd/rule-custom-message': 'warn',
      '@typescript-eslint/no-implied-eval': 'warn',
    },
  },
  {
    files: ['plugin/src/settings.ts'],
    rules: { 'obsidianmd/settings-tab/prefer-setting-definitions': 'warn' },
  },
  {
    files: ['plugin/src/components/ScriptView.vue'],
    rules: { 'obsidianmd/no-forbidden-elements': 'warn' },
  },

  /**
   * `js-yaml` is declared because it is bundled — it used to arrive transitively, which meant
   * the build depended on a package nothing asked for. `depend` would rather it were the `yaml`
   * package. The real destination is neither: Obsidian exports `parseYaml`/`stringifyYaml`, and
   * parts of this plugin already use them. Consolidating means every generated frontmatter is
   * written by a different serialiser — `dump(…, { lineWidth: -1 })` keeps long URLs on one
   * line, and Obsidian's takes no options — so it changes what lands in people's notes and
   * belongs in its own change with tests, not in a release fix.
   */
  {
    files: ['plugin/package.json'],
    rules: { 'depend/ban-dependencies': 'warn' },
  },

  /**
   * Tests drive the plugin from the outside: they build fixtures, reach for `globalThis`, and
   * write UI strings that are assertions rather than user-facing text. Obsidian's UI and
   * runtime rules do not apply to them. This block is last so that it also switches off the
   * type-aware rules re-enabled above — `tsconfig.json` covers `src` only, so those rules have
   * no TypeScript program here and would crash rather than report.
   */
  {
    files: nonTypedPatterns,
    languageOptions: { parserOptions: { projectService: false, project: false } },
    rules: {
      ...tseslint.configs.disableTypeChecked.rules,
      ...Object.fromEntries(Object.keys(obsidianRules).map((rule) => [rule, 'off'])),
      'no-console': 'off',
    },
  },

  // These menu drivers interpolate browser programs from TypeScript identifiers.
  // The main type check excludes the e2e tier, so check those references here.
  {
    files: ['plugin/tests/e2e/helpers/{canvasChrome,nativeMenu}.ts'],
    rules: { 'no-undef': 'error' },
  },

  // The iOS lab runs in Safari and on the Mac, not in Obsidian: `fetch` is what a page has there,
  // and the lab server imports its own freshly built bundle.
  {
    files: ['plugin/tests/ios/**'],
    rules: { 'no-restricted-globals': 'off', 'no-unsanitized/method': 'off' },
  },
]
