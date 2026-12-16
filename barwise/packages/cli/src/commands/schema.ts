/**
 * barwise schema <file>
 *
 * Loads an .orm.yaml file, generates the relational mapping,
 * and prints DDL or JSON to stdout.
 */

import { getExporter } from "@barwise/core";
import { RelationalMapper } from "@barwise/core/mapping";
import { PLAIN_DDL_OPTIONS, registerStandardFormats } from "@barwise/formats";
import type { Command } from "commander";
import { reportConstraintSpecs } from "../workspace/constraintReport.js";
import { loadModel } from "../workspace/io.js";
import { writeOutput } from "../workspace/io.js";

registerStandardFormats();

export function registerSchemaCommand(program: Command): void {
  program
    .command("schema")
    .description("Generate relational schema (DDL) from an ORM model")
    .argument("<file>", "Path to .orm.yaml file")
    .option("--format <format>", "Output format (ddl or json)", "ddl")
    .option("--output <file>", "Write output to file instead of stdout")
    .action(async (file: string, opts: { format: string; output?: string; }) => {
      // The notice names a replacement only where one exists: export has no
      // format for the JSON mapping, so --format json gets none (barwise-zir).
      if (opts.format !== "json") {
        process.stderr.write(
          "Note: 'barwise schema' is deprecated. Use 'barwise export --format ddl "
            + "--no-annotate --no-examples' for the same output.\n\n",
        );
      }

      try {
        const model = loadModel(file);

        let output: string;
        let report: (() => void) | undefined;
        if (opts.format === "json") {
          const schema = new RelationalMapper().map(model);
          output = JSON.stringify(
            {
              tables: schema.tables.map((t) => ({
                name: t.name,
                columns: t.columns.map((c) => ({
                  name: c.name,
                  dataType: c.dataType,
                  nullable: c.nullable,
                })),
                primaryKey: t.primaryKey,
                foreignKeys: t.foreignKeys,
              })),
            },
            null,
            2,
          );
        } else {
          // The DDL `export --format ddl --no-annotate --no-examples`
          // writes, so the two commands give one answer for one model, and
          // what the format could not express is reported, not dropped
          // (schema-ddl-routing.spec.md).
          const result = getExporter("ddl")!.export(model, PLAIN_DDL_OPTIONS);
          output = result.text;
          report = () => reportConstraintSpecs(result, "ddl");
        }

        writeOutput(output, opts.output);
        report?.();
      } catch (err) {
        process.stderr.write(`Error: ${(err as Error).message}\n`);
        process.exitCode = 1;
      }
    });
}
