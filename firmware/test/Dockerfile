# Test image for firmware/hush.cfg: Snapmaker's u1-klipper, run in Klipper batch mode.
#
# The build recipe is adapted from u1-dryrun (https://github.com/DesignMaster-Solutions/u1-dryrun,
# GPL-3.0): build the firmware at a pinned commit, build the MCU data dictionaries from
# Snapmaker's own lava/*_config files, compile chelper by hand. Changed here: two stages so the
# ARM toolchain stays out of the final image, firmware 2.2.0 as the default, pinned Python
# packages, and a second Jinja2 release so the macros are checked against an old and a new one.
#
# Nothing from this repository is copied into the image. hush.cfg and the tests are mounted at
# run time, so the image can never hold a stale copy of the file under test.

# ---------------------------------------------------------------------------------------------
FROM debian:bookworm-slim AS firmware

RUN apt-get update -qq \
 && apt-get install -y -qq --no-install-recommends \
      gcc libc6-dev make python3 git ca-certificates \
      gcc-arm-none-eabi libnewlib-arm-none-eabi binutils-arm-none-eabi \
 && rm -rf /var/lib/apt/lists/*

# ec74215 is Snapmaker's firmware 2.2.0 release. Other releases: 7ac453b (2.1.0), 93cb12f (2.0.0),
# 10f2f69 (1.6.0).
ARG U1_KLIPPER_REF=ec74215
ARG U1_KLIPPER_REPO=https://github.com/Snapmaker/u1-klipper.git

# A blobless clone still resolves an abbreviated commit id, which a shallow fetch cannot.
RUN git clone -q --filter=blob:none --no-checkout "$U1_KLIPPER_REPO" /opt/klipper \
 && git -C /opt/klipper checkout -q "$U1_KLIPPER_REF" \
 && git -C /opt/klipper rev-parse HEAD > /opt/klipper/COMMIT \
 && git -C /opt/klipper ls-tree -r HEAD -- klippy lava > /opt/klipper/TREE \
 && echo "u1-klipper at $(cat /opt/klipper/COMMIT)"

WORKDIR /opt/klipper

# One data dictionary per MCU type. Batch mode needs them to encode commands; nothing is flashed.
RUN set -e; mkdir -p /opt/dicts; \
    for c in at32f403a_config at32f415_config; do \
      make -s clean >/dev/null 2>&1 || true; \
      cp "lava/$c" .config; \
      make -s olddefconfig >/dev/null; \
      make -s -j"$(nproc)" out/klipper.dict >/dev/null 2>&1 || make -s -j"$(nproc)" 2>&1 | tail -20; \
      cp out/klipper.dict "/opt/dicts/$c.dict"; \
      echo "built $c.dict"; \
    done

# Snapmaker's chelper/__init__.py has the automatic build commented out, so klippy expects a
# prebuilt c_helper.so. Same flags and sources as the commented-out build.
RUN cd klippy/chelper \
 && gcc -Wall -g -O2 -shared -fPIC -flto -fwhole-program -fno-use-linker-plugin \
      -o c_helper.so \
      pyhelper.c serialqueue.c stepcompress.c itersolve.c trapq.c pollreactor.c msgblock.c \
      trdispatch.c kin_*.c

# ---------------------------------------------------------------------------------------------
FROM python:3.11-slim-bookworm

# Versions pinned so a rebuild next year plans the same motion.
RUN pip install --no-cache-dir --disable-pip-version-check \
      cffi==1.17.1 greenlet==3.1.1 Jinja2==3.1.4 MarkupSafe==2.1.5 \
      pyserial==3.5 paho-mqtt==1.6.1 numpy==1.26.4

# The firmware's own scripts/klippy-requirements.txt pins Jinja2 2.11.3, five years older than the
# release above. Which one a given printer runs is not known here, so every scenario runs under
# both; the runner selects this copy with PYTHONPATH. MarkupSafe 2.0.1 is the last release that
# Jinja2 2.11 can import.
RUN pip install --no-cache-dir --disable-pip-version-check --no-deps \
      --target /opt/jinja2-2.11 Jinja2==2.11.3 MarkupSafe==2.0.1

COPY --from=firmware /opt/klipper/klippy /opt/klipper/klippy
COPY --from=firmware /opt/klipper/lava /opt/klipper/lava
COPY --from=firmware /opt/klipper/COMMIT /opt/klipper/TREE /opt/klipper/
COPY --from=firmware /opt/dicts /opt/dicts

RUN python3 -c "import sys; sys.path.insert(0, '/opt/klipper/klippy'); import chelper; chelper.get_ffi(); print('chelper ok')"

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /work
ENTRYPOINT ["python3", "/fw/test/run_tests.py"]
