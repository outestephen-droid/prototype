# VaultSync

A prototype secure file sync web app with a React/Vite frontend and Node.js backend.

## System Architecture

The system uses a simple three-tier (client–server–storage) architecture. The user interacts with a React web page in the browser; the browser talks to a backend API; and the backend stores files and metadata in the cloud.

- Frontend (Presentation Layer): A React + Vite web application that lets the user register, log in, upload, view and download files.
- Backend (Application Layer): A Node.js + Express REST API that handles authentication, validation, deduplication, encryption and storage requests.
- Data Layer: Supabase Storage holds the actual files and a PostgreSQL database holds user accounts, file metadata and storage quotas.

## Tools and Technology Summary

Layer / Concern | Tool
--- | ---
Front-end | React + Vite, plain CSS
Back-end | Node.js, Express
Database | PostgreSQL (via Supabase)
File Storage | Supabase Storage
Authentication | JWT + bcrypt
Encryption | AES-256 (Node `crypto` module)
Deduplication | SHA-256 hashing
Design / Wireframes | Figma
Version Control | Git / GitHub

## 2.4 AI Deduplication (Simple Approach)

Instead of using heavy machine-learning models, the system uses a lightweight content-hashing technique that avoids duplicate files. When a user uploads a file, the backend calculates its SHA-256 hash and checks whether the same hash already exists for that user.

- Algorithm: `hash = SHA-256(file)`. If the hash exists in the `files` table, the backend reuses the existing record and skips storing a duplicate file.
- Benefits: saves storage space, reduces upload time, and lowers cost for exact duplicates.
- Future upgrade: add a similarity check (for example, perceptual hashing for images) later without changing the database schema.

## 2.5 Cloud Storage and Quota Management

Files are stored in Supabase Storage as encrypted blobs, and metadata is stored in PostgreSQL. Each user has a quota with a default limit of 1 GB.

Before every upload, the backend checks:

- `used_mb + new_file_mb ≤ limit_mb`

If the upload would exceed quota, the request is rejected and the user is informed with a quota-exceeded message. Administrators can raise quotas from the dashboard in a future version.

## 2.6 Security Design

- Passwords are hashed with `bcrypt` before storage.
- Sessions use JSON Web Tokens (JWT) with a short expiry.
- Files are encrypted with AES-256-GCM before being stored.
- All traffic should use HTTPS in production.
- Row-Level Security policies in Supabase ensure a user can only see their own files and quota records.

## 2.7 Decentralized Integration

Full blockchain/IPFS integration is complex for a final-year project. The simplified design instead stores each file's SHA-256 hash and storage path as an immutable record in the database, modeled after a blockchain-style append-only log.

This provides proof-of-integrity benefits: any changed file produces a different hash. A future version can replace this log with IPFS or a smart contract using the same interface.

## 2.8 System Workflow

The end-to-end workflow when a user uploads a file is:

1. User selects a file in the React UI and clicks Upload.
2. Frontend sends the file to the backend API via HTTPS.
3. Backend validates the user's JWT and checks the storage quota.
4. Backend computes the SHA-256 hash and queries the database for duplicates.
5. If new, the file is encrypted with AES-256 and saved to Supabase Storage.
6. Metadata (name, size, hash, path) is saved in PostgreSQL.
7. Backend returns a success response and the frontend updates the file list.

## 2.9 User Interface Design

The UI follows simple, clean design principles: clear navigation, readable typography, generous spacing, and only the controls the user needs at each step. The main screens are Login/Register, Dashboard (storage usage and stats), Upload, and File List.

Wireframes were drawn with Figma. The final UI is built with React and plain CSS, with a future upgrade path to Tailwind CSS and shadcn/ui components.

## Overview

- `backend/` — Express API server for authentication, encrypted uploads, file management, and optional device sync.
- `front end/` — React/Vite frontend app with login, upload, file list, quota, and audit views.
- `backend/db/schema.sql` — Supabase schema for users, quotas, files, and audit records.

## Prerequisites

