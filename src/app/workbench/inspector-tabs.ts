export const inspectorTabs = [
  "Changes",
  "Schema Studio",
  "Diagnostics",
  "Generated migration",
] as const;

export type InspectorTab = (typeof inspectorTabs)[number];
