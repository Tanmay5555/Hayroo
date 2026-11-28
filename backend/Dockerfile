# ==============================================================================
# Hayroo Backend Dockerfile (Multi-stage / Node 22 Alpine)
# Production-ready, secure non-root user execution, healthcheck enabled
# ==============================================================================

FROM node:22-alpine AS base

# Set working directory
WORKDIR /app

# Install curl for reliable container healthchecks
RUN apk add --no-cache curl

# Set production environment
ENV NODE_ENV=production
ENV PORT=5000

# Copy dependency manifests
COPY package*.json ./

# Install only production dependencies
RUN npm install --omit=dev --no-audit --no-fund

# Copy backend source files
COPY . .

# Ensure persistent uploads directory exists and has correct permissions
RUN mkdir -p /app/uploads && chown -R node:node /app

# Switch to non-root node user for hardened container security
USER node

# Expose backend REST API port
EXPOSE 5000

# Container Healthcheck (monitors /health endpoint)
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -f http://localhost:5000/health || exit 1

# Start the Node.js Express server
CMD ["node", "index.js"]
