# Snapmaker's Moonraker fork for the U1, as shipped, for testing `hush send` without a printer.
#
# The server code and the config are the ones in Snapmaker's repository at the pinned commit;
# nothing in them is edited. There is no Klipper behind it, so it answers as a printer whose
# firmware host is not connected: file upload, the file list and metadata work, printing does not.

FROM python:3.11-slim-bookworm

# mosquitto: the printer runs an MQTT broker on localhost:1883 and the shipped config points at it.
# iproute2: the server lists its network interfaces with `ip`.
RUN apt-get update -qq \
 && apt-get install -y -qq --no-install-recommends git ca-certificates mosquitto libsodium23 iproute2 \
 && rm -rf /var/lib/apt/lists/*

# 5c6acec is Snapmaker's firmware 2.2.0 release of u1-moonraker.
ARG U1_MOONRAKER_REF=5c6acec791005d9d845537ae736d7e688fb51224
ARG U1_MOONRAKER_REPO=https://github.com/Snapmaker/u1-moonraker.git

# The paths are the printer's: the fork lives in /home/lava/moonraker and its data in /home/lava/printer_data.
RUN useradd --create-home --home-dir /home/lava lava \
 && git clone -q --filter=blob:none --no-checkout "$U1_MOONRAKER_REPO" /home/lava/moonraker \
 && git -C /home/lava/moonraker checkout -q "$U1_MOONRAKER_REF" \
 && git -C /home/lava/moonraker rev-parse HEAD > /home/lava/moonraker/COMMIT \
 && echo "u1-moonraker at $(cat /home/lava/moonraker/COMMIT)"

# The versions the fork itself pins in pyproject.toml.
RUN python3 - <<'PY' > /tmp/requirements.txt
import tomllib
with open("/home/lava/moonraker/pyproject.toml", "rb") as f:
    print("\n".join(tomllib.load(f)["project"]["dependencies"]))
PY
# components/httpx_client.py imports httpx, which pyproject.toml does not list; the printer's
# image has it. The fork names no version, so one is pinned here.
RUN pip install --no-cache-dir --disable-pip-version-check -r /tmp/requirements.txt httpx==0.27.2

# /userdata is the printer's data partition: the fork checks its free space before an upload and
# keeps upload temp files in /userdata/.tmp.
RUN mkdir -p /home/lava/printer_data/config/snapmaker /home/lava/printer_data/gcodes \
      /home/lava/printer_data/logs /home/lava/printer_data/comms /userdata/.tmp \
 && cp /home/lava/moonraker/lava/moonraker.conf /home/lava/printer_data/config/moonraker.conf \
 && chown -R lava:lava /home/lava /userdata

COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

USER lava
WORKDIR /home/lava
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
EXPOSE 7125
ENTRYPOINT ["/entrypoint.sh"]
