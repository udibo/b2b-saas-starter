FROM denoland/deno:2.9.7

WORKDIR /app
RUN chown deno:deno /app
USER deno
COPY --chown=deno:deno . .

RUN deno install && deno task build:prod && deno install --entrypoint main.ts

EXPOSE 8007
ENV DENO_SERVE_ADDRESS=tcp:0.0.0.0:8007 \
    APP_ENV=production \
    NODE_ENV=production \
    OTEL_DENO=true \
    OTEL_SERVICE_NAME=b2b-saas
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["deno", "eval", "const r = await fetch('http://127.0.0.1:8007/healthz'); Deno.exit(r.ok ? 0 : 1)"]
CMD ["deno", "run", "--cached-only", "-P=serve", "./main.ts"]
