# syntax=docker/dockerfile:1.6
#
# Reco — Image multi-stage des outils Python (relecture, pipeline).
# Cf. docs/adr/0037-docker-compose-deployment.md
#
# « SD-Q2 A » (1/1/2027) : l'image ne construit ni ne sert plus le site. Le site lit une
# base (deploy/venus-v2/), et les données du podcast n'entrent pas dans l'image.
#
# Stages :
#   1. python-builder : venv 3.12 + dépendances pipeline (tools/requirements.txt)
#   2. runtime        : slim final (venv + code Python)

# -----------------------------------------------------------------------------
# Stage 1 — Python venv (build-essential nécessaire pour faster-whisper/onnx)
# -----------------------------------------------------------------------------
FROM python:3.15-slim AS python-builder
WORKDIR /app

ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONDONTWRITEBYTECODE=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
        build-essential \
        git \
 && rm -rf /var/lib/apt/lists/*

COPY tools/requirements.txt ./tools/requirements.txt
COPY pyproject.toml ./

RUN python -m venv /app/.venv \
 && /app/.venv/bin/pip install --upgrade pip wheel \
 && /app/.venv/bin/pip install -r tools/requirements.txt

# -----------------------------------------------------------------------------
# Stage 2 — Runtime slim
# -----------------------------------------------------------------------------
FROM python:3.15-slim AS runtime
WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/tools \
    PATH=/app/.venv/bin:$PATH \
    OUTPUT_DIR=/app/tools/output

# curl utile pour debug/healthcheck manuel ; jq pratique en shell.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
        curl \
        jq \
 && rm -rf /var/lib/apt/lists/*
# L'image tournait en root : une evasion de conteneur aurait donne root sur
# l'hote. Le port expose (8000) est au-dessus de 1024, aucun privilege n'est
# donc necessaire.
RUN useradd --system --uid 999 --shell /usr/sbin/nologin reco


# Les COPY laissent volontairement les fichiers a root. `reco` execute
# l'application sans pouvoir la reecrire : un attaquant qui compromettrait le
# processus ne peut pas modifier le code pour s'y installer durablement.
# Seuls les deux repertoires que l'application ecrit lui appartiennent, et le
# `chown` ne porte donc que sur eux au lieu des 9,63 Go de l'arborescence
# complete -- c'est ce `chown -R /app` qui coutait une couche entiere et 526 s
# de construction (mesure du 2026-08-28).

# 1) venv Python
COPY --from=python-builder /app/.venv /app/.venv

# 2) Code Python
COPY tools ./tools
# Les constantes et les libellés des liens, que tools/liens_regles.py lit a
# l'import, comme le site (une seule source, plan 2c et 2c-2).
COPY src/lib/catalog/regles-liens.json src/lib/catalog/libelles-valides.json ./src/lib/catalog/
COPY pyproject.toml ./
COPY docker ./docker

# Encore root ici : `chmod` et la creation des repertoires se font sur des
# fichiers root, puis on donne a `reco` ce qu'il doit ecrire. `src/content` est
# cree vide : les fiches ne sont pas dans l'image, docker-compose les monte en
# volume, comme `tools/output`.
RUN chmod +x docker/*.sh \
 && mkdir -p \
        src/content \
        tools/output/logs \
        tools/output/cache \
        tools/output/embeddings \
        tools/output/enrich_audit \
        tools/output/match_audit \
        tools/output/reports \
 && chown -R reco:reco tools/output src/content

USER reco

# Healthcheck — TCP check (review_server n'expose pas /healthz).
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import socket,sys; s=socket.socket(); s.settimeout(3); \
sys.exit(0) if s.connect_ex(('127.0.0.1',8000))==0 else sys.exit(1)" || exit 1

EXPOSE 8000

ENTRYPOINT ["./docker/entrypoint.sh"]
CMD ["review"]
