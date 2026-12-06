type ChangesetSummary = { summary: string };
type UpdatedDependency = { name: string; newVersion: string };

/** Writes a changeset as a list entry: the first line after "- ", later lines indented by two spaces. */
const getReleaseLine = (changeset: ChangesetSummary): string => {
  const [firstLine, ...laterLines] = changeset.summary.split("\n").map((line) => line.trimEnd());
  const entry = `- ${firstLine}`;
  if (laterLines.length === 0) return entry;
  return `${entry}\n${laterLines.map((line) => `  ${line}`).join("\n")}`;
};

/** Writes one "Updated dependencies" entry listing each updated dependency, or nothing when none changed. */
const getDependencyReleaseLine = (
  _changesets: ChangesetSummary[],
  dependenciesUpdated: UpdatedDependency[],
): string => {
  if (dependenciesUpdated.length === 0) return "";
  const updated = dependenciesUpdated.map(
    (dependency) => `  - ${dependency.name}@${dependency.newVersion}`,
  );
  return ["- Updated dependencies", ...updated].join("\n");
};

export default { getReleaseLine, getDependencyReleaseLine };
