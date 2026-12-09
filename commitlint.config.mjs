/**
 * Commit message rules (Conventional Commits).
 *
 * The commit-msg hook runs commitlint, and these types/scopes map cleanly to
 * changelog tools such as git-cliff, conventional-changelog, and semantic-release.
 * See CONTRIBUTING.md for the human-readable guide.
 */

export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'type-enum': [
      2,
      'always',
      [
        'feat',
        'fix',
        'docs',
        'test',
        'refactor',
        'perf',
        'build',
        'ci',
        'chore',
        'style',
        'revert',
      ],
    ],
    // Scope is optional, but when used it must be one of these names.
    'scope-enum': [
      2,
      'always',
      [
        'plugin-sdk',
        'runtime',
        'presentation-core',
        'presentation-dom',
        'presentation-gl',
        'web',
        'cli',
        'assets-web',
        'audio-web',
        'clock-web',
        'env-web',
        'storage-web',
        'wasm-web',
        'demo',
        'desktop',
        'docs',
        'deps',
        'repo',
      ],
    ],
    'scope-case': [2, 'always', 'lower-case'],
    'subject-empty': [2, 'never'],
    'subject-full-stop': [2, 'never', '.'],
    // Language-neutral: allow English sentences and Chinese subjects alike.
    'subject-case': [0],
    'header-max-length': [2, 'always', 100],
  },
};
