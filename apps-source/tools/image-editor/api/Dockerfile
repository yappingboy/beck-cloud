FROM golang:1.25-alpine AS builder
WORKDIR /app
COPY . .
RUN CGO_ENABLED=0 go build -o /image-editor-api .

FROM alpine:3.19
RUN apk --no-cache add ca-certificates
RUN mkdir -p /data/images && chown -R 1000:1000 /data
RUN adduser -D -u 1000 image-editor
USER image-editor
COPY --from=builder /image-editor-api /image-editor-api
EXPOSE 8080
CMD ["/image-editor-api"]
