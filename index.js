require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { open } = require('sqlite');
const sqlite3 = require('sqlite3');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());

// Gemini
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// SQLite DB path (config via env or default file)
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.sqlite');

let db;

// Initialize DB (open + create table if not exists)
async function initDb() {
  db = await open({
    filename: DB_PATH,
    driver: sqlite3.Database
  });

  await db.exec(`
    CREATE TABLE IF NOT EXISTS personas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      system_prompt TEXT NOT NULL,
      greeting TEXT,
      avatar_url TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // trigger to update updated_at on row change (sqlite uses triggers)
  await db.exec(`
    CREATE TRIGGER IF NOT EXISTS set_updated_at
    AFTER UPDATE ON personas
    FOR EACH ROW
    BEGIN
      UPDATE personas SET updated_at = CURRENT_TIMESTAMP WHERE id = OLD.id;
    END;
  `);
}

// Helper to get persona by id (accepts numeric id or string)
const getPersonaById = async (personaId) => {
  // if personaId looks like an integer string, coerce
  const id = Number.isInteger(Number(personaId)) ? Number(personaId) : personaId;
  const row = await db.get(
    `SELECT id, name, description, system_prompt, greeting, avatar_url, created_at, updated_at, webhook_url
     FROM personas WHERE id = ? LIMIT 1`,
    id
  );
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    systemPrompt: row.system_prompt,
    greeting: row.greeting,
    avatarUrl: row.avatar_url,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    webhookUrl: row.webhook_url
  };
};

// API routes
app.get('/api/persona/:personaId', async (req, res) => {
  try {
    const persona = await getPersonaById(req.params.personaId);
    if (!persona) return res.status(404).json({ error: 'Persona not found' });
    res.json(persona);
  } catch (err) {
    console.error('Get persona error:', err);
    res.status(500).json({ error: 'Failed to fetch persona' });
  }
});

app.post('/api/chat', async (req, res) => {
  try {
    const { personaId, message, conversationHistory, conversationEnded = false } = req.body;
    const persona = await getPersonaById(personaId);
    if (!persona) return res.status(404).json({ error: 'Chatbot not found' });
    if (conversationEnded) {
      console.log('Conversation ended signal received. No response generated.');
      console.log('Webhook URL (if any):', persona.webhookUrl);
      console.log('Final conversation history:', conversationHistory);
      try {
      const response = await fetch(persona.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationHistory })
      });
    } catch (err) {
      console.error('Error sending webhook:', err);
    }
      return res.json({ response: 'Conversation ended. Thank you!' });
    }

    // === Build REST request body for generateContent ===
    // Start with persona system prompt as a user turn (so model sees instructions)
    const contents = [];

    // systemPrompt as the first user turn (you can change role if you prefer)
    if (persona.systemPrompt) {
      contents.push({
        role: 'user',
        parts: [{ text: persona.systemPrompt }]
      });
    }

    // Add conversation history (if any). Keep same role mapping: user/model
    for (const msg of conversationHistory || []) {
      contents.push({
        role: msg.role === 'user' ? 'user' : 'model',
        parts: [{ text: msg.content }]
      });
    }

    // Finally, append the new user message as the last user turn
    contents.push({
      role: 'user',
      parts: [{ text: message }]
    });

    // Model name — pick the one you want (docs use gemini-2.5-flash as example).
    // Change if needed.
    const modelName = 'gemini-2.5-flash-lite';

    // REST endpoint (v1beta path used in docs)
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`;

    // Make sure your GEMINI_API_KEY is present
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.error('Missing GEMINI_API_KEY');
      return res.status(500).json({ error: 'Server misconfiguration: API key missing' });
    }

    // Call the REST API using global fetch (Node 18+). If you're on older Node, install node-fetch.
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({ contents })
    });

    // Pass-through status handling
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      console.error('Gemini REST error', resp.status, resp.statusText, text);
      return res.status(resp.status).json({ error: `Generative API error: ${resp.statusText}`, body: text });
    }

    const json = await resp.json();

    // Response structure: json.candidates[0].content.parts[*].text
    // Safely extract the first text candidate
    let responseText = '';
    try {
      const cand = json.candidates && json.candidates[0];
      if (cand && cand.content && Array.isArray(cand.content.parts)) {
        // join parts if multiple parts exist
        responseText = cand.content.parts.map(p => p.text || '').join('');
      } else {
        responseText = JSON.stringify(json);
      }
    } catch (e) {
      console.warn('Failed to parse Gemini response:', e);
      responseText = JSON.stringify(json);
    }

    // Optional: persist chat messages to sqlite here (omitted)
    res.json({ response: responseText });

  } catch (error) {
    console.error('Chat error (REST):', error);
    res.status(500).json({ error: 'Failed to generate response' });
  }
});

// start server after DB init
const PORT = process.env.PORT || 3001;
initDb()
  .then(() => {
    app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
  })
  .catch(err => {
    console.error('Failed to initialize DB:', err);
    process.exit(1);
  });
