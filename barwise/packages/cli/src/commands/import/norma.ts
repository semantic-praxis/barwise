import { getImporter } from "@barwise/core";
import type { Command } from "commander";
import { basename, extname } from "node:path";
import { openImportTarget } from "../../workspace/importTarget.js";
import { readFile } from "../../workspace/io.js";
import { finishImport, MERGE_YES_HELP } from "./shared.js";

export function addNormaSubcommand(importCmd: Command): void {
  // NORMA .orm XML import
  importCmd
    .command("norma")
    .description("Import ORM model from a NORMA .orm XML file")
    .argument("<file>", "Path to NORMA .orm XML file")
    .option("--output <file>", "Write .orm.yaml to file instead of stdout")
    .option("--yes", MERGE_YES_HELP)
    .option("--name <name>", "Model name (defaults to filename)")
    .action(
      async (
        file: string,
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

          const input = readFile(file);
          if (!input.trim()) {
            process.stderr.write("Error: Source file is empty.\n");
            process.exitCode = 1;
            return;
          }

          const format = getImporter("norma");
          if (!format) {
            process.stderr.write(
              "Error: NORMA import format not registered.\n",
            );
            process.exitCode = 1;
            return;
          }

          if (!format.parse) {
            process.stderr.write(
              "Error: NORMA format does not support text input.\n",
            );
            process.exitCode = 1;
            return;
          }

          const modelName = opts.name ?? basename(file, extname(file));

          process.stderr.write(
            `Importing ORM model from NORMA XML: ${file}\n`,
          );

          const result = format.parse(input, { modelName });

          await finishImport(result, target, opts.output);
        } catch (err) {
          process.stderr.write(`Error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    );
}
