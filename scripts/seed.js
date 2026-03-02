require('dotenv').config();
const bcrypt = require('bcryptjs');
const { migrate, logEvent, get, run } = require('../db');

async function main() {
  migrate();

  const email = "admin@local";
  const name = "Admin";
  const role = "admin";

  const existing = await get("SELECT id FROM users WHERE email=?", [email]);
  if (existing) {
    console.log("Admin já existe:", email);
    return;
  }

  const password = "Admin#1234";
  const password_hash = await bcrypt.hash(password, 10);

  const info = await run(
    "INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)",
    [email, name, password_hash, role]
  );

  logEvent(info.lastID, "seed_admin_created", { email });

  console.log("✅ Admin criado");
  console.log("Email:", email);
  console.log("Senha:", password);
  console.log("⚠️ Troque a senha depois de logar.");
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
