/**
 * browser-errors — the errors that happen in visitors' browsers, into Workers
 * Logs. All of it is in ./handler.ts; this module only exports the handler,
 * because workerd refuses a main module with named exports that are not
 * handlers.
 */
import { handle, type Env } from "./handler";

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handle(request, env);
  },
} satisfies ExportedHandler<Env>;
