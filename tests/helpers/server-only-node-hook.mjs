import { registerHooks } from "node:module";

// Node's direct service tests need the Next build marker to resolve to a no-op.
// This process-local hook is never loaded by the application or an HTTP route.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,export%20{}", shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
