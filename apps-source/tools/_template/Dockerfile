FROM golang:1.26-alpine AS builder
WORKDIR /app
COPY go.mod ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOFLAGS=-mod=mod go build -trimpath -ldflags="-s -w" -o /server .

FROM alpine:3.19
RUN adduser -D -u 1000 app
USER app
COPY --from=builder /server /server
EXPOSE 8080
CMD ["/server"]
