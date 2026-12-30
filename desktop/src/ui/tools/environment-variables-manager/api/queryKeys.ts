export const environmentVariablesKeys = {
  list: (connectionId: string) => ["environment-variables-manager", connectionId, "list"] as const,
  solutions: (connectionId: string) => ["environment-variables-manager", connectionId, "solutions"] as const,
};
