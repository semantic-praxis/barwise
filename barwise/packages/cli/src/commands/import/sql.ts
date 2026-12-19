import { getImporter } from "@barwise/core";
import { SQL_DIALECTS } from "@barwise/core/sql";
import type { Command } from "commander";
import { statSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { openImportTarget } from "../../workspace/importTarget.js";
import { readFile } from "../../workspace/io.js";
import { finishImport, INFER_REFERENCES_HELP, MERGE_YES_HELP } from "./shared.js";

export function addSqlSubcommand(importCmd: Command): void {
  // SQL file/directory import
  importCmd
    .command("sql")
    .description("Import ORM model from raw SQL files")
    .argument("<source>", "Path to SQL file or directory of SQL files")
    .option("--output <file>", "Write .orm.yaml to file instead of stdout")
    .option("--yes", MERGE_YES_HELP)
    .option("--name <name>", "Model name (defaults to filename/dirname)")
    .option(
      "--dialect <dialect>",
      `SQL dialect (${SQL_DIALECTS.join(", ")})`,
    )
    .option(
      "--infer-references",
      INFER_REFERENCES_HELP,
    )
    .action(
      async (
        source: string,
        opts: {
          output?: string;
          yes?: boolean;
          name?: string;
          dialect?: string;
          inferReferences?: boolean;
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

          const resolvedSource = resolve(source);

          const format = getImporter("sql");
          if (!format) {
            process.stderr.write(
              "Error: sql import format not registered.\n",
            );
            process.exitCode = 1;
            return;
          }

          const modelName = opts.name ?? basename(resolvedSource, extname(resolvedSource));
          const importOpts: Record<string, unknown> = { modelName };
          if (opts.dialect) {
            importOpts["dialect"] = opts.dialect;
          }
          if (opts.inferReferences) importOpts["inferReferences"] = true;

          process.stderr.write(
            `Importing ORM model from SQL: ${resolvedSource}\n`,
          );

          // Detect if source is a file or directory. Only the stat is
          // guarded here: a parse error, such as an unsupported dialect, is
          // reported as itself by the outer handler, not as "Cannot access".
          let sourceStat;
          try {
            sourceStat = statSync(resolvedSource);
          } catch (statErr) {
            process.stderr.write(
              `Error: Cannot access "${resolvedSource}": ${(statErr as Error).message}\n`,
            );
            process.exitCode = 1;
            return;
          }
          let result;
          if (sourceStat.isDirectory()) {
            if (!format.parseAsync) {
              process.stderr.write(
                "Error: sql format does not support directory parsing.\n",
              );
              process.exitCode = 1;
              return;
            }
            result = await format.parseAsync(resolvedSource, importOpts);
          } else {
            if (!format.parse) {
              process.stderr.write(
                "Error: sql format does not support text parsing.\n",
              );
              process.exitCode = 1;
              return;
            }
            const input = readFile(resolvedSource);
            result = format.parse(input, importOpts);
          }

          await finishImport(result, target, opts.output);
        } catch (err) {
          process.stderr.write(`Error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    );
}
