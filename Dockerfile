FROM node:22-bookworm-slim
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY package.json ./
RUN npm install --include=dev --no-audit --no-fund
RUN npx playwright install --with-deps chromium
COPY . .
ARG VITE_RENDER_API_URL
RUN npm test && npm run build
ENV NODE_ENV=production
ENV SERVE_FRONTEND=1
ENV RENDER_LOW_MEMORY=1
ENV RENDER_HOST=0.0.0.0
ENV RENDER_PORT=4174
ENV PORT=4174
EXPOSE 4174
USER node
CMD ["npm","run","render:server"]
