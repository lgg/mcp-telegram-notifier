import { TELEGRAM_TIMEOUT_MS } from "./src/config.js";

const originalFetch = globalThis.fetch;

globalThis.fetch = async (...args) => {
  try {
    return await originalFetch(...args);
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error(`Network request aborted or timed out after ${TELEGRAM_TIMEOUT_MS}ms.`);
    }
    throw error;
  }
};

await import("./app.js");
