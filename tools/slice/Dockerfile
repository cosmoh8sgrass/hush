# syntax=docker/dockerfile:1
# Headless Snapmaker Orca for slicing the Hush test corpus.
#   docker build -t u1-hush-slice tools/slice

FROM ubuntu:24.04 AS fetch
ARG ORCA_VERSION=2.4.3
ARG ORCA_ASSET=Snapmaker_Orca_Linux_ubuntu_V2.4.3_x86_64.AppImage
# Digest published by GitHub for the release asset. A changed binary must fail the build, not
# silently change the corpus.
ARG ORCA_SHA256=6d87682e140862ebbcbb223d7854f3cc5919ba57d73f12ceeb57668d21407d94
ADD --checksum=sha256:${ORCA_SHA256} \
    https://github.com/Snapmaker/OrcaSlicer/releases/download/v${ORCA_VERSION}/${ORCA_ASSET} \
    /tmp/orca.AppImage
# An AppImage mounts itself with FUSE, which a container does not have; --appimage-extract
# unpacks it without FUSE.
RUN cd /opt \
 && chmod +x /tmp/orca.AppImage \
 && /tmp/orca.AppImage --appimage-extract >/dev/null \
 && mv squashfs-root /opt/orca

FROM ubuntu:24.04
ARG ORCA_VERSION=2.4.3
ENV DEBIAN_FRONTEND=noninteractive \
    LC_ALL=C.UTF-8 \
    ORCA_VERSION=${ORCA_VERSION} \
    ORCA_ROOT=/opt/orca \
    PYTHONDONTWRITEBYTECODE=1

# The slicer is one binary that links the whole GUI stack (GTK, WebKitGTK, GStreamer, GL) even
# when it only runs the command line, so those libraries must be installed although no window
# is ever opened. faketime pins the clock so repeated runs give identical files.
#
# The Mesa drivers and LLVM come in as dependencies of libgl1 and are 185 MB. The command line
# only needs libGL.so to load; it tries OpenGL for thumbnails and that fails on this build with
# or without drivers (see README, "Thumbnails"), so the drivers are removed again.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3 faketime \
      libgtk-3-0t64 libwebkit2gtk-4.1-0 libgl1 libegl1 \
      libgstreamer1.0-0 libgstreamer-plugins-base1.0-0 \
 && dpkg --purge --force-depends libllvm20 mesa-libgallium \
 && rm -rf /var/lib/apt/lists/*

COPY --from=fetch /opt/orca /opt/orca
# The scripts are run from the mounted repository, not copied in, so an edit to slice.py can
# never be shadowed by a stale copy inside the image.
WORKDIR /work
ENTRYPOINT ["python3", "/work/tools/slice/slice.py"]
