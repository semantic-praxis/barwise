import { getImporter } from "@barwise/core";
import type { Command } from "commander";
import { basename, resolve } from "node:path";
import { openImportTarget } from "../../workspace/importTarget.js";
import { finishImport, MERGE_YES_HELP } from "./shared.js";

export function addCodeSubcommands(importCmd: Command): void {
  // Directory-based code imports (TypeScript, Java, Kotlin)
  for (const lang of ["typescript", "java", "kotlin"] as const) {
    const displayName = lang.charAt(0).toUpperCase() + lang.slice(1);

    importCmd
      .command(lang)
      .description(`Import ORM model from a ${displayName} project directory`)
      .argument("<dir>", `Path to ${displayName} project directory`)
      .option("--output <file>", "Write .orm.yaml to file instead of stdout")
      .option("--yes", MERGE_YES_HELP)
      .option("--name <name>", "Model name (defaults to directory name)")
      .option(
        "--lsp-command <cmd>",
        `Custom LSP command (e.g. '${
          lang === "typescript"
            ? "typescript-language-server --stdio"
            : lang === "java"
            ? "jdtls"
            : "kotlin-language-server"
        }')`,
      )
      .action(
        async (
          dir: string,
          opts: {
            output?: string;
            yes?: boolean;
            name?: string;
            lspCommand?: string;
          },
        ) => {
          try {
            // Before any work: an existing --output is merged into, and a file
            // that cannot be, or a merge nobody can answer, refuses now.
            const target = openImportTarget(opts.output, opts.yes === true);
            if (target.kind === "refused") {
              process.stderr.write(`${target.message}\n`);
              process.exitCode = target.exitCode;
              return;
            }

            const resolvedDir = resolve(dir);

            const format = getImporter(lang);
            if (!format) {
              process.stderr.write(
                `Error: ${displayName} import format not registered.\n`,
              );
              process.exitCode = 1;
              return;
            }

            if (!format.parseAsync) {
              process.stderr.write(
                `Error: ${displayName} format does not support async parsing.\n`,
              );
              process.exitCode = 1;
              return;
            }

            const modelName = opts.name ?? basename(resolvedDir);

            process.stderr.write(
              `Importing ORM model from ${displayName} project: ${resolvedDir}\n`,
            );

            const importOpts: Record<string, unknown> = { modelName };
            if (opts.lspCommand) {
              importOpts["lspCommand"] = opts.lspCommand;
            }

            const result = await format.parseAsync(resolvedDir, importOpts);

            await finishImport(result, target, opts.output);
          } catch (err) {
            process.stderr.write(`Error: ${(err as Error).message}\n`);
            process.exitCode = 1;
          }
        },
      );
  }
}
