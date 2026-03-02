# Talkers Intranet Chat (MVP) - Windows friendly

Versão ajustada para Windows (sem `better-sqlite3`), usando `sqlite3`.

## Rodar
1) Copie `.env.example` para `.env` e ajuste (JWT_SECRET / OPENAI_API_KEY opcional).
2) Instale:
```bash
npm install
```
3) Seed:
```bash
npm run seed
```
4) Rodar:
```bash
npm run dev
```
Acesse: `http://localhost:8080/login.html`

Login inicial:
- admin@local / Admin#1234
