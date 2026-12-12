FROM caddy:2-alpine

# Expose the site at root (all three files; CSP script-src 'self' requires
# app.js to be an external same-origin file, card 132db512)
COPY index.html styles.css app.js /usr/share/caddy/

# Minimal Caddyfile embedded — http:// prefix keeps Caddy on port 80 (no auto-HTTPS)
RUN printf 'http://:\n\nroot * /usr/share/caddy\nfile_server\n' > /etc/caddy/Caddyfile

EXPOSE 80
