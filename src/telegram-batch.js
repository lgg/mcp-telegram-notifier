// Keep acknowledged receipts even when a later item fails. Never replay a
// successful or ambiguous delivery automatically.
export async function sendBatch({ items, itemName, sendOne, continueOnError }) {
  const messages = [];
  let error;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    try {
      messages.push({ ...(await sendOne(item)), item_index: index });
    } catch (failure) {
      messages.push({ ok: false, error: failure.message, item_index: index, file_name: item.filename });
      if (!continueOnError) {
        error = `Failed to confirm ${itemName} #${index + 1}: ${failure.message}. Inspect receipts before retrying; later items were not attempted.`;
        break;
      }
    }
  }
  const failed = messages.filter((item) => item.ok === false).length;
  return { ok: failed === 0, count: messages.length, failed, messages, ...(error ? { error } : {}) };
}
