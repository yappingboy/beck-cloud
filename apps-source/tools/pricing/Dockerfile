FROM node:24-alpine
# node:alpine ships a 'node' user at uid 1000 — matches the pod's runAsUser:1000
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data/pricing
WORKDIR /app
COPY server.js ./
COPY public ./public
# /data/pricing lives on the micro-storage PVC (subPath pricing); the app
# user must own the local mountpoint so the pod can write state.json.
RUN mkdir -p /data/pricing && chown -R node:node /data /app
USER node
EXPOSE 8080
CMD ["node", "server.js"]
