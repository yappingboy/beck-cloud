FROM golang:1.22-bookworm AS builder

WORKDIR /app
RUN echo "v20260728" > /tmp/build-id
COPY go.mod ./
COPY . .
RUN go mod tidy
# CGO_ENABLED=0: base image is Alpine (musl). With CGO enabled the binary links
# glibc (/lib64/ld-linux-x86-64.so.2) and dies with "no such file or directory".
ENV CGO_ENABLED=0
RUN go build -ldflags="-s -w" -o /role-enforcer .

FROM alpine:3.19

RUN apk --no-cache add ca-certificates

WORKDIR /app
COPY --from=builder /role-enforcer .

EXPOSE 8080

USER 65534:65534

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://localhost:8080/health || exit 1

CMD ["/app/role-enforcer"]
