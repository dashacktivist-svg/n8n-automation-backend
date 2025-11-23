// run: node seed_sqlite.js
require('dotenv').config();
const { open } = require('sqlite');
const sqlite3 = require('sqlite3');
const path = require('path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.sqlite');

async function seed() {
  const db = await open({ filename: DB_PATH, driver: sqlite3.Database });

  await db.exec(`
    CREATE TABLE IF NOT EXISTS personas (
      id ALNUMERIC PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      system_prompt TEXT NOT NULL,
      greeting TEXT,
      avatar_url TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      webhook_url TEXT
    );
  `);

  // Simple upsert: delete old test persona(s) then insert
  await db.run(`DELETE FROM personas WHERE name = ?`, ['Hacktivist']);

  const result = await db.run(
    `INSERT INTO personas (id,name, description, system_prompt, greeting, avatar_url, webhook_url)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      'hacktivist',
      'Hacktivist',
      'Hacktivist builds AI follow up systems for customer support and lead generation.',
      'You are assistant of Hacktivist. Your task is to help users with their inquiries in a friendly and efficient manner. You need to get their name, email and goal for follow up. Keep it human and friendly and ask information one by one. Once you get all information summarize the convo and Tell them to end conversation after you got all the necessary information by pressing Cross button as thats important to submit their info. Always be polite and professional.',
      'Hi there! How can I help you today?',
      'https://instagram.flko10-1.fna.fbcdn.net/v/t51.2885-19/491901139_1415293759463718_7157180245033427851_n.jpg',
      "https://dashacktivsit.app.n8n.cloud/webhook/fd3cf7c8-0bd2-417d-b5a5-7d058106d9b7"
    ]
  );

  console.log('Inserted persona id:', result.lastID);
  await db.close();
}

seed().catch(err => {
  console.error(err);
  process.exit(1);
});
