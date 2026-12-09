# ORNGBOT-APP-PLAN BA11.1 (decision BA0.6): Postgres 17 on Alpine, as before, plus pgvector for OrngBot's search by
# meaning. Same major version and data format, so switching the image keeps the data volume and every text index.
FROM postgres:17-alpine

ARG PGVECTOR_VERSION=0.8.0

# Built from source without CPU-specific flags (OPTFLAGS) or JIT bitcode (with_llvm), so the image runs on any x86 or
# ARM server; the build tools are removed in the same layer.
RUN apk add --no-cache --virtual .build-deps git build-base \
  && git clone --branch "v${PGVECTOR_VERSION}" --depth 1 https://github.com/pgvector/pgvector.git /tmp/pgvector \
  && cd /tmp/pgvector \
  && make OPTFLAGS="" with_llvm=no \
  && make install with_llvm=no \
  && cd / \
  && rm -rf /tmp/pgvector \
  && apk del .build-deps
