# Telegram setup

See the [README — Telegram setup](../README.md#telegram-bot-and-chat-id) for the maintained guide.

## Interactive presentation and attachments

Telegram uses semantic button styles and emoji labels. Reply to the original request or its verified acknowledgement with text, photos, documents, voice or audio. The sender locks the collection, counters update and previous acknowledgement keyboards are retired. `/finish` asks for confirmation; Finish marks the response complete, not file availability or approval. New parts are available immediately through `get_reply_parts` and `get_reply_attachment`. Modern Telegram Clarify opens a distinct follow-up; no downstream action is approved. Limits, date/time settings and private optional recognition: [README](../README.md#tools). Do not send secrets or assume forwarded/unbound/unsupported media are associated with a request.
