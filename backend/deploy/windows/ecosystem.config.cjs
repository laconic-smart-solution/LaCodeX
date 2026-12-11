// PM2 process file for the backend and the LiteLLM gateway. run.bat uses it.
// Both read their settings from the repository's .env, not from PM2:
//   - the API reads .env itself (HOST, PORT, DB_*, REDIS_*, LITELLM_*, ...);
//   - start-litellm.ps1 passes LiteLLM only the variables it needs, so the
//     Anthropic key exists only in the LiteLLM process.
const path = require('path')

const root = path.resolve(__dirname, '..', '..', '..')
const backend = path.join(root, 'backend')

module.exports = {
  apps: [
    {
      name: 'laconic-ai-litellm',
      script: 'powershell.exe',
      args: [
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', path.join(root, 'scripts', 'start-litellm.ps1'),
        '-Foreground',
      ],
      cwd: path.join(root, 'litellm'),
      interpreter: 'none',
      instances: 1,
      autorestart: true,
      watch: false,
      // LiteLLM can exit during startup when Prisma is slow; wait between retries.
      restart_delay: 10000,
      exp_backoff_restart_delay: 2000,
      // The script exits 0 when a gateway is already running on the port: don't loop on that.
      stop_exit_codes: [0],
      kill_timeout: 15000,
      max_memory_restart: '1G',
    },
    {
      name: 'laconic-ai-backend',
      script: path.join(backend, '.venv', 'Scripts', 'python.exe'),
      args: 'run.py',
      cwd: backend, // the API finds ../.env from here
      interpreter: 'none',
      instances: 1, // sessions and terminals live in this process: do not cluster
      autorestart: true,
      watch: false,
      restart_delay: 5000,
      // Graceful shutdown waits up to 20 s for sessions and child processes.
      kill_timeout: 30000,
      max_memory_restart: '2G',
      env: {
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
        // Never pass the operator's own Anthropic settings to the API; it uses LiteLLM.
        ANTHROPIC_API_KEY: '',
        ANTHROPIC_BASE_URL: '',
        ANTHROPIC_AUTH_TOKEN: '',
      },
    },
  ],
}
