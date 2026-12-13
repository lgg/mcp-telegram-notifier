# Telegram setup

See the [README — Telegram setup](../README.md#telegram-bot-and-chat-id) for the maintained guide.

## Interactive presentation and attachments

Telegram uses semantic button styles and emoji labels. In a private bot chat, send or forward text, photos, documents, voice or audio without Reply if the collection is unambiguous. If several are active, select the intended request using Add more, a recovery button or an explicit reply. The sender locks the collection, counters update and previous acknowledgement keyboards are retired. `/finish` asks for confirmation; Finish marks the response complete, not file availability or approval. New parts are available immediately through `get_reply_parts` and `get_reply_attachment`. Modern Telegram Clarify opens a distinct follow-up; no downstream action is approved. Limits, date/time settings and private optional recognition: [README](../README.md#tools). Do not send secrets. Unsupported or ambiguous materials are not silently attached. Valid unmatched materials may be temporarily retained for five minutes, at most eight per sender/chat and 32 globally, and explicitly attached using a recovery button. If unavailable or expired, select a request and resend; prior chat history is not fetched.
