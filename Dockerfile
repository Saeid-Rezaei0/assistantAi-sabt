# ---------- مرحله‌ی ۱: Piper و همان مدل صدای پروژه‌ی «دستیار هوشمند آرد» (fa_IR-amir-medium) ----------
FROM node:22-bookworm-slim AS piper
ARG TARGETARCH
ARG PIPER_VERSION=2023.11.14-2
# نسخه‌ی ثابت مدل: شاخه‌ی main روی huggingface عوض شده و با این Piper کار نمی‌کند
ARG VOICES_REV=v1.0.0
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /opt
RUN case "${TARGETARCH:-amd64}" in arm64) A=aarch64 ;; *) A=x86_64 ;; esac \
 && curl -fsSL --retry 3 "https://github.com/rhasspy/piper/releases/download/${PIPER_VERSION}/piper_linux_${A}.tar.gz" | tar -xz \
 && mkdir -p voices && cd voices \
 && for e in onnx onnx.json; do \
      curl -fsSL --retry 3 -O "https://huggingface.co/rhasspy/piper-voices/resolve/${VOICES_REV}/fa/fa_IR/amir/medium/fa_IR-amir-medium.${e}" \
   || curl -fsSL --retry 3 -O "https://hf-mirror.com/rhasspy/piper-voices/resolve/${VOICES_REV}/fa/fa_IR/amir/medium/fa_IR-amir-medium.${e}" \
   || exit 1; \
    done

# ---------- مرحله‌ی ۲: برنامه ----------
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=piper /opt/piper /opt/piper
COPY --from=piper /opt/voices /opt/voices
ENV PIPER_BIN=/opt/piper/piper \
    PIPER_MODEL=/opt/voices/fa_IR-amir-medium.onnx
COPY src ./src
COPY public ./public
COPY data ./data
USER node
EXPOSE 3010
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD node -e "fetch('http://127.0.0.1:3010/login.html').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.js"]
