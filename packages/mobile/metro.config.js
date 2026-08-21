const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');

/**
 * Metro configuration for this monorepo.
 *
 * Two things Metro does not infer on its own:
 *  - it only watches the app folder by default, so edits to @buy-smart/client
 *    would not trigger a reload;
 *  - it only resolves from the app's own node_modules, so hoisted dependencies
 *    at the workspace root would not be found.
 */
const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];
// Hierarchical lookup stays ON. It is tempting to disable it to guarantee a
// single copy of React, but npm already hoists React to the workspace root, and
// disabling it breaks any dependency that keeps a nested copy of a transitive
// dep — Expo's own whatwg-url-without-unicode does exactly that, and the build
// fails on a module name with no obvious connection to this file.

module.exports = config;
