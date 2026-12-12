FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends iptables mawk && apt-get clean
