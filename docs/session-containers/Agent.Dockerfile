FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git ripgrep && apt-get clean
ENV PNPM_HOME=/opt/tools
ENV PATH="/opt/tools:$PATH"
RUN corepack pnpm@10.28.2 add --global \
    @openai/codex@0.172.0 @agentclientprotocol/codex-acp@2.12.1
USER node
