# 🐳 Hayroo Marketplace - Docker Deployment Guide

Full-stack containerized deployment instructions for **Hayroo Multi-Vendor Marketplace** using Docker and Docker Compose.

---

## 🏗️ Architecture Overview

The system runs 3 interconnected containers inside a shared isolated Docker bridge network (`hayroo-network`):

```
                       Browser Client (User / Admin)
                                     │
                                     ▼
                ┌─────────────────────────────────────────┐
                │   Frontend Container (Nginx Alpine)     │
                │   Port: 80                              │
                │   • Serves compiled React 19 SPA        │
                │   • Handles SPA client-side routing     │
                │   • Gzip compression & static caching   │
                └──────┬───────────────────────────┬──────┘
                       │ /api/v1/*                 │ /uploads/*
                       ▼                           ▼
                ┌─────────────────────────────────────────┐
                │   Backend Container (Node 22 Alpine)    │
                │   Port: 5000                            │
                │   • Express 5 REST API                  │
                │   • Non-root secure `node` user         │
                │   • Swagger docs at /api-docs           │
                │   • Health check at /health             │
                └────────────────────┬────────────────────┘
                                     │
                                     ▼
                ┌─────────────────────────────────────────┐
                │   Database Container (MongoDB 7.0)      │
                │   Port: 27017                           │
                │   • Persistent volume: hayroo_mongo_data│
                └─────────────────────────────────────────┘
```

---

## 🚀 Quick Start (1 Command)

### 1. Build and Run the Stack
From the project root directory, run:

```bash
docker compose up --build -d
```

### 2. Verify Container Status
Check that all 3 services are up and healthy:

```bash
docker compose ps
```

Expected output:
```
NAME               IMAGE               COMMAND                  SERVICE    STATUS
hayroo-backend     hayroo-backend      "docker-entrypoint.s…"   backend    Up (healthy)
hayroo-frontend    hayroo-frontend     "/docker-entrypoint.…"   frontend   Up (healthy)
hayroo-mongodb     mongo:7.0-jammy     "docker-entrypoint.s…"   mongodb    Up (healthy)
```

---

## 🌱 Seed Database with Initial Data

To populate the database with categories, 30+ products, coupons, and verified test accounts (Admin, Sellers, Customers):

```bash
docker compose exec backend npm run seed
```

---

## 🌐 Access Points

| Service | Access URL | Description |
| :--- | :--- | :--- |
| **Storefront & Admin** | `http://localhost` | Complete Web App (Shopping, Cart, Admin Dashboard) |
| **Backend REST API** | `http://localhost:5000/api/v1` | Express 5 Backend API |
| **API Health Check** | `http://localhost:5000/health` | Service uptime and DB status |
| **Swagger API Docs** | `http://localhost:5000/api-docs` | Interactive API documentation |
| **MongoDB Direct** | `mongodb://localhost:27017/hayroo` | Direct DB connection (Compass/Studio 3T) |

---

## 🔑 Pre-seeded Reviewer Demo Accounts

| Role | Email | Password | Permissions |
| :--- | :--- | :--- | :--- |
| **Platform Administrator** | `admin@apexbazaar.com` | `admin123` | Full access (Theme switcher, KYC approvals, analytics) |
| **Verified Merchant / Seller**| `seller.tech@apexbazaar.com` | `seller123` | Product upload, order fulfillment, store management |
| **Customer / Buyer** | `customer@apexbazaar.com` | `customer123` | Cart, checkout, wishlist, reviews, orders |

> **Tip:** You can also use the **1-Click Reviewer Demo Login** buttons on the login modal (`http://localhost`).

---

## 🛠️ Helpful Management Commands

### View Logs in Real-time
```bash
# All services
docker compose logs -f

# Backend only
docker compose logs -f backend

# Frontend only
docker compose logs -f frontend
```

### Run Tests inside Container
```bash
docker compose exec backend npm test
```

### Stop Containers
```bash
docker compose down
```

### Clean Rebuild (Reset Database & Media)
```bash
docker compose down -v
docker compose up --build -d
docker compose exec backend npm run seed
```

---

## 🔒 Security Best Practices Implemented
- **Multi-Stage Builds**: Drastically reduces image sizes by removing build tools from runtime.
- **Non-Root Execution**: Backend runs under an unprivileged `node` user.
- **Alpine Linux Base**: Minimal attack surface with regular security updates.
- **Reverse Proxy Architecture**: Nginx absorbs external traffic, proxies `/api/v1/` internally, eliminating CORS friction.
- **Persistent Data**: Volumes ensure MongoDB databases and uploaded files persist across container restarts.
