/**
 * Bundle entry point for the standalone CLI.
 *
 * esbuild adds the `#!/usr/bin/env node` banner, so this entry omits the
 * shebang that `src/index.ts` carries for the tsc build. The version is
 * injected by esbuild `define` (the bundle has no sibling package.json),
 * so `import.meta` never reaches the CJS bundle.
 */

import { main } from "./cli.js";

// A CJS bundle has no top-level await, hence `void`. A rejection that is
// not commander's is rethrown by main and ends the process unhandled, as
// before (docs/specs/cli-usage-exit-code.spec.md).
void main(process.env.BARWISE_CLI_VERSION ?? "0.0.0-dev");
