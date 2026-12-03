# REST API Documentation
## Sri Krishnadevaraya University — Original Degree (OD) Portal

All state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) require an active session cookie (`sku_od.sid`) and a matching `X-CSRF-Token` header obtained from `GET /api/csrf-token`, **except** `POST /api/webhooks/razorpay` (which authenticates via `X-Razorpay-Signature` HMAC-SHA256).

---

## 1. System & Security
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | Health check & MySQL pool connectivity status |
| `GET` | `/api/csrf-token` | Public | Returns session-bound CSRF token |

## 2. Student Authentication & Profile (`/api/auth`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/api/auth/register` | Public (Rate-limited) | Register unique student, generate `SKU2026XXXXXX` Login ID, auto-login |
| `POST` | `/api/auth/login` | Public (Rate-limited) | Login by Student Login ID, Email, or Mobile |
| `POST` | `/api/auth/logout` | Student | Destroy session & clear cookie |
| `GET` | `/api/auth/me` | Student | Get logged-in student profile |
| `PUT` | `/api/auth/profile` | Student | Update student name & DOB |
| `POST` | `/api/auth/forgot-password` | Public (Rate-limited) | Send 6-digit password reset OTP (15-min TTL) |
| `POST` | `/api/auth/reset-password` | Public (Rate-limited) | Verify OTP and reset password |

## 3. Student OD Applications & Fee Engine (`/api/student`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/student/form-options` | Student | Active Modes, Courses (from `MODE OF STUDY`), Months, Year range & Policy flags |
| `POST` | `/api/student/calculate-fee` | Student | Authoritative MySQL OD fee lookup (Regular UG/PG shared rule & Distance exact rules) |
| `GET` | `/api/student/applications` | Student | List only the logged-in student's applications |
| `GET` | `/api/student/applications/:applicationId` | Student | Full application details (masked Aadhaar), payment history, status timeline |
| `POST` | `/api/student/applications` | Student | Save new application (`DRAFT` or `SUBMITTED`), generate `SKUOD2026XXXXXXXX`, snapshot `OD_AMOUNT` |
| `PUT` | `/api/student/applications/:applicationId` | Student | Edit unlocked application (`403` if `payment_locked = 1`) |
| `POST` | `/api/student/applications/:applicationId/photo` | Student | Upload/replace passport photo (JPG/PNG ≤ 500 KB, magic-byte verified; `403` if locked) |
| `POST` | `/api/student/applications/:applicationId/signature` | Student | Upload/replace optional signature (`403` if locked) |
| `GET` | `/api/student/files/:applicationId/:docType` | Student (owner) or Admin | Authenticated download/view of `photo` or `signature` |

## 4. Razorpay Payments, Webhooks & Official A4 PDF (`/api`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/api/payments/create-order` | Student | Re-validates OD fee from MySQL (detects fee changes), creates Razorpay Order |
| `POST` | `/api/payments/verify` | Student | Verifies HMAC-SHA256 signature + live Razorpay API capture status, locks application |
| `POST` | `/api/payments/failure` | Student | Records failed/cancelled checkout attempt for clean retry |
| `POST` | `/api/webhooks/razorpay` | Razorpay HMAC | Idempotent webhook handler for `payment.captured`, `order.paid`, `payment.failed` |
| `GET` | `/api/applications/:applicationId/pdf` | Student (owner, paid only) or Admin | Streams official A4 PDF built strictly from verified MySQL records |

## 5. University Administrator Auth (`/api/admin/auth`)
*(No public admin registration route exists.)*
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `POST` | `/api/admin/auth/login` | Public (Rate-limited) | Authenticate single authorized University Admin |
| `POST` | `/api/admin/auth/logout` | Admin | Destroy admin session |
| `GET` | `/api/admin/auth/me` | Admin | Verify active admin session |

## 6. University Admin Management (`/api/admin`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/admin/dashboard-stats` | Admin | Live MySQL KPI summary + Course/Mode/Year/Date breakdowns (filterable) |
| `GET` | `/api/admin/applications` | Admin | Server-side paginated listing (`page`, `limit`, search & filters) |
| `GET` | `/api/admin/applications/:applicationId` | Admin | Full application detail, payment ledger, status history & audit logs |
| `PATCH` | `/api/admin/applications/:applicationId/status` | Admin | Mark `UNDER_VERIFICATION`, `APPROVED`, or `REJECTED` (mandatory reason) |
| `PUT` | `/api/admin/applications/:applicationId/correct` | Admin | Audited post-payment correction (mandatory reason; financial fields immutable) |
| `GET` / `PUT` | `/api/admin/settings` | Admin | Read/update University policy flags (`require_aadhaar`, `require_signature`, etc.) |
| `GET` | `/api/admin/audit-logs` | Admin | Server-side paginated Admin Audit Logs |

## 7. OD Fee Structure Management (`/api/admin/fees`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/admin/fees` | Admin | List/filter configured OD fee records |
| `POST` | `/api/admin/fees` | Admin | Add new fee record (future Regular `UG/PG` years or Distance years) |
| `PUT` | `/api/admin/fees/:id` | Admin | Edit fee amount or toggle active status (never alters already-paid applications) |
| `GET` | `/api/admin/fees/history` | Admin | View fee modification audit history |
| `GET` | `/api/admin/fees/export` | Admin | Download fee schedule as `.xlsx` |

## 8. Excel / CSV Import & Export (`/api/admin`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/admin/import/template` | Admin | Download 40-column `Student_Details` `.xlsx` template |
| `POST` | `/api/admin/import/students` | Admin | Transactional `.xlsx`/`.csv` bulk import with duplicate & error report |
| `GET` | `/api/admin/export/applications` | Admin | Filtered `.xlsx` or `.csv` export (`reportType=applications|payments`) |
