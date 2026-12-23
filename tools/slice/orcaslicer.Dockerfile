# syntax=docker/dockerfile:1
# Headless OrcaSlicer (the one Snapmaker's slicer comes from), on top of the image with Snapmaker's.
#   docker build -t u1-hush-slice tools/slice
#   docker build -t u1-hush-orcaslicer - < tools/slice/orcaslicer.Dockerfile

FROM alpine/git:2.49.1 AS profiles
# The AppImage has its U1 presets packed in a format of its own (.opc), so they come from the source.
RUN git clone -q --depth 1 --branch v2.5.4 --filter=blob:none --sparse https://github.com/OrcaSlicer/OrcaSlicer.git /orca \
 && cd /orca \
 && git sparse-checkout set resources/profiles/Snapmaker

FROM u1-hush-slice
# Digest published by GitHub for the release asset.
ADD --checksum=sha256:aea86c5739040cec064a9e39b60ed3ac2eaa9e8955d2f5a72a2dc021cb91f594 \
    https://github.com/OrcaSlicer/OrcaSlicer/releases/download/v2.5.4/OrcaSlicer_Linux_AppImage_Ubuntu2404_V2.5.4.AppImage \
    /tmp/orca.AppImage
RUN rm -rf /opt/orca \
 && cd /opt \
 && chmod +x /tmp/orca.AppImage \
 && /tmp/orca.AppImage --appimage-extract >/dev/null \
 && mv squashfs-root /opt/orca \
 && rm /tmp/orca.AppImage
# Three libraries Snapmaker's build does without. "apt-get install" refuses, because the image below
# leaves out the graphics drivers the libraries around them ask for.
RUN cd /tmp \
 && apt-get update \
 && apt-get download libopengl0 libsm6 libice6 \
 && dpkg -i lib*.deb \
 && rm -rf lib*.deb /var/lib/apt/lists/*
COPY --from=profiles /orca/resources/profiles /opt/orca/resources/profiles
ENV ORCA_VERSION=2.5.4
