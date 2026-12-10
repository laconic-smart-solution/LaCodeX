# Backend Gaps Observed During Frontend Build

1. **Admin Workspace Backup Listing (`GET /api/v1/admin/workspaces/{id}/backups`)**:
   - The admin API provides `POST /admin/workspaces/{id}/backups` and `POST /admin/workspaces/{id}/restore?file_name=...`, as well as `GET /workspaces/me/backups` for the caller's own workspace, but there is no admin endpoint to list existing backup file names for another user's workspace.
   - **Workaround**: In `AdminWorkspacesPage`, the restore dialog accepts the exact backup file name as a text input (with a strong typed workspace-slug confirmation dialog before calling restore).

2. **Free-form OpenAPI Responses**:
   - Several endpoints (`/files/tree`, `/files/content`, `/files/search`, `/projects/{id}/git/*`, `/admin/dashboard`, `/admin/usage`, `/usage/me`) are typed as generic objects (`Record<string, unknown>`) in `docs/openapi.json`.
   - **Workaround**: Exact TypeScript interfaces were defined in `frontend/src/api/types.ts` by cross-checking `docs/frontend-build-plan.md`, `docs/frontend-integration-guide.md`, and the FastAPI handlers in `backend/app/api/v1/`.

3. **Allowed Model List Discovery**:
   - There is no REST endpoint returning `CLAUDE_ALLOWED_MODELS` prior to starting a session (it is emitted in the `system` `init` event once a session starts).
   - **Workaround**: The New Session dialog offers the documented defaults (`claude-sonnet-5-5`, `claude-opus-5-5`, `claude-haiku-5-5`), merges any model observed in `system(init)` events, and surfaces `VALIDATION_FAILED` cleanly if a model is disallowed.
