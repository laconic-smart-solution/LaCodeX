// PM2 process file for the backend and the LiteLLM gateway. run.bat uses it.
// Both read their settings from the repository's .env, not from PM2:
//   - the API reads .env itself (HOST, PORT, DB_*, REDIS_*, LITELLM_*, ...);
//   - scripts/litellm-pm2.cjs passes LiteLLM only the variables it needs, so the
//     Anthropic key exists only in the LiteLLM process.
const path = require('path')

const root = path.resolve(__dirname, '..', '..', '..')
const backend = path.join(root, 'backend')

module.exports = {
  apps: [
    {
      name: 'laconic-ai-litellm',
      // Node launcher: reads .env at start (keys stay out of PM2's saved list) and runs litellm.exe.
      script: path.join(root, 'scripts', 'litellm-pm2.cjs'),
      cwd: path.join(root, 'litellm'),
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      // LiteLLM can exit during startup when Prisma is slow; wait between retries.
      restart_delay: 10000,
      exp_backoff_restart_delay: 2000,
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
