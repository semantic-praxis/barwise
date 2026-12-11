#!/usr/bin/env node
/**
 * The first half of `npm run package`, before vsce: get the directory
 * ready to package. A separate `prepackage` script would not run, because
 * barwise/.npmrc sets ignore-scripts, which skips pre- and post- scripts.
 *
 * vsce reads the license from the extension's own directory and will not
 * follow `SEE LICENSE IN ../../LICENSE` out of it: before this script,
 * vsce printed "WARNING ../../LICENSE not found" and packaged a .vsix
 * with no license in it. The
 * license lives once, at barwise/LICENSE; this copies it in for the
 * package, and the copy is gitignored, so there is no second tracked
 * file to drift.
 *
 * `npm run package` is the one command CI and release.yml both run, so
 * the check CI makes (vsce's own validation: engines.vscode against
 * @types/vscode, the manifest, the file list) is the packaging the
 * release does (barwise-1052).
 */
import { copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");

// vsce packages whatever dist/ holds; an absent build would still package,
// as an extension with nothing to run.
if (!existsSync(join(PACKAGE_DIR, "dist", "client", "extension.js"))) {
  console.error("prepackage: dist/client/extension.js is missing; run `npm run build` first.");
  process.exit(2);
}
copyFileSync(join(PACKAGE_DIR, "..", "..", "LICENSE"), join(PACKAGE_DIR, "LICENSE"));
