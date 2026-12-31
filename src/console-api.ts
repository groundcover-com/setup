/**
 * The parts of the console's API that this CLI uses, in the form that openapi-fetch expects. The console has
 * more routes and fields.
 */
export type paths = {
  '/auth/cli/session': { post: Route<undefined, undefined> };
  '/auth/logout': { post: Route<undefined, undefined> };
  '/me': { get: Route<undefined, User> };
  '/api/v1/workspaces': { post: Route<{ name: string }, Workspace> };
  '/api/v1/backends': {
    get: Route<undefined, { backends?: Backend[] }, { query: { workspaceId: string } }>;
  };
  '/api/v1/backends/init': {
    post: Route<{ name: string; region: string; workspaceId: string; cloud: CloudProvider }, { id: string }>;
  };
  '/api/v1/backends/{id}/cloudformation': {
    post: Route<undefined, { stackName: string; templateUrl: string }, OneBackend>;
  };
  '/api/v1/backends/{id}/role-arn': { put: Route<{ roleArn: string }, unknown, OneBackend> };
  '/api/v1/backends/{id}/validate': { post: Route<undefined, unknown, OneBackend> };
  '/api/v1/backends/{id}/cloud-status': { get: Route<undefined, CloudStatus, OneBackend> };
  '/api/v1/backends/{id}/provision': { post: Route<undefined, unknown, OneBackend> };
};

type Route<Body, Answer, Parameters = {}> = {
  parameters: Parameters;
  responses: { 200: Json<Answer>; 400: Json<{ code: string; message: string }> };
} & (Body extends undefined ? { requestBody?: never } : { requestBody: Json<Body> });
type Json<T> = { content: { 'application/json': T } };
type OneBackend = { path: { id: string } };

export type User = { email: string; workspaces?: Workspace[] };

export type Workspace = {
  id: string;
  name: string;
  /** The email of the person who made it, or a company's name. */
  orgName?: string;
  /** What the signed-in person may do in it. */
  role?: 'admin' | 'write' | 'read' | null;
};

export type CloudProvider = 'aws' | 'gcp' | 'azure';

export type Backend = {
  id: string;
  name: string;
  status?: 'pending' | 'provisioning' | 'active' | 'failed' | 'deleting' | 'deleted' | 'updating' | 'degraded';
  cloudProvider?: CloudProvider;
  region?: string | null;
  /** AWS lets groundcover use the role only with this ID. */
  externalId?: string;
  roleArn?: string | null;
  message?: { message?: string | null; error?: string | null } | null;
  frontendUrl?: string | null;
};

/** What the checks of the cloud access found. A new backend has no results yet. */
export type CloudStatus = {
  last_update?: string;
  validations?: {
    is_running: boolean;
    is_ready: boolean;
    items: { name: string; status?: 'pass' | 'warning' | 'failed'; is_ready: boolean; error: string }[];
  };
};
