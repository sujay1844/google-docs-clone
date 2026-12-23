FROM node:24-slim AS node_modules

WORKDIR /assets
COPY assets/package.json assets/package-lock.json ./
RUN npm ci

FROM elixir:1.20

WORKDIR /app

ENV PORT=4000
EXPOSE 4000

ENV MIX_ENV=prod
ENV DATABASE_PATH=/data/google_docs_clone.db
RUN mkdir /data
VOLUME /data

# Install dependencies.
COPY mix.exs mix.lock ./
RUN mix local.hex --force && mix local.rebar --force
RUN mix deps.get --only prod
RUN mix deps.compile

COPY . /app
COPY --from=node_modules /assets/node_modules assets/node_modules

RUN mix compile
RUN mix assets.deploy

# SECRET_KEY_BASE must be provided at runtime, e.g.:
#   docker run -e SECRET_KEY_BASE=$(openssl rand -hex 64) ...
CMD ["mix", "phx.server"]
