FROM node:24-slim AS node_modules

WORKDIR /assets
COPY assets/package.json assets/package-lock.json ./
RUN npm ci

FROM elixir:1.20 AS build

WORKDIR /app

ENV MIX_ENV=prod

COPY mix.exs mix.lock ./
RUN mix local.hex --force && mix local.rebar --force
RUN mix deps.get --only prod
RUN mix deps.compile

COPY . /app
COPY --from=node_modules /assets/node_modules assets/node_modules

RUN mix compile
RUN mix assets.deploy
RUN mix release

# Must be the Debian version that the elixir image is based on.
FROM debian:trixie-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates libncurses6 libssl3t64 libstdc++6 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV LANG=C.UTF-8
ENV PORT=4000
EXPOSE 4000

ENV PHX_SERVER=true
ENV RELEASE_DISTRIBUTION=none
ENV DATABASE_PATH=/data/google_docs_clone.db
RUN mkdir /data
VOLUME /data

COPY --from=litestream/litestream:0.5.21 /usr/local/bin/litestream /usr/local/bin/
COPY deploy/litestream.yml /etc/litestream.yml
COPY deploy/start.sh /usr/local/bin/start.sh
COPY --from=build /app/_build/prod/rel/google_docs_clone ./

CMD ["start.sh"]
