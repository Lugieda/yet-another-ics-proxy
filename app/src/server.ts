import { createServer } from "node:http";
import { requestHandler } from "./modules/request-handler";
import { Environment } from "./modules/environment";

const PORT = 3000;
const server = createServer(requestHandler);

server.on("error", (error) => {
  console.error("HTTP server failed:", error);
  process.exitCode = 1;
});

server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
  console.log("Environment Variables:");
  console.dir(Environment);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    console.log(`Received ${signal}; shutting down.`);
    server.close((error) => {
      if (error) {
        console.error("HTTP server shutdown failed:", error);
        process.exitCode = 1;
      }
    });
  });
}
