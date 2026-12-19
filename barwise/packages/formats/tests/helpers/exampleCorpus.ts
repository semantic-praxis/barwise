/**
 * Every model a DDL property is pinned over: the examples and the trial
 * kernels. Shared so each test that walks them walks the same set.
 */
import { type OrmModel, OrmYamlSerializer } from "@barwise/core";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../../../", import.meta.url));

function corpusFiles(): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (entry.endsWith(".orm.yaml")) files.push(path);
    }
  };
  walk(join(repo, "examples"));
  for (const customer of readdirSync(join(repo, "trial/customers"))) {
    files.push(join(repo, "trial/customers", customer, "kernel.orm.yaml"));
  }
  return files;
}

export function exampleCorpus(): { name: string; model: OrmModel; }[] {
  const serializer = new OrmYamlSerializer();
  return corpusFiles().map((path) => ({
    name: path.slice(repo.length),
    model: serializer.deserialize(readFileSync(path, "utf8")),
  }));
}

/**
 * The one corpus model whose path ends with `suffix`, read on its own. A
 * test that wants one example and calls it per case would otherwise read
 * the whole corpus each time: "reads back from every dialect" did, once
 * per dialect, and timed out on CI under coverage.
 */
export function exampleModel(suffix: string): OrmModel {
  const path = corpusFiles().find((p) => p.endsWith(suffix));
  if (!path) throw new Error(`no corpus model ends with ${suffix}`);
  return new OrmYamlSerializer().deserialize(readFileSync(path, "utf8"));
}
