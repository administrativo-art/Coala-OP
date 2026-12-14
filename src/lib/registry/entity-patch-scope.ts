/** A legacy entity without an explicit workspace cannot be adopted by editing it. */
export function entityPatchScopeAllowed(currentWorkspace: unknown, actorWorkspace: string, submittedWorkspace: unknown) {
  return typeof currentWorkspace === "string" && currentWorkspace === actorWorkspace
    && (submittedWorkspace === undefined || submittedWorkspace === currentWorkspace);
}
