# A U1 without the machine: Snapmaker's Klipper fork running live behind Snapmaker's Moonraker
# fork, for testing what Hush does to a printer over the network.
#
# Unlike verify/ and firmware/test/, nothing here is batch mode. Klipper runs in real time against
# Klipper's own microcontroller code compiled as a Linux process, reads its config files from the
# folder Moonraker serves, restarts when Moonraker tells it to, and reads the computer's clock.
#
# What is not the printer's: printer.cfg is a short one (rig.cfg), because the shipped one names
# four toolhead boards that are not here, the kinematics (rig.py) moves no motors, and the light and
# the top cover hang on pins that lead nowhere (rig_pins.py). fluidd.cfg and moonraker.conf are the
# shipped files.

FROM debian:bookworm-slim AS firmware
RUN apt-get update -qq \
 && apt-get install -y -qq --no-install-recommends gcc libc6-dev make python3 git ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ARG U1_KLIPPER_REF=ec74215
RUN git clone -q --filter=blob:none --no-checkout https://github.com/Snapmaker/u1-klipper.git /opt/klipper \
 && git -C /opt/klipper checkout -q "$U1_KLIPPER_REF" \
 && git -C /opt/klipper rev-parse HEAD > /opt/klipper/COMMIT
WORKDIR /opt/klipper
RUN printf 'CONFIG_LOW_LEVEL_OPTIONS=y\nCONFIG_MACH_LINUX=y\n' > .config \
 && make -s olddefconfig > /dev/null && grep -q '^CONFIG_MACH_LINUX=y' .config \
 && make -s -j"$(nproc)" out/klipper.elf > /dev/null
# The same build as Snapmaker's commented-out one in chelper/__init__.py.
RUN cd klippy/chelper && gcc -Wall -g -O2 -shared -fPIC -flto -fwhole-program -fno-use-linker-plugin \
      -o c_helper.so pyhelper.c serialqueue.c stepcompress.c itersolve.c trapq.c pollreactor.c \
      msgblock.c trdispatch.c kin_*.c

FROM u1-hush-moonraker
USER root
RUN pip install --no-cache-dir --disable-pip-version-check \
      cffi==1.17.1 greenlet==3.1.1 Jinja2==3.1.4 MarkupSafe==2.1.5 pyserial==3.5 numpy==1.26.4
COPY --from=firmware --chown=lava:lava /opt/klipper/klippy /home/lava/klipper/klippy
COPY --from=firmware --chown=lava:lava /opt/klipper/lava /home/lava/klipper/lava
COPY --from=firmware /opt/klipper/out/klipper.elf /usr/local/bin/klipper_mcu
COPY rig.py /home/lava/klipper/klippy/kinematics/rig.py
COPY rig_commands.py rig_pins.py /home/lava/klipper/klippy/extras/
COPY rig.cfg start.sh /rig/
RUN chmod +x /rig/start.sh && mkdir -p /home/lava/printer_data/klippy && chown -R lava:lava /home/lava
USER lava
ENTRYPOINT ["/rig/start.sh"]
