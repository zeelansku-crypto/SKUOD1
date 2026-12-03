# Hostinger Production Deployment Guide (No VPS)
## Sri Krishnadevaraya University — Original Degree (OD) / Convocation Certificate Portal

This application is architected specifically for **Hostinger Unlimited Web Applications** using **Hostinger Dashboard → Websites → Create Site → Web App** and **Hostinger MySQL** (no VPS, no Redis, no Chromium/Puppeteer).

---

## 1. Pre-Deployment Checklist on Hostinger

Before deploying, verify inside your Hostinger hPanel:
- **Node.js Version**: Select **Node.js 18.x, 20.x, or 22.x** in the Web App runtime settings.
- **MySQL Limits**: Note your plan's `max_user_connections` (typically 15–50 on shared Web App plans). Keep `DB_POOL_LIMIT=10` in environment variables so the pool never exhausts MySQL connections.
- **Storage for 15,000 Student Photos**: At ≤ 500 KB max per upload (typically 60–150 KB per passport photo), 15,000 applications require approximately **1.5 GB – 2.5 GB** of disk space under `uploads/photos/`. Ensure your plan's disk quota covers this plus database storage.
- **Never commit `.env`** or real passwords/Razorpay secret keys to GitHub.

---

## 2. Step-by-Step Hostinger MySQL Setup

1. Open **Hostinger hPanel → Databases → Management**.
2. Create a new MySQL Database and User (e.g., `u123456789_sku_od`).
3. Record the exact **MySQL Hostname** shown in hPanel (often `localhost` or a Hostinger internal host like `srvXXXX.hstgr.io` / `127.0.0.1` — **use the exact hostname hPanel displays**).
4. **Initialize the Schema**:
   - **Option A (via SSH / Terminal in Hostinger Web App)**:
     ```bash
     npm run db:setup
     ```
     This runs:
     1. `database/migrate.js` (creates all 13 normalized tables + `fee_change_history` + `schema_migrations`)
     2. `database/seeds/import_excel.js` (imports all 10 `MODE OF STUDY` combinations and all 44 `OD_FEE_COLLECTING` records from `sku_convocation_fee_structure.xlsx`)
     3. `database/seeds/seed_admin.js` (creates the single authorized University Administrator)
   - **Option B (via phpMyAdmin + CLI)**:
     1. Open **phpMyAdmin** for the created database and import `database/schema.sql`.
     2. Then run `npm run db:import-excel && npm run db:seed-admin` from the Web App terminal.

---

## 3. Step-by-Step Hostinger Web App Deployment (No VPS)

1. Go to **Hostinger Dashboard → Websites → Create Site → Web App**.
2. Connect your GitHub repository (private repository recommended) or upload the project archive (excluding `node_modules/` and `.env`).
3. Configure the Web App build & start settings:
   - **Framework / Runtime**: Node.js (Express)
   - **Install / Build Command**: `npm install --omit=dev`
   - **Start Command**: `node server.js`
   - **Entry Point**: `server.js`
4. Add **Environment Variables** in Hostinger's Web App Environment Variables panel:

```env
NODE_ENV=production
PORT=3000
APP_BASE_URL=https://odportal.skuniversity.ac.in

DB_HOST=<exact_hostinger_mysql_host>
DB_PORT=3306
DB_NAME=<hostinger_db_name>
DB_USER=<hostinger_db_user>
DB_PASSWORD=<strong_db_password>
DB_POOL_LIMIT=10

SESSION_SECRET=<generate_64_char_random_hex>
AADHAAR_ENCRYPTION_KEY=<generate_64_char_random_hex>

ADMIN_USERNAME=sku_admin
ADMIN_EMAIL=odadmin@skuniversity.ac.in
ADMIN_FULL_NAME=Controller of Examinations, SKU
ADMIN_INITIAL_PASSWORD=<strong_initial_admin_password>

RAZORPAY_KEY_ID=rzp_live_xxxxxxxxxxxxxx
RAZORPAY_KEY_SECRET=<live_razorpay_key_secret>
RAZORPAY_WEBHOOK_SECRET=<razorpay_webhook_secret>

SMTP_HOST=smtp.hostinger.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=<your_hostinger_email>
SMTP_PASS=<your_hostinger_email_password>
SMTP_FROM="SKU Examination Branch <noreply@skuniversity.ac.in>"

EXCEL_WORKBOOK_PATH=./sku_convocation_fee_structure.xlsx
```

> Generate 64-character hex secrets securely with:
> `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

5. **Domain & SSL**:
   - Point your University subdomain (e.g., `odportal.skuniversity.ac.in`) to Hostinger via DNS `A` / `CNAME` record.
   - Enable **Free SSL (HTTPS)** in Hostinger hPanel → Security → SSL and force HTTPS redirection.
   - `server.js` automatically enables `app.set('trust proxy', 1)` and `Secure` session cookies when `NODE_ENV=production`.

---

## 4. Razorpay Production Webhook Configuration

1. Log in to the **Razorpay Dashboard → Settings → Webhooks → + Add New Webhook**.
2. **Webhook URL**: `https://<your-domain>/api/webhooks/razorpay`
3. **Secret**: Set a strong secret and save the exact same value as `RAZORPAY_WEBHOOK_SECRET` in Hostinger.
4. **Active Events**: Enable:
   - `payment.captured`
   - `order.paid`
   - `payment.failed`
5. Test with a Razorpay Test Mode transaction before switching to Live keys.

---

## 5. Production Verification & Performance Notes

1. Visit `https://<your-domain>/api/health` — verify `"database": "connected"`.
2. Run `npm run test:api` against a staging database to verify all fee calculation rules.
3. Optional 15,000-record benchmark (on staging DB only):
   ```bash
   node tests/seed_15k_benchmark.js
   node tests/seed_15k_benchmark.js --cleanup
   ```
4. **Known Hostinger Shared Web App Limitations**:
   - Shared Web App containers have finite CPU/RAM and MySQL `max_user_connections` limits; this plan does **not** support unlimited simultaneous users. For peak convocation deadline surges (hundreds of concurrent checkouts), monitor CPU/RAM in hPanel and stagger notification deadlines if needed.
   - **Persistent Uploads Warning**: Confirm whether your Hostinger Web App redeploy preserves the `uploads/` folder across Git deployments. If your deployment workflow wipes the app directory on redeploy, back up `uploads/photos/` before redeploying or point uploads to a persistent directory outside the release folder.

---

## 6. Database Backup & Restoration

### Automated / Manual Backup
- **Hostinger hPanel**: Enable daily/weekly automatic database backups under **Files → Backups**.
- **CLI Backup (`mysqldump`)**:
  ```bash
  mysqldump -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" -p"$DB_PASSWORD" \
    --single-transaction --routines --triggers "$DB_NAME" \
    | gzip > "sku_od_backup_$(date +%Y%m%d_%H%M%S).sql.gz"
  ```
- Also back up the `uploads/photos/` directory regularly alongside the MySQL dump.

### Restoration
```bash
gunzip -c sku_od_backup_YYYYMMDD_HHMMSS.sql.gz \
  | mysql -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" -p"$DB_PASSWORD" "$DB_NAME"
```
Or import the `.sql` / `.sql.gz` file directly through **Hostinger phpMyAdmin → Import**.
