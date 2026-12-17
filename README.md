# Aviator Demo Premium — Part 2

Independent virtual-only crash-game simulation and admin dashboard. Not connected to 1xBet, Spribe, or any official feed. No betting, deposits, withdrawals, or predictions.

## Android Termux
```bash
cd ~/storage/downloads
unzip -o aviator-demo-part2.zip
npm install
npm start
```
Open the demo at http://localhost:3000 and admin dashboard at http://localhost:3000/admin.html.

## Admin key
Default local-only key: `change-this-admin-key`.
Before public deployment, set a strong secret environment variable named `ADMIN_KEY`. Also use HTTPS/WSS and persistent storage. Do not publish the default key.
Example (Termux session):
```bash
export ADMIN_KEY='replace-with-a-long-random-secret'
npm start
```

The admin dashboard supports connected-user count, uptime, live round status, pause/resume, and clearing demo history. History is stored in `data/history.json`.
