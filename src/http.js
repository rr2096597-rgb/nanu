import { readFile } from "node:fs/promises";
import { extname, relative, resolve, sep } from "node:path";

const MIME_TYPES = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
});

export function sendJson(response, status, payload) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

export function applySecurityHeaders(response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  );
}

export function isSameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  const requestHost = request.headers.host;
  if (!requestHost) return false;

  try {
    const parsed = new URL(origin);
    return (parsed.protocol === "http:" || parsed.protocol === "https:")
      && parsed.host.toLowerCase() === requestHost.toLowerCase();
  } catch {
    return false;
  }
}

export async function readJsonBody(request, maxBytes) {
  const contentType = request.headers["content-type"] || "";
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    throw Object.assign(new Error("Content-Type must be application/json."), { status: 415 });
  }
  if (request.headers["content-encoding"] && request.headers["content-encoding"] !== "identity") {
    throw Object.assign(new Error("Encoded request bodies are not supported."), { status: 415 });
  }

  const chunks = [];
  let size = 0;
  let oversized = false;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      oversized = true;
      continue;
    }
    if (!oversized) chunks.push(chunk);
  }
  if (oversized) {
    throw Object.assign(new Error("Request body too large."), { status: 413 });
  }

  try {
    const text = Buffer.concat(chunks).toString("utf8");
    if (!text.trim()) throw new SyntaxError("Empty JSON body.");
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error("Invalid JSON body."), { status: 400 });
  }
}

export async function serveStatic(response, publicDirectory, pathname) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    sendJson(response, 400, { error: "Invalid URL path." });
    return;
  }

  if (decodedPath.includes("\\") || decodedPath.includes("\0")) {
    sendJson(response, 400, { error: "Invalid URL path." });
    return;
  }

  const requestedPath = decodedPath === "/" ? "/index.html" : decodedPath;
  const publicRoot = resolve(publicDirectory);
  const filePath = resolve(publicRoot, `.${requestedPath}`);
  const pathFromRoot = relative(publicRoot, filePath);

  if (pathFromRoot.startsWith(`..${sep}`) || pathFromRoot === ".." || pathFromRoot.startsWith(sep)) {
    sendJson(response, 403, { error: "Forbidden." });
    return;
  }
  if (pathFromRoot.split(sep).some((segment) => segment.startsWith("."))) {
    sendJson(response, 404, { error: "Not found." });
    return;
  }

  try {
    const contents = await readFile(filePath);
    const extension = extname(filePath).toLowerCase();
    response.writeHead(200, {
      "Content-Type": MIME_TYPES[extension] || "application/octet-stream",
      "Cache-Control": extension === ".html" ? "no-cache" : "public, max-age=3600"
    });
    response.end(contents);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "EISDIR" || error.code === "ENOTDIR") {
      sendJson(response, 404, { error: "Not found." });
      return;
    }
    throw error;
  }
}
