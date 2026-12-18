-- Migration 0006: Facebook Messenger bot tables (deduplication + human takeover)
-- ============================================================================

-- 1. messenger_seen_mids: chống trả lời lặp tin nhắn Meta (deduplicate theo message.mid)
CREATE TABLE IF NOT EXISTS messenger_seen_mids (
  mid TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL,
  received_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messenger_seen_mids_received ON messenger_seen_mids(received_at);

-- 2. messenger_human_takeover: tạm dừng bot khi chủ shop trả lời tay (2 tiếng)
CREATE TABLE IF NOT EXISTS messenger_human_takeover (
  sender_id TEXT PRIMARY KEY,
  pause_until INTEGER NOT NULL,
  reason TEXT DEFAULT 'admin_replied',
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messenger_human_takeover_pause ON messenger_human_takeover(pause_until);

-- 3. messenger_conversations: lưu lịch hội thoại ngắn để Gemini có ngữ cảnh
CREATE TABLE IF NOT EXISTS messenger_conversations (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL,
  role TEXT NOT NULL,              -- 'user' | 'assistant'
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messenger_conversations_sender ON messenger_conversations(sender_id, created_at DESC);
