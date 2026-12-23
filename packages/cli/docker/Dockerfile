# Hush on a home server: the same program as on a computer, in a small image of its own.
# compose.yaml next to this file runs it. Nothing else of the repository is needed.
#
# The program is one JavaScript file from the release, so the same image recipe builds on an
# ordinary NAS (amd64), a Raspberry Pi (arm64) and an older one (arm/v7).

FROM node:22-alpine AS download
ARG HUSH_VERSION=0.3.0
ARG HUSH_DOWNLOADS=https://github.com/cosmoh8sgrass/u1-hush/releases
WORKDIR /download
RUN wget -q "$HUSH_DOWNLOADS/download/v$HUSH_VERSION/hush.mjs" "$HUSH_DOWNLOADS/download/v$HUSH_VERSION/SHA256SUMS" \
 && grep ' hush.mjs$' SHA256SUMS > wanted \
 && sha256sum -c wanted

FROM node:22-alpine
COPY --from=download /download/hush.mjs /hush/hush.mjs
# Open to any user, because a NAS wants its own user number for the files (see compose.yaml).
RUN mkdir -m 1777 /settings
ENV HUSH_CONFIG=/settings/hush.json HUSH_ALIVE_FILE=/tmp/hush-alive
USER node
EXPOSE 4874 4875
# Hush keeps this file fresh while it works. "watch" stops doing so when its folder is gone.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["sh", "-c", "find /tmp/hush-alive -mmin -5 | grep -q ."]
ENTRYPOINT ["node", "/hush/hush.mjs"]
CMD ["ui", "--lan", "--no-open"]
