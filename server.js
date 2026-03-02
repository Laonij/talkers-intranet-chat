require('dotenv').config();

const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');

const { migrate, logEvent, get, all, run } = require('./db');
const { signSession, requireAuth, requireRole } = require('./auth');

const PORT = process.env.PORT || 8080;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';

// Gemini
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-1.5-flash';

// Mantive para o scaffold do modo "empresa" (RAG)
const OPENAI_VECTOR_STORE_ID = process.env.OPENAI_VECTOR_STORE_ID || '';

migrate();

const app = express();

// ✅ Render/HTTPS (proxy) – importante para cookies e https
app.set('trust proxy', 1);

app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());
app.use(express.static('public'));

function safeUserRow(row) {
  return row
    ? { id: row.id, email: row.email, name: row.name, role: row.role, created_at: row.created_at }
    : null;
}

/**
 * Chama o Gemini via REST:
 * POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
 * Header: x-goog-api-key
 */
async function callGemini({ messages, mode, ragContext }) {
  if (!GEMINI_API_KEY) {
    return {
      text: `[MODO ${mode.toUpperCase()} - MOCK]\n\nConfigure GEMINI_API_KEY no .env para respostas reais.\n\nSua pergunta: ${
        messages?.[messages.length - 1]?.content ?? ''
      }`,
      sources: ragContext?.sources ?? []
    };
  }

  const system =
    mode === 'empresa'
      ? `Você é um assistente interno da empresa. Responda com base nas "Fontes internas" quando forem fornecidas. Se as fontes não contiverem a resposta, diga que não encontrou e sugira onde procurar.`
      : `Você é um assistente útil.`;

  let systemText = system;
  if (mode === 'empresa' && ragContext?.text) {
    systemText += `\n\nFontes internas (use para responder):\n${ragContext.text}`;
  }

  // MVP: usa só a última mensagem do usuário
  const userText = messages?.[messages.length - 1]?.content ?? '';

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    GEMINI_MODEL
  )}:generateContent`;

  const body = {
    systemInstruction: {
      role: 'user',
      parts: [{ text: systemText }]
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: userText }]
      }
    ],
    generationConfig: {
      temperature: 0.4
    }
  };

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': GEMINI_API_KEY
    },
    body: JSON.stringify(body)
  });

  if (!resp.ok) {
    const t = await resp.text();
    return { text: `Erro ao chamar Gemini: ${resp.status} ${t}`, sources: ragContext?.sources ?? [] };
  }

  const data = await resp.json();

  const text =
    data?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text)
      ?.filter(Boolean)
      ?.join('') || '(sem texto retornado)';

  return { text, sources: ragContext?.sources ?? [] };
}

// ---------- Auth ----------
app.post('/api/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'missing_fields' });

  const row = await get('SELECT * FROM users WHERE email = ?', [email.toLowerCase().trim()]);
  if (!row) return res.status(401).json({ error: 'invalid_credentials' });

  const ok = await bcrypt.compare(password, row.password_hash);
  if (!ok) return res.status(401).json({ error: 'invalid_credentials' });

  const token = signSession(row, JWT_SECRET);

  res.cookie('session', token, {
    httpOnly: true,
    sameSite: 'lax',
    // ✅ no Render/produção (HTTPS) isso precisa ser true
    secure: process.env.NODE_ENV === 'production',
    maxAge: 7 * 24 * 60 * 60 * 1000
  });

  logEvent(row.id, 'login_success', { email: row.email });
  return res.json({ user: safeUserRow(row) });
});

app.post('/api/logout', requireAuth(JWT_SECRET), (req, res) => {
  res.clearCookie('session');
  logEvent(req.user.sub, 'logout', {});
  res.json({ ok: true });
});

app.get('/api/me', requireAuth(JWT_SECRET), async (req, res) => {
  const row = await get('SELECT * FROM users WHERE id = ?', [req.user.sub]);
  res.json({ user: safeUserRow(row) });
});

// ---------- Admin ----------
app.post('/api/admin/users', requireAuth(JWT_SECRET), requireRole('admin'), async (req, res) => {
  const { email, name, password, role } = req.body || {};
  if (!email || !name || !password) return res.status(400).json({ error: 'missing_fields' });

  const normalizedEmail = email.toLowerCase().trim();
  const normalizedRole = role === 'admin' ? 'admin' : 'user';

  const existing = await get('SELECT id FROM users WHERE email = ?', [normalizedEmail]);
  if (existing) return res.status(409).json({ error: 'email_in_use' });

  const password_hash = await bcrypt.hash(password, 10);
  const info = await run(
    'INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)',
    [normalizedEmail, name.trim(), password_hash, normalizedRole]
  );

  logEvent(req.user.sub, 'admin_create_user', {
    created_user_id: info.lastID,
    email: normalizedEmail,
    role: normalizedRole
  });

  res.json({ ok: true, user_id: info.lastID });
});

app.get('/api/admin/users', requireAuth(JWT_SECRET), requireRole('admin'), async (req, res) => {
  const rows = await all('SELECT id,email,name,role,created_at FROM users ORDER BY created_at DESC');
  res.json({ users: rows });
});

// ---------- Chat ----------
app.post('/api/chat', requireAuth(JWT_SECRET), async (req, res) => {
  const { message, mode } = req.body || {};
  const userMessage = (message || '').toString().trim();
  const chatMode = mode === 'empresa' ? 'empresa' : 'geral';

  if (!userMessage) return res.status(400).json({ error: 'empty_message' });

  // TODO: RAG real (plugar busca em documentos aqui)
  let ragContext = null;
  if (chatMode === 'empresa') {
    ragContext = {
      text: OPENAI_VECTOR_STORE_ID
        ? `Base interna configurada (placeholder): ${OPENAI_VECTOR_STORE_ID}`
        : `Nenhuma base interna configurada ainda. (placeholder RAG)`,
      sources: OPENAI_VECTOR_STORE_ID ? [{ title: 'BaseInterna', ref: OPENAI_VECTOR_STORE_ID }] : []
    };
  }

  const messages = [{ role: 'user', content: userMessage }];

  const answer = await callGemini({ messages, mode: chatMode, ragContext });

  logEvent(req.user.sub, 'chat_message', {
    mode: chatMode,
    has_sources: (answer.sources?.length || 0) > 0
  });

  res.json({
    reply: answer.text,
    sources: answer.sources || []
  });
});

app.listen(PORT, () => {
  console.log(`✅ Intranet Chat rodando na porta ${PORT}`);
  console.log(`✅ NODE_ENV: ${process.env.NODE_ENV || '(não definido)'}`);
  console.log(`✅ Gemini model: ${GEMINI_MODEL}`);
});