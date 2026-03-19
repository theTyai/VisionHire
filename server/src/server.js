// Starts the backend: the web server, and the once-a-second auto-submit check.
import { config } from './config.js';
import { pool } from './db/client.js';
import { createApp } from './app.js';
import { startAutoSubmitter } from './attempts/finalize.js';
import { startSnapshotCleaner } from './proctoring/snapshots.js';

const app = createApp();
const server = app.listen(config.PORT, () => {
  console.log(`Vision Club backend listening on http://localhost:${config.PORT}`);
});
const stopAutoSubmit = startAutoSubmitter();
const stopCleaner = startSnapshotCleaner();

// On Ctrl+C or a restart: stop taking new requests, finish the ones in progress, then close the database.
function shutdown() {
  console.log('Shutting down...');
  stopAutoSubmit();
  stopCleaner();
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
