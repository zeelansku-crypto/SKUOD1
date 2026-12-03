# Sri Krishnadevaraya University — Original Degree (OD) / Convocation Certificate Portal

Production-ready full-stack web application for **Sri Krishnadevaraya University, Ananthapuramu, Andhra Pradesh, India**, designed to support **15,000+ student Original Degree applications** on **Hostinger Unlimited Web Applications (No VPS)** with **Node.js, Express.js, MySQL (`mysql2`), Bootstrap 5, Razorpay Standard Checkout + Orders API + Webhooks, and PDFKit A4 PDF generation**.

## Quick Start (Local Development)

1. **Install Dependencies**:
   ```bash
   npm install
   ```
2. **Configure Environment**:
   Copy `.env.example` to `.env` and fill in your MySQL and Razorpay credentials.
3. **Initialize MySQL Schema, Import Excel Fee Workbook & Seed Admin**:
   ```bash
   npm run db:setup
   ```
   *(To inspect the Excel import without a database connection: `npm run db:import-excel:dry`)*
4. **Start the Server**:
   ```bash
   npm start
   ```
   - Student Portal: `http://localhost:3000/`
   - University Admin Portal: `http://localhost:3000/admin-login.html`

## Testing & Benchmarking

- **Offline Unit & Security Tests** (Excel parsing, Aadhaar AES-256-GCM encryption, magic-byte upload security, official A4 PDF generation with SKU emblem, RBAC/CSRF gates):
  ```bash
  npm run test:unit
  ```
- **Live MySQL Integration Tests** (verifies all Regular UG/PG & Distance OD fee rules against MySQL):
  ```bash
  npm run test:api
  ```
- **15,000-Application Scale Benchmark** (staging DB only):
  ```bash
  npm run test:seed-15k
  node tests/seed_15k_benchmark.js --cleanup
  ```

## Documentation
- [Hostinger Production Deployment & Backup Guide](docs/HOSTINGER_DEPLOYMENT.md)
- [REST API Reference](docs/API_DOCUMENTATION.md)
- [MySQL Schema](database/schema.sql)