- Node.js 18 or newer
- Supabase account and project
- Optional: VS Code Live Server or `npm run dev`

## 1. Setup Supabase

1. Sign in to [supabase.com](https://supabase.com) and create a new project.
2. Open **SQL Editor** and run the SQL in `backend/db/schema.sql` to create all required tables.
3. In **Settings → API**, copy:
   - `Project URL`
   - `anon/public` key
   - `service_role` key
4. In **Settings → Database**, scroll to **Connection string**, check **Use connection pooling**, and copy the URI.
5. In **Storage**, create a new private bucket exactly named `files` (all lowercase).

## 2. Configure the Backend

```bash
cd backend
copy .env.example .env
```

Open `backend/.env` and fill in your Supabase values:

```env
PORT=5000
JWT_SECRET=your_super_secret_jwt_key_change_this
SUPABASE_URL=https://your-project-ref.supabase.co
DATABASE_URL=postgresql://postgres.[project-ref]:[YOUR-PASSWORD]@aws-0-[region].pooler.supabase.com:6543/postgres
SUPABASE_KEY=your-anon-key
SUPABASE_SERVICE_KEY=your-service-role-key
ENCRYPTION_KEY=<generate exactly a 64-character hex string>
BCRYPT_ROUNDS=10
JWT_EXPIRY=7d
DEFAULT_QUOTA_MB=1024
```

> Note: `DATABASE_URL` uses the connection pooler URI from your Supabase dashboard, while `SUPABASE_URL` is the standard Project URL used for Storage APIs. `ENCRYPTION_KEY` must be exactly a 32-byte hexadecimal string (64 characters) to prevent AES initialization crashes.

## 3. Install and Run the Backend

```bash
cd backend
npm install
npm run dev
```

Or run without nodemon:

```bash
npm start
```

The backend listens on **http://localhost:5000** by default.

## 4. Run the Frontend

```bash
cd "front end"
npm install
npm run dev
```

Then open the URL shown by Vite in your browser (usually `http://localhost:5173`).

## 5. Optional Local Folder Sync

The backend includes a device-sync worker that uploads files from a local folder to Supabase storage.

```bash
cd backend
npm run sync:device
```

Configure these options in `backend/.env` if needed:

```env
SYNC_SOURCE_DIR=C:\\Users\\YourName\\Documents\\VaultSync
SYNC_THRESHOLD_GB=5
SYNC_POLL_MS=15000
SYNC_STORAGE_PREFIX=device-sync
```

## API Endpoints

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/auth/register` | ❌ | Register a new user |
| POST | `/api/auth/login` | ❌ | Login and receive JWT |
| POST | `/api/files/upload` | ✅ | Upload file (encrypted/deduplicated) |
| GET | `/api/files` | ✅ | List user files |
| GET | `/api/files/download/:id` | ✅ | Download file |
| DELETE | `/api/files/:id` | ✅ | Delete file |
| GET | `/api/quota` | ✅ | Get storage quota info |
| GET | `/api/audit` | ✅ | Get audit log |
| GET | `/api/health` | ❌ | Health check |

## Features

- User registration and login
- Secure file upload and download
- AES-256-GCM encryption
- SHA-256 deduplication support
- Storage quota tracking
- Audit trail view
- Optional local folder sync worker

## Notes

- The frontend uses `sessionStorage` for the JWT token and user session.
- The backend requires a valid Supabase `service_role` key for storage operations.
- The folder name `front end` includes a space, so use quotes when changing directories on Windows.

## Project Structure

- `backend/server.js` — main Express server
- `backend/middleware/auth.js` — JWT auth middleware
- `backend/middleware/upload.js` — file upload handling
- `backend/utils/crypto.js` — AES encrypt/decrypt helpers
- `backend/utils/hash.js` — SHA-256 hashing helpers
- `backend/utils/supabase.js` — Supabase client setup
- `backend/scripts/device-sync.js` — optional local sync worker
- `front end/index.html` — web app UI
- `front end/main.js` — frontend application logic
- `front end/style.css` — styles
