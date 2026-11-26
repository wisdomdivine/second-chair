import { serve } from '@hono/node-server';
import { getIntegrationStatus, loadConfig } from './config.js';
import { createDataStore } from './integrations/store.js';
import { createApp } from './routes/api.js';
import { SessionManager } from './runtime/sessionManager.js';

const config = loadConfig();
const store = createDataStore({
  supabaseUrl: config.supabaseUrl,
  supabaseServiceRoleKey: config.supabaseServiceRoleKey,
  sessionSecret: config.sessionSecret,
});

const manager = new SessionManager(config, store);
const app = createApp(config, manager);

const status = getIntegrationStatus(config, store.backend);

serve(
  {
    fetch: app.fetch,
    port: config.port,
  },
  (info) => {
    console.log(`Second Chair server listening on http://localhost:${info.port}`);
    console.log(
      `Integrations: storage=${status.storageBackend}, claude=${status.anthropic}, stt=${status.stt}, notion=${status.notion}, google=${status.googleOAuth}`,
    );
  },
);
