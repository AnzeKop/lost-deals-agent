# The agent's computer. Small, boring, and thrown away after every job.
FROM python:3.12-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends curl jq ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Not root, and only /work is writable for it.
RUN useradd --create-home --uid 1000 agent && mkdir /work && chown agent /work
USER agent
WORKDIR /work

ENV PYTHONUNBUFFERED=1
