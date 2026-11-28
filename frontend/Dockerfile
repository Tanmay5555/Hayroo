# ==============================================================================
# Hayroo Frontend Dockerfile (Multi-stage: Vite React 19 + Nginx Alpine)
# ==============================================================================

# Stage 1: Build the Vite production bundle
FROM node:22-alpine AS builder

WORKDIR /app

# Copy dependency manifests
COPY package*.json ./

# Install all dependencies required for Vite build
RUN npm install --no-audit --no-fund

# Copy source code and static assets
COPY . .

# Set relative API endpoint so Nginx reverse proxies seamlessly to backend
ENV VITE_API_URL=/api/v1

# Compile production build
RUN npm run build

# Stage 2: Serve static build with Nginx Alpine
FROM nginx:alpine AS runner

# Remove default nginx static page
RUN rm -rf /usr/share/nginx/html/*

# Copy custom Nginx configuration with SPA routing and API reverse proxy
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Copy production build from builder stage
COPY --from=builder /app/dist /usr/share/nginx/html

# Expose HTTP port 80
EXPOSE 80

# Healthcheck for frontend web server
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q -O - http://127.0.0.1/ || exit 1

# Start Nginx in the foreground
CMD ["nginx", "-g", "daemon off;"]
