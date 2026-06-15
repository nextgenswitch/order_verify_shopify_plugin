import http from "node:http";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { Store } from "./store.js";

const config = loadConfig();
const store = new Store(config.dataFile);
await store.init();

const server = http.createServer(createApp(config, store));
server.listen(config.port, () => {
  console.log(`Order Verify Call listening on ${config.appUrl} (port ${config.port})`);
});
