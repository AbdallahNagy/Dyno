export const earlyBoundKeys = {
  tables: (connectionId: string) => ["early-bound-generator", connectionId, "tables"] as const,
};
