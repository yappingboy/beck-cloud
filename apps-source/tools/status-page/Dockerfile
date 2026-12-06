FROM node:24-alpine
# node:alpine ships a 'node' user at uid 1000 — matches the pod's runAsUser:1000
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY server.js ./
COPY public ./public
USER node
EXPOSE 8080
CMD ["node", "server.js"]
