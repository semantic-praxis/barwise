import { getImporter } from "@barwise/core";
import type { Command } from "commander";
import { basename, resolve } from "node:path";
import { openImportTarget } from "../../workspace/importTarget.js";
import { finishImport, MERGE_YES_HELP } from "./shared.js";

export function addDbtSubcommand(importCmd: Command): void {
  // Directory-based import (dbt project)
  importCmd
    .command("dbt")
    .description("Import ORM model from a dbt project directory")
    .argument("<dir>", "Path to dbt project directory")
    .option("--output <file>", "Write .orm.yaml to file instead of stdout")
    .option("--yes", MERGE_YES_HELP)
    .option("--name <name>", "Model name (defaults to directory name)")
    .action(
      async (
        dir: string,
        opts: {
          output?: string;
          yes?: boolean;
          name?: string;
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

          const format = getImporter("dbt");
          if (!format) {
            process.stderr.write(
              "Error: dbt import format not registered.\n",
            );
            process.exitCode = 1;
            return;
          }

          if (!format.parseAsync) {
            process.stderr.write(
              "Error: dbt format does not support async parsing.\n",
            );
            process.exitCode = 1;
            return;
          }

          const modelName = opts.name ?? basename(resolvedDir);

          process.stderr.write(
            `Importing ORM model from dbt project: ${resolvedDir}\n`,
          );

          // The tool layer (not core) reads the environment for dbt
          // dialect detection and passes it in explicitly.
          const result = await format.parseAsync(resolvedDir, {
            modelName,
            dbtTargetType: process.env["DBT_TARGET_TYPE"] ?? process.env["DBT_ADAPTER"],
            dbtProfilesHome: process.env["HOME"] ?? process.env["USERPROFILE"],
          });

          await finishImport(result, target, opts.output);
        } catch (err) {
          process.stderr.write(`Error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    );
}
