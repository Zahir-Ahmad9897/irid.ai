FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
ENV NODE_ENV=production
EXPOSE 3005
# The official Node image provides an unprivileged "node" user.
USER node
CMD ["npm", "start"]
