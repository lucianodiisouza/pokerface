FROM node:22-alpine
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
ENV DATABASE_PATH=/data/pokerface.db
EXPOSE 3000
CMD ["pnpm", "start"]
