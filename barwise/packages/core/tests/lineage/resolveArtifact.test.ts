/**
 * Tests for the pure artifact-to-manifest match. The directory walk that
 * locates the manifest and the model-file lookup live in the tool layer
 * (mcp), and are tested there.
 */
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveArtifactInManifest } from "../../src/lineage/resolveArtifact.js";
import type { LineageManifest } from "../../src/lineage/types.js";

const manifestDir = "/project";
const artifactPath = "/project/output/schema.sql";

function manifestWith(artifact: string): LineageManifest {
  return {
    version: 2,
    sourceModel: "model.orm.yaml",
    sourceModelHash: "abc123",
    exports: [
      {
        artifact,
        format: "ddl",
        exportedAt: "2026-01-01T00:00:00.000Z",
        modelHash: "abc123",
        sources: [
          { elementId: "e1", elementType: "EntityType", elementName: "Customer" },
        ],
      },
    ],
  };
}

describe("resolveArtifactInManifest", () => {
  it("matches an artifact path against a manifest export", () => {
    const result = resolveArtifactInManifest(
      manifestWith(resolve(artifactPath)),
      artifactPath,
      manifestDir,
    );

    expect(result).toBeDefined();
    expect(result!.manifestDir).toBe(manifestDir);
    expect(result!.sourceModel).toBe("model.orm.yaml");
    expect(result!.exportEntry.format).toBe("ddl");
    expect(result!.sources).toHaveLength(1);
    expect(result!.sources[0]!.elementName).toBe("Customer");
  });

  it("normalizes paths before comparing", () => {
    const result = resolveArtifactInManifest(
      manifestWith("/project/output/schema.sql"),
      "/project/output/../output/schema.sql",
      manifestDir,
    );

    expect(result).toBeDefined();
  });

  it("reads a relative export entry against the manifest's directory", () => {
    const result = resolveArtifactInManifest(
      manifestWith("output/schema.sql"),
      artifactPath,
      manifestDir,
    );

    expect(result?.exportEntry.artifact).toBe("output/schema.sql");
  });

  it("returns undefined when no export matches the artifact", () => {
    const result = resolveArtifactInManifest(
      manifestWith("/some/other/path.sql"),
      artifactPath,
      manifestDir,
    );

    expect(result).toBeUndefined();
  });
});

/**
 * barwise-dko: the match used `path.resolve` with one argument, which
 * reads the process's working directory, so one manifest and one pair of
 * arguments matched from one directory and not from another. Vitest's
 * workers cannot `chdir`, so the working directory is moved by stubbing
 * `process.cwd`, which is what `path.resolve` consults.
 */
describe("resolveArtifactInManifest and the working directory", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function fromCwd(cwd: string, manifest: LineageManifest, artifact: string) {
    vi.spyOn(process, "cwd").mockReturnValue(cwd);
    return resolveArtifactInManifest(manifest, artifact, manifestDir)?.exportEntry.artifact;
  }

  it("gives one answer from two working directories, for relative paths on both sides", () => {
    const manifest = manifestWith("output/schema.sql");
    const fromProject = fromCwd("/project", manifest, "output/schema.sql");
    const fromElsewhere = fromCwd("/elsewhere", manifest, "output/schema.sql");

    expect(fromProject).toBe("output/schema.sql");
    expect(fromElsewhere).toBe(fromProject);
  });

  it("gives one answer from two working directories, for an absolute export entry", () => {
    const manifest = manifestWith(artifactPath);
    expect(fromCwd("/project", manifest, "output/schema.sql")).toBe(artifactPath);
    expect(fromCwd("/elsewhere", manifest, "output/schema.sql")).toBe(artifactPath);
  });
});
