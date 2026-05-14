const path = require('path');
const { app } = require('electron');
const log = require('electron-log');

let Database;
try {
  Database = require('better-sqlite3');
} catch (e) {
  log.warn('[chat-store] better-sqlite3 unavailable — falling back to in-memory store');
}

let db = null;
const memory = { conversations: new Map(), messages: new Map() };

function getDb() {
  if (db || !Database) return db;
  const file = path.join(app.getPath('userData'), 'newslens-chat.db');
  db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      meta TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);
  `);
  return db;
}

function newId() {
  return `c-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function createConversation(title = 'New chat') {
  const id = newId();
  const now = Date.now();
  if (getDb()) {
    db.prepare('INSERT INTO conversations(id, title, created_at, updated_at) VALUES (?,?,?,?)').run(id, title, now, now);
  } else {
    memory.conversations.set(id, { id, title, createdAt: now, updatedAt: now });
    memory.messages.set(id, []);
  }
  return { id, title, createdAt: now, updatedAt: now };
}

function listConversations() {
  if (getDb()) {
    return db.prepare('SELECT id, title, created_at AS createdAt, updated_at AS updatedAt FROM conversations ORDER BY updated_at DESC').all();
  }
  return [...memory.conversations.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

function deleteConversation(id) {
  if (getDb()) {
    db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  } else {
    memory.conversations.delete(id);
    memory.messages.delete(id);
  }
}

function renameConversation(id, title) {
  const now = Date.now();
  if (getDb()) {
    db.prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?').run(title, now, id);
  } else {
    const c = memory.conversations.get(id);
    if (c) { c.title = title; c.updatedAt = now; }
  }
}

function appendMessage(conversationId, { role, content, meta }) {
  const now = Date.now();
  if (getDb()) {
    db.prepare('INSERT INTO messages(conversation_id, role, content, meta, created_at) VALUES (?,?,?,?,?)')
      .run(conversationId, role, content, meta ? JSON.stringify(meta) : null, now);
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, conversationId);
  } else {
    const list = memory.messages.get(conversationId) || [];
    list.push({ role, content, meta, createdAt: now });
    memory.messages.set(conversationId, list);
    const c = memory.conversations.get(conversationId);
    if (c) c.updatedAt = now;
  }
}

function listMessages(conversationId) {
  if (getDb()) {
    return db.prepare('SELECT role, content, meta, created_at AS createdAt FROM messages WHERE conversation_id = ? ORDER BY id ASC').all(conversationId)
      .map((m) => ({ ...m, meta: m.meta ? JSON.parse(m.meta) : null }));
  }
  return memory.messages.get(conversationId) || [];
}

function ensureVoiceConversation() {
  const all = listConversations();
  const hit = all.find((c) => c.title === 'Voice chat');
  if (hit) return hit;
  return createConversation('Voice chat');
}

module.exports = {
  createConversation,
  listConversations,
  deleteConversation,
  renameConversation,
  appendMessage,
  listMessages,
  ensureVoiceConversation,
};
