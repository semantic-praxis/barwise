/**
 * Artifact resolution (pure): given a generated file path and the lineage
 * manifest from the directory that owns it, find the source ORM model and
 * the elements that produced the artifact.
 *
 * The parent-directory walk that locates the manifest, and finding the
 * source model file on disk, live in the tool layer (cli/mcp).
 */

import * as path from "node:path";
import type { LineageManifest, ManifestExport, SourceReference } from "./types.js";

/**
 * Result of resolving an artifact through the lineage manifest.
 */
export interface ArtifactResolution {
  /** Directory containing the .barwise/lineage.yaml manifest. */
  readonly manifestDir: string;
  /**
   * Path to the source ORM model: the export's own, or for an export that
   * names none, the manifest's, which names the last model to export.
   */
  readonly sourceModel: string;
  /** The matching export entry from the manifest. */
  readonly exportEntry: ManifestExport;
  /** Source references from the manifest (ORM elements that produced this artifact). */
  readonly sources: readonly SourceReference[];
}

/**
 * Match a generated artifact path against a manifest's exports.
 *
 * A relative path, the artifact's or an export entry's, is relative to
 * `manifestDir`, the one directory both are about. Both are normalized
 * and compared. Nothing here reads the process's working directory: it
 * used to (`path.resolve` with one argument), so one manifest and one
 * pair of arguments matched from one directory and not from another
 * (barwise-dko; determinism-in-core decision 1). A caller holding a path
 * relative to its own working directory makes it absolute first.
 *
 * @param manifest - The lineage manifest read from `manifestDir`
 * @param artifactPath - Path to a generated file, absolute or relative to `manifestDir`
 * @param manifestDir - The directory the manifest was read from, absolute; a
 *   relative one leaves relative paths relative, and they match nothing absolute
 * @returns Resolution if an export matches the artifact path, else undefined
 */
export function resolveArtifactInManifest(
  manifest: LineageManifest,
  artifactPath: string,
  manifestDir: string,
): ArtifactResolution | undefined {
  const target = inManifestDir(artifactPath, manifestDir);

  const match = manifest.exports.find(
    (exp) => inManifestDir(exp.artifact, manifestDir) === target,
  );
  if (!match) {
    return undefined;
  }

  return {
    manifestDir,
    sourceModel: match.sourceModel ?? manifest.sourceModel,
    exportEntry: match,
    sources: match.sources,
  };
}

/** A path as the manifest's directory reads it, normalized; never the working directory's. */
function inManifestDir(p: string, manifestDir: string): string {
  return path.normalize(path.isAbsolute(p) ? p : path.join(manifestDir, p));
}
