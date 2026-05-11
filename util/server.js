import * as http from "http";
import * as fs from "fs";
import * as path from "path";

let baseDirectory = ".";
let port = 8080;
let host = "0.0.0.0";
let lasttRequesTime = performance.now() / 1000;
const telemetryDirectory = path.resolve("./util/runtime-data");
const telemetryFile = path.join(telemetryDirectory, "events.json");
for (let i = 0; i < process.argv.length; ++i) {
  if (process.argv[i] == "-d" && i < process.argv.length - 1) {
    baseDirectory = process.argv[i + 1];
  }
  if (process.argv[i] == "-p" && i < process.argv.length - 1) {
    port = process.argv[i + 1];
  }
  if (process.argv[i] == "-h" && i < process.argv.length - 1) {
    host = process.argv[i + 1];
  }
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function ensureTelemetryFile() {
  if (!fs.existsSync(telemetryDirectory)) {
    fs.mkdirSync(telemetryDirectory, { recursive: true });
  }
  if (!fs.existsSync(telemetryFile)) {
    fs.writeFileSync(
      telemetryFile,
      JSON.stringify({ events: [] }, null, 2),
      "utf-8",
    );
  }
}

function readTelemetry() {
  ensureTelemetryFile();
  try {
    const json = fs.readFileSync(telemetryFile, "utf-8");
    const parsed = JSON.parse(json);
    if (!parsed.events || !Array.isArray(parsed.events)) {
      return { events: [] };
    }
    return parsed;
  } catch (err) {
    return { events: [] };
  }
}

function writeTelemetry(telemetry) {
  ensureTelemetryFile();
  fs.writeFileSync(telemetryFile, JSON.stringify(telemetry, null, 2), "utf-8");
}

function collectRequestBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    request.on("error", reject);
  });
}

http
  .createServer(async function (request, response) {
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (request.method === "OPTIONS") {
      response.writeHead(204);
      response.end();
      return;
    }

    const requestUrl = new URL(request.url, `http://${host}:${port}`);

    if (requestUrl.pathname === "/api/events" && request.method === "GET") {
      const telemetry = readTelemetry();
      const sessionId = requestUrl.searchParams.get("sessionId");
      const events = sessionId
        ? telemetry.events.filter((event) => event.sessionId === sessionId)
        : telemetry.events;
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ events }, null, 2));
      return;
    }

    if (requestUrl.pathname === "/api/events" && request.method === "POST") {
      try {
        const requestBody = await collectRequestBody(request);
        const payload = requestBody ? JSON.parse(requestBody) : {};
        const items = Array.isArray(payload) ? payload : [payload];
        const telemetry = readTelemetry();
        for (const item of items) {
          if (!item || typeof item !== "object") continue;
          telemetry.events.push({
            ...item,
            serverTimestamp: Date.now(),
          });
        }
        writeTelemetry(telemetry);
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ ok: true, count: items.length }));
      } catch (error) {
        response.writeHead(400, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify({ ok: false, error: "Invalid JSON payload." }),
        );
      }
      return;
    }

    if (
      requestUrl.pathname === "/api/events/reset" &&
      request.method === "POST"
    ) {
      writeTelemetry({ events: [] });
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ ok: true }));
      return;
    }

    let filePath = baseDirectory + requestUrl.pathname;

    const extname = path.extname(filePath);
    let contentType = "text/html";
    switch (extname) {
      case ".js":
        contentType = "text/javascript";
        break;
      case ".css":
        contentType = "text/css";
        break;
      case ".json":
        contentType = "application/json";
        break;
      case ".png":
        contentType = "image/png";
        break;
      case ".jpg":
        contentType = "image/jpg";
        break;
    }

    const requestTime = performance.now() / 1000;
    if (requestTime - lasttRequesTime > 1) {
      console.log("");
      console.log("-----------------------------------------------");
    }

    let queryString;
    let queryStringStart = filePath.indexOf("?");
    if (queryStringStart && queryStringStart > 0) {
      queryString = filePath.substring(queryStringStart + 1);
      filePath = filePath.substring(0, queryStringStart);
    }

    let testDirectory = filePath;
    if (testDirectory.endsWith("/")) {
      testDirectory = testDirectory.substring(0, testDirectory.length - 1);
    }
    try {
      if (fs.lstatSync(filePath).isDirectory()) {
        let testDirectory = filePath;
        if (!testDirectory.endsWith("/")) testDirectory = testDirectory + "/";
        if (fs.existsSync(testDirectory + "index.html")) {
          filePath = testDirectory + "index.html";
        } else if (fs.existsSync(testDirectory + "index.htm")) {
          filePath = testDirectory + "index.htm";
        }
      }
    } catch (err) {
      // ignore
    }

    try {
      const stats = fs.statSync(filePath);
      if (stats && stats.size) {
        const fileSizeInBytes = stats.size;
        response.setHeader("Content-Length", fileSizeInBytes);
      }
    } catch (err) {
      // ignore
    }

    fs.readFile(filePath, async function (error, content) {
      if (error) {
        if (error.code == "ENOENT") {
          console.log(
            "HTTP(404) Request for " + filePath + " -> File not found.",
          );
        } else {
          console.log(
            "HTTP(500)) Request for " + filePath + " -> Server error.",
          );
          response.writeHead(500);
          response.end(
            "Sorry, check with the site admin for error: " +
              error.code +
              " ..\n",
          );
          response.end();
        }
      } else {
        console.log("HTTP(200) Request for " + filePath);
        response.writeHead(200, { "Content-Type": contentType });
        response.end(content, "utf-8");
      }
    });

    lasttRequesTime = requestTime;
  })
  .listen(port, host);
console.log("Server running at " + host + ":" + port);
