import { main } from "./check.ts";

if (import.meta.main) {
  try {
    await main(Deno.args);
  } catch (error) {
    console.error(
      `oc-perms-check: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    Deno.exitCode = 1;
  }
}
