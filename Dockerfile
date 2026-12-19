FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3-venv ca-certificates && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/media && /opt/media/bin/pip install --no-cache-dir -U "yt-dlp[default]"
ENV PATH="/opt/media/bin:$PATH" FFMPEG_PATH=/usr/bin/ffmpeg
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund && yt-dlp --version && node -e "require('discord.js');require('@discordjs/voice');require('opusscript')"
COPY bot.js sources.js state.js web.js dashboard.html ./
RUN mkdir /app/data && chown node:node /app/data
USER node
CMD ["node","bot.js"]

