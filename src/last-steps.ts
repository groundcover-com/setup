import type { Backend, Workspace } from './console.ts';
import { setupCommand, Stop, SUPPORT, table } from './result.ts';

/** What is left once the backend is ready. The rest of the setup happens in the app and through the MCP. */
export function lastSteps(workspace: Workspace, backend: Backend): string {
  const link = backend.frontendUrl || 'https://app.groundcover.com';
  const app = URL.canParse(link) ? new URL(link) : undefined;
  if (app?.protocol !== 'https:' || app.username || app.password) {
    throw new Stop({
      status: 'failed',
      message: "The backend is ready, but groundcover's console gave a link to the app that isn't safe to open.",
      next: SUPPORT,
    });
  }
  // The app shows its MCP by the same rule.
  const mcp = app.hostname === 'app.groundcover.com' ? 'https://mcp.groundcover.com/api/mcp' : `${app.origin}/api/mcp`;
  // The console's link to the app has these too, so it opens this backend and not the last one that was used.
  app.search = new URLSearchParams({ backendId: backend.name, tenantUUID: workspace.id }).toString();
  const server = table([
    ['     Name', 'groundcover'],
    ['     URL', mcp],
    ['     Type', 'HTTP'],
  ]);
  return `Two steps are left:
  1. Open groundcover: ${app}
  2. Connect your agent. It can add this MCP server to itself, and you sign in to it in the browser:
${server}
     Then start a new session and say: "Continue setting up my groundcover workspace"

This machine stays signed in for up to 24 hours. To end that: ${setupCommand({ command: 'logout' })}`;
}
