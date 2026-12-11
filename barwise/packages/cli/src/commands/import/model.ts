import { getImporter, listImporters, OrmYamlSerializer } from "@barwise/core";
import type { Command } from "commander";
import { statSync } from "node:fs";
import { basename, extname } from "node:path";
import { readFile, writeOutput } from "../../workspace/io.js";
import { INFER_REFERENCES_HELP } from "./shared.js";

/**
 * The registered importers this command can run: text formats with a
 * `parse`. A directory format (dbt, typescript, java, kotlin) has its own
 * subcommand; listing it here sent users to an EISDIR (barwise-1075). Both
 * the declared `inputKind` and `parse` are read, so a directory format
 * that gains a sync helper is still not offered.
 */
function textImporterNames(): string[] {
  return listImporters()
    .map((f) => f.name)
    .filter((name) => {
      const importer = getImporter(name);
      return importer?.inputKind !== "directory" && typeof importer?.parse === "function";
    });
}

/**
 * Whether an import subcommand takes a directory, read from its first
 * argument's description as its own help shows it: dbt's and the code
 * languages' `<dir>` and sql's `<source>` ("file or directory") say
 * so, and norma's `<file>` does not.
 */
function readsDirectory(command: Command | undefined): boolean {
  const description = command?.registeredArguments[0]?.description ?? "";
  return /\bdirectory\b/i.test(description);
}

/** Whether the source is a directory; a path that cannot be read is not. */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false; // readFile reports it, as before
  }
}

export function addModelSubcommand(importCmd: Command): void {
  // Format-based import (DDL, OpenAPI -- text-based formats)
  importCmd
    .command("model")
    .description("Import ORM model from a text-based format")
    .argument("<source>", "Path to source file")
    .requiredOption(
      "--format <format>",
      // Derived from the registry: the CLI advertised 3 of 8+
      // registered importers and the error text lied (barwise-867).
      `Format: one of ${textImporterNames().join(", ")}`,
    )
    .option("--output <file>", "Write .orm.yaml to file instead of stdout")
    .option("--name <name>", "Model name (defaults to filename)")
    .option(
      "--infer-references",
      INFER_REFERENCES_HELP,
    )
    .action(
      async (
        source: string,
        opts: {
          format: string;
          output?: string;
          name?: string;
          inferReferences?: boolean;
        },
      ) => {
        try {
          // Only the DDL importer reads it; on any other format it would
          // look as if it had done something (reference-inference.spec.md).
          if (opts.inferReferences && opts.format !== "ddl") {
            process.stderr.write(
              `Error: --infer-references applies to --format ddl and to \`barwise import sql\`, `
                + `not to --format ${opts.format}.\n`,
            );
            process.exitCode = 1;
            return;
          }

          const format = getImporter(opts.format);
          if (!format) {
            process.stderr.write(
              `Error: Unknown format "${opts.format}". Available: ${
                textImporterNames().join(", ")
              }\n`,
            );
            process.exitCode = 1;
            return;
          }

          // Before the source is read, so a directory gets this answer and
          // not EISDIR. The advice names the subcommand of the format's name
          // only when that subcommand says it takes a directory (dbt, sql,
          // the code languages); norma's takes a file, and naming it for a
          // directory sent the user to the same EISDIR.
          if (!format.parse || format.inputKind === "directory" || isDirectory(source)) {
            const directoryFormat = !format.parse || format.inputKind === "directory";
            const problem = directoryFormat
              ? `format "${opts.format}" reads a directory`
              : `${source} is a directory`;
            const remedy = readsDirectory(importCmd.commands.find((c) => c.name() === opts.format))
              ? `Use 'barwise import ${opts.format} <dir>'.`
              : directoryFormat
              ? "Use a directory-based import command instead."
              : "Give it a file.";
            process.stderr.write(`Error: 'import model' reads a file, but ${problem}. ${remedy}\n`);
            process.exitCode = 1;
            return;
          }

          const input = readFile(source);
          if (!input.trim()) {
            process.stderr.write("Error: Source file is empty.\n");
            process.exitCode = 1;
            return;
          }

          const modelName = opts.name ?? basename(source, extname(source));

          process.stderr.write(
            `Importing ORM model from ${opts.format}...\n`,
          );

          const result = format.parse(input, {
            modelName,
            ...(opts.inferReferences ? { inferReferences: true } : {}),
          });

          // Serialize to YAML
          const serializer = new OrmYamlSerializer();
          const yaml = serializer.serialize(result.model);

          writeOutput(yaml, opts.output);

          // Summary to stderr
          const ots = result.model.objectTypes.length;
          const fts = result.model.factTypes.length;
          process.stderr.write(
            `Imported ${ots} object types, ${fts} fact types.\n`,
          );
          process.stderr.write(`Confidence: ${result.confidence}\n`);

          if (result.warnings.length > 0) {
            process.stderr.write(`${result.warnings.length} warning(s):\n`);
            for (const warning of result.warnings) {
              process.stderr.write(`  - ${warning}\n`);
            }
          }
        } catch (err) {
          process.stderr.write(`Error: ${(err as Error).message}\n`);
          process.exitCode = 1;
        }
      },
    );
}
