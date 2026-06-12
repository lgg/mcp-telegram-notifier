import { TELEGRAM_TIMEOUT_MS } from "./src/config.js";

const originalFetch = globalThis.fetch;

globalThis.fetch = async (...args) => {
  try {
    return await originalFetch(...args);
  } catch (error) {
    if (error?.name === "AbortError") {
      const wrapped = new Error(`Network request aborted or timed out after ${TELEGRAM_TIMEOUT_MS}ms.`);
      wrapped.name = "AbortError";
      throw wrapped;
    }
    throw error;
  }
};

await import("./app.js");
