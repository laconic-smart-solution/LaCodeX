import { expect, type Page, test } from '@playwright/test';

// Set the test users' password first: python -m app.cli set-password --username <name>
const PASSWORD = process.env.E2E_PASSWORD ?? '';

async function loginAs(page: Page, username: string) {
  await page.goto('/login');
  await page.getByLabel(/username/i).fill(username);
  await page.getByLabel(/^password$/i).fill(PASSWORD);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

test.describe('Laconic AI Workspace E2E', () => {
  test('developer flow: login as alice, admin hidden, project CRUD, file edit/rename, ETag conflict, session & terminal', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    // 1. Login as alice (DEVELOPER) and verify admin pages are hidden
    await loginAs(page, 'alice');
    await expect(page.getByRole('heading', { name: 'How can I help you today?', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Audit Log' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Users & Depts' })).toHaveCount(0);

    // 2. Create a project
    const projectName = `e2e-proj-${Date.now()}`;
    await page.getByRole('link', { name: 'Projects' }).first().click();
    await page.getByRole('button', { name: /new project/i }).first().click();
    await page.getByLabel(/^name$/i).fill(projectName);
    await page.getByLabel(/description/i).fill('Playwright E2E test project');
    await page.getByRole('button', { name: /create project/i }).click();

    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+/);
    await expect(page.getByRole('heading', { name: projectName })).toBeVisible();
    const projectUrl = page.url();

    // 3. Create a file, edit, and save
    await page.getByRole('button', { name: 'New file' }).click();
    await page.getByLabel('Path or name').fill('hello.py');
    await page.getByRole('button', { name: /^create$/i }).click();

    // Wait for editor tab to open
    await expect(page.getByRole('tab', { name: /hello\.py/i })).toBeVisible();
    // Wait for Monaco editor surface to mount
    const editorSurface = page.locator('.monaco-editor').first();
    await expect(editorSurface).toBeVisible({ timeout: 20_000 });
    await editorSurface.click();
    await page.keyboard.type('print("v1")');
    await page.getByRole('button', { name: /^save$/i }).click();
    await expect(page.getByText('Saved').first()).toBeVisible({ timeout: 10_000 });

    // 4. ETag conflict: open same file in a second tab, save there, then save stale buffer in tab 1
    const page2 = await context.newPage();
    await loginAs(page2, 'alice');
    await page2.goto(projectUrl);
    await expect(page2.getByRole('button', { name: 'hello.py', exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await page2.getByRole('button', { name: 'hello.py', exact: true }).click();
    const editor2 = page2.locator('.monaco-editor').first();
    await expect(editor2).toBeVisible({ timeout: 20_000 });
    await editor2.click();
    await page2.keyboard.type('# tab2 edit\n');
    await page2.getByRole('button', { name: /^save$/i }).click();
    await expect(page2.getByText('Saved').first()).toBeVisible({ timeout: 10_000 });
    await page2.close();

    // Back in tab 1 (which still holds the old ETag): edit and save -> ETag conflict dialog
    await editorSurface.click();
    await page.keyboard.type('\n# tab1 stale edit');
    await page.getByRole('button', { name: /^save$/i }).click();
    await expect(page.getByText('Save conflict detected')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /reload server version/i }).click();
    await expect(page.getByText('Save conflict detected')).toHaveCount(0);

    // 5. Rename the file (the tree lives in the Files panel tab)
    await page.getByRole('tab', { name: /^Files/ }).click();
    await page.getByRole('button', { name: 'Actions for hello.py' }).click({ force: true });
    await page.getByRole('menuitem', { name: /rename/i }).click();
    const renameInput = page.getByLabel('New path');
    await renameInput.fill('greeting.py');
    await page.getByRole('button', { name: /^rename$/i }).click();
    await expect(page.getByRole('button', { name: 'greeting.py', exact: true })).toBeVisible({
      timeout: 10_000,
    });

    // 6. Create a session and verify live WebSocket connects
    await page.getByRole('button', { name: /new session/i }).first().click();
    await page.getByLabel(/title/i).fill('E2E Test Session');
    await page.getByRole('button', { name: /create session/i }).click();
    await expect(page.getByText(/Live connected/i)).toBeVisible({ timeout: 15_000 });

    // 7. Terminal: run `python --version` and then a blocked/disallowed command
    await page.getByRole('tab', { name: /^Terminal/ }).click();
    const termInput = page.getByLabel(/terminal command/i);
    await expect(termInput).toBeVisible({ timeout: 10_000 });
    await termInput.fill('python --version');
    await page.getByRole('button', { name: /^run$/i }).click();
    await expect(page.getByTestId('terminal-output-log')).toContainText(/Python 3\./i, {
      timeout: 15_000,
    });

    await termInput.fill('shutdown /s');
    await page.getByRole('button', { name: /^run$/i }).click();
    await expect(page.getByRole('alert').filter({ hasText: /COMMAND_/i })).toBeVisible({
      timeout: 10_000,
    });

    // 8. Send a chat message (without model key, backend emits an error state cleanly)
    const composer = page.getByLabel('Prompt message');
    await composer.fill('Say hello');
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(page.getByText('Say hello')).toBeVisible({ timeout: 10_000 });

    // 9. Verify ?mock=1 replays recorded fixture cleanly
    await page.goto(`${projectUrl.split('?')[0]}?mock=1`);
    await expect(page.getByText(/Mock Replay Mode/i)).toBeVisible();
    await expect(page.getByText(/FastAPI/i)).toBeVisible({ timeout: 15_000 });

    await context.close();
  });

  test('auditor flow: login as audrey, admin & audit pages visible, user editing hidden', async ({
    page,
  }) => {
    await loginAs(page, 'audrey');

    // Auditor lands on /admin and sees all admin/audit menu links
    await expect(page.getByRole('heading', { name: 'Platform Overview' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole('link', { name: 'Audit Log' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Users & Depts' })).toBeVisible();

    // Navigate to Audit Log
    await page.getByRole('link', { name: 'Audit Log' }).click();
    await expect(page.getByRole('heading', { name: 'Audit Log' })).toBeVisible();

    // Navigate to Users & Depts -> verify Create user / Edit buttons are NOT shown
    await page.getByRole('link', { name: 'Users & Depts' }).click();
    await expect(page.getByRole('heading', { name: 'Users & Departments' })).toBeVisible();
    await expect(page.getByText(/Read-only directory/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /create user/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^edit/i })).toHaveCount(0);
  });
});
