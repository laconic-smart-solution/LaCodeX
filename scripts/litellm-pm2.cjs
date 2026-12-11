// Runs the LiteLLM gateway in the foreground for PM2 (backend/deploy/windows/ecosystem.config.cjs).
// It reads .env when it starts, so secrets never sit in PM2's saved process list,
// and passes LiteLLM only the variables it needs (same rules as scripts/start-litellm.ps1).
// Values in backend\.env override the root .env, as in the API.
'use strict'
const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')

const root = path.resolve(__dirname, '..')
const litellmDir = path.join(root, 'litellm')
const port = process.env.LITELLM_PORT || '4000'

function readDotEnv(file) {
  const values = {}
  if (!fs.existsSync(file)) return values
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/)
    if (!m) continue
    let v = m[2].trim()
    const quoted = v.match(/^"(.*)"$/) || v.match(/^'(.*)'$/)
    v = quoted ? quoted[1] : v.replace(/\s+#.*$/, '').trim()
    values[m[1]] = v
  }
  return values
}

const values = {
  ...readDotEnv(path.join(root, '.env')),
  ...readDotEnv(path.join(root, 'backend', '.env')),
}
for (const name of ['LITELLM_MASTER_KEY', 'LITELLM_DATABASE_URL', 'SECRETS_ENCRYPTION_KEY']) {
  if (!values[name]) {
    console.error(`${name} is not set in .env or backend\\.env`)
    process.exit(1)
  }
}

const env = { ...process.env }
// Never inherit Anthropic settings from the shell that started PM2.
for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_API_BASE', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN']) {
  delete env[name]
}
for (const name of [
  'LITELLM_MASTER_KEY',
  'LITELLM_DATABASE_URL',
  'ANTHROPIC_API_BASE',
  'PROXY_KEY_LACODEX',
  'SECRETS_ENCRYPTION_KEY',
]) {
  if (values[name]) env[name] = values[name]
}
Object.assign(env, {
  // Otherwise LiteLLM loads the repository's .env by itself, shared Anthropic key included.
  LITELLM_MODE: 'PRODUCTION',
  // Where the backend keeps each user's encrypted Claude key (relative paths start in backend\).
  SECRETS_DIR: path.resolve(root, 'backend', values.SECRETS_DIR || path.join(root, 'var', 'secrets')),
  DATABASE_URL: values.LITELLM_DATABASE_URL,
  LITELLM_LOG: 'INFO',
  PYTHONIOENCODING: 'utf-8',
  PYTHONUTF8: '1',
  // Migrations run in run.bat install; at startup only a bounded diff check runs.
  DISABLE_SCHEMA_UPDATE: 'true',
  LITELLM_PRISMA_COMMAND_TIMEOUT: '20',
})

const exe = path.join(litellmDir, '.venv', 'Scripts', 'litellm.exe')
if (!fs.existsSync(exe)) {
  console.error(`LiteLLM is not installed (${exe}). Run run.bat install first.`)
  process.exit(1)
}
const args = ['--config', path.join(litellmDir, 'config.yaml'), '--host', '127.0.0.1', '--port', port, '--num_workers', '1']
console.log(`Starting LiteLLM on http://127.0.0.1:${port}`)
const child = spawn(exe, args, { cwd: litellmDir, env, stdio: 'inherit', windowsHide: true })
child.on('error', (err) => { console.error(`Could not start LiteLLM: ${err.message}`); process.exit(1) })
// Exit with LiteLLM so PM2 restarts it (LiteLLM sometimes exits during startup when Prisma is slow).
child.on('exit', (code, signal) => process.exit(code === null ? 1 : code || (signal ? 1 : 0)))
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill())
