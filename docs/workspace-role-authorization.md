# Workspace role authorization policy

The module `workspace-authorization.js` defines the minimum role required for each workspace action.

| Action group | Minimum role |
|---|---|
| Read agents, workflows, knowledge, and runs | Viewer |
| Chat, run workflows, create/update/delete agents and workflows, manage knowledge | Member |
| Manage MCP servers, integrations, members, and workspace settings | Admin |
| Manage billing, delete workspace, transfer ownership | Owner |

The policy is deny-by-default: an unknown action is never allowed. A missing identity produces a 401-style error; a valid identity with insufficient role produces a 403-style error.

## Integration rule

Route handlers must call `assertWorkspacePermission(identity, action)` after resolving the identity from the database session and before performing the action. Never accept role names from request JSON or headers. The identity object must be the database-derived request context.

This policy module is not yet connected to the live routes. Until every write and administrative route enforces it, do not enable registration or multi-user access.
