CREATE TABLE IF NOT EXISTS workspaces (
 id TEXT PRIMARY KEY, subject TEXT UNIQUE NOT NULL, telegram_id TEXT UNIQUE,
 role TEXT NOT NULL CHECK(role IN ('owner','member')),
 status TEXT NOT NULL CHECK(status IN ('active','disabled','deleted')) DEFAULT 'active',
 default_destination TEXT, timezone TEXT NOT NULL DEFAULT 'UTC',
 date_format TEXT NOT NULL DEFAULT 'iso', time_format TEXT NOT NULL DEFAULT '24h',
 result_ttl INTEGER NOT NULL DEFAULT 86400, failure_ttl INTEGER NOT NULL DEFAULT 10800
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS instance_owner ON workspaces(role) WHERE role='owner';
CREATE TABLE IF NOT EXISTS connections (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 client_id TEXT NOT NULL, name TEXT, profile TEXT NOT NULL DEFAULT 'universal',
 default_destination TEXT, created_at INTEGER NOT NULL, revoked_at INTEGER,
 UNIQUE(workspace_id,id)
) STRICT;
CREATE INDEX IF NOT EXISTS connection_workspace ON connections(workspace_id);
CREATE TABLE IF NOT EXISTS oauth_clients (
 id TEXT PRIMARY KEY, data TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS oauth_records (
 kind TEXT NOT NULL, digest TEXT NOT NULL, data TEXT NOT NULL, expires_at INTEGER NOT NULL,
 PRIMARY KEY(kind,digest)
) STRICT;
CREATE INDEX IF NOT EXISTS oauth_expiry ON oauth_records(expires_at);
CREATE TABLE IF NOT EXISTS invites (
 digest TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 kind TEXT NOT NULL CHECK(kind IN ('member','request','temporary')),
 expires_at INTEGER NOT NULL, accepted_at INTEGER, revoked_at INTEGER,
 operation_id TEXT, bot_id TEXT, duration INTEGER, can_control INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS guests (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 subject TEXT NOT NULL, telegram_id TEXT NOT NULL, invite_digest TEXT NOT NULL UNIQUE REFERENCES invites(digest),
 operation_id TEXT, bot_id TEXT, expires_at INTEGER, revoked_at INTEGER, can_control INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS origins (
 scope TEXT NOT NULL, origin TEXT NOT NULL, PRIMARY KEY(scope,origin)
) STRICT;
CREATE TABLE IF NOT EXISTS bots (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 provider_id TEXT UNIQUE NOT NULL, username TEXT NOT NULL, name TEXT NOT NULL,
 provider TEXT NOT NULL CHECK(provider IN ('cloud','local')),
 credential TEXT NOT NULL, webhook_secret TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('registering','active','unavailable')),
 UNIQUE(workspace_id,id), UNIQUE(workspace_id,name)
) STRICT;
CREATE TABLE IF NOT EXISTS observations (
 bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
 chat_id TEXT NOT NULL, topic_id TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL,
 label TEXT, actor_id TEXT NOT NULL, available INTEGER NOT NULL, observed_at INTEGER NOT NULL,
 PRIMARY KEY(bot_id,chat_id,topic_id,actor_id)
) STRICT;
CREATE TABLE IF NOT EXISTS destinations (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, bot_id TEXT NOT NULL,
 name TEXT NOT NULL, chat_id TEXT NOT NULL, topic_id TEXT NOT NULL DEFAULT '',
 kind TEXT NOT NULL CHECK(kind IN ('private','group','supergroup','channel')),
 mode TEXT NOT NULL CHECK(mode IN ('send','interactive')),
 capture TEXT NOT NULL CHECK(capture IN ('request','free')),
 participants TEXT NOT NULL CHECK(participants IN ('authorized','all')),
 responders TEXT NOT NULL DEFAULT '[]', contributor_ids TEXT NOT NULL DEFAULT '[]',
 style_hint TEXT, available INTEGER NOT NULL DEFAULT 1,
 FOREIGN KEY(workspace_id,bot_id) REFERENCES bots(workspace_id,id) ON DELETE CASCADE,
 UNIQUE(workspace_id,id), UNIQUE(workspace_id,name), UNIQUE(bot_id,chat_id,topic_id),
 CHECK(kind!='channel' OR mode='send')
) STRICT;
CREATE TABLE IF NOT EXISTS operations (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, connection_id TEXT NOT NULL,
 destination_id TEXT NOT NULL, route TEXT NOT NULL, type TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('active','approved','rejected','clarified','finished','cancelled','expired','failed')),
 parent_id TEXT, prompt TEXT, choices TEXT, card_id TEXT, ack_id TEXT, language TEXT NOT NULL DEFAULT 'en',
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 completed_at INTEGER, retain_until INTEGER, acknowledged_at INTEGER, revision INTEGER NOT NULL DEFAULT 0,
 decision TEXT, capture_key TEXT,
 FOREIGN KEY(workspace_id,connection_id) REFERENCES connections(workspace_id,id),
 UNIQUE(workspace_id,connection_id,id)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS free_capture ON operations(capture_key) WHERE state='active' AND capture_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS operation_expiry ON operations(state,expires_at,retain_until);
CREATE INDEX IF NOT EXISTS operation_inbox ON operations(connection_id,acknowledged_at,state);
CREATE TABLE IF NOT EXISTS presentation_queue (
 operation_id TEXT PRIMARY KEY REFERENCES operations(id) ON DELETE CASCADE
) STRICT;
CREATE TABLE IF NOT EXISTS stale_acknowledgements (
 operation_id TEXT NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
 message_id TEXT NOT NULL, PRIMARY KEY(operation_id,message_id)
) STRICT;
CREATE TABLE IF NOT EXISTS guest_chats (
 bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
 chat_id TEXT NOT NULL, PRIMARY KEY(bot_id,chat_id)
) STRICT;
CREATE TABLE IF NOT EXISTS guest_cards (
 operation_id TEXT NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
 chat_id TEXT NOT NULL, card_id TEXT, closed INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(operation_id,chat_id)
) STRICT;
CREATE INDEX IF NOT EXISTS guest_card_chat ON guest_cards(chat_id,closed);
CREATE TRIGGER IF NOT EXISTS operation_terminal_presentation
 AFTER UPDATE OF state ON operations WHEN OLD.state='active' AND NEW.state!='active'
 BEGIN INSERT OR IGNORE INTO presentation_queue(operation_id) VALUES(NEW.id); END;
CREATE TABLE IF NOT EXISTS parts (
 id TEXT PRIMARY KEY, operation_id TEXT NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL, provider_key TEXT NOT NULL, data TEXT NOT NULL,
 created_at INTEGER NOT NULL, UNIQUE(operation_id,provider_key), UNIQUE(operation_id,revision)
) STRICT;
CREATE TABLE IF NOT EXISTS telegram_updates (
 bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
 update_id TEXT NOT NULL, expires_at INTEGER NOT NULL, PRIMARY KEY(bot_id,update_id)
) STRICT;
CREATE INDEX IF NOT EXISTS telegram_update_expiry ON telegram_updates(expires_at);
CREATE TABLE IF NOT EXISTS effects (
 connection_id TEXT NOT NULL REFERENCES connections(id), key TEXT NOT NULL, fingerprint TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('pending','done','unknown')), result TEXT, expires_at INTEGER NOT NULL,
 PRIMARY KEY(connection_id,key)
) STRICT;
CREATE INDEX IF NOT EXISTS effect_expiry ON effects(expires_at);
CREATE TABLE IF NOT EXISTS media (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 operation_id TEXT REFERENCES operations(id) ON DELETE CASCADE,
 connection_id TEXT NOT NULL REFERENCES connections(id), destination_id TEXT, path TEXT NOT NULL UNIQUE,
 size INTEGER NOT NULL DEFAULT 0, sha256 TEXT, filename TEXT NOT NULL, mime TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('writing','sending','retained','failed','delete')),
 expires_at INTEGER, direction TEXT NOT NULL CHECK(direction IN ('in','out'))
) STRICT;
CREATE INDEX IF NOT EXISTS media_expiry ON media(state,expires_at);
CREATE TABLE IF NOT EXISTS outbound_specs (
 media_id TEXT PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('document','photo')), caption TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS file_delivery_receipts (
 media_id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
 connection_id TEXT NOT NULL REFERENCES connections(id), destination_id TEXT NOT NULL,
 result TEXT NOT NULL, expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS file_receipt_expiry ON file_delivery_receipts(expires_at);
CREATE TABLE IF NOT EXISTS audio_transcripts (
 media_id TEXT PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
 config_key TEXT NOT NULL, data TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS deliveries (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, connection_id TEXT NOT NULL,
 destination_id TEXT NOT NULL, bot_id TEXT NOT NULL, chat_id TEXT NOT NULL, topic_id TEXT NOT NULL,
 message_id TEXT NOT NULL, expires_at INTEGER NOT NULL,
 FOREIGN KEY(workspace_id,connection_id) REFERENCES connections(workspace_id,id)
) STRICT;
CREATE INDEX IF NOT EXISTS delivery_expiry ON deliveries(expires_at);
