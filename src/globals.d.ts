declare module 'escape-path-with-spaces';
declare module 'shell-path';

/**
 * Obsidian 1.13's typings dropped the ambient `app` global. The runtime global
 * still exists, but it is deprecated and plugins are expected to use the `App`
 * instance handed to them instead.
 *
 * This declaration keeps the existing call sites compiling. It is deliberate
 * technical debt, not an endorsement: each remaining use should be migrated to
 * a threaded `App` reference, at which point this can be deleted.
 *
 * Declared with `var` rather than `const` so it is a property of `globalThis`,
 * which the tests rely on when they stub it out.
 */
// eslint-disable-next-line no-var -- must be `var`; let/const are not properties of globalThis
declare var app: import('obsidian').App;
