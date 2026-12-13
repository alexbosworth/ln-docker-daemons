# The release LND image, with LND built to make wallets that unlock quickly.
# Wallets keep their scrypt settings, so the release LND unlocks them quickly.
# Only for test wallets: the scrypt settings are too weak to protect funds.
ARG lnd_image

FROM golang:1.27.3-alpine AS builder

# LND release tag to build, like v0.21.8-beta
ARG checkout

# Use the Go version that the LND checkout asks for
ENV GOTOOLCHAIN=auto

RUN apk add --no-cache --update alpine-sdk git make

RUN git clone --branch "$checkout" --depth 1 \
    https://github.com/lightningnetwork/lnd /lnd

WORKDIR /lnd

# Passing tags replaces the release tags, so pass them all and add lowscrypt
RUN tags="$(sed -n 's/^RELEASE_TAGS = //p' make/release_flags.mk)" \
  && tags="$(echo "$tags" | head -n 1)" \
  && test -n "$tags" \
  && make release-install tags="$tags lowscrypt"

# Everything but the binaries is the release image
FROM ${lnd_image}

COPY --from=builder /go/bin/lnd /go/bin/lncli /bin/
