import { main } from "./mod.ts";

if (import.meta.main) {
  try {
    Deno.exitCode = main(Deno.args);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      `safe-find: ${message}. Use ordinary find with approval if needed.`,
    );
    Deno.exitCode = 64;
  }
}
